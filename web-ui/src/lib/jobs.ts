import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import pLimit from 'p-limit';
import { AudioProcessor, AudioChapter } from '@/lib/audio';
import type { BookCover } from '@/lib/epub';
import { chunkText } from '@/lib/chunks';
import { downloadsDir, downloadUrl, jobsDir } from '@/lib/paths';
import { DEFAULT_STYLE, styleInstruct } from '@/lib/styles';
import { synthesize } from '@/lib/speech';
import { REFERENCE_TEXT, voiceReferencePath } from '@/lib/customVoices';
import { customVoiceUuid, toVoiceSpec } from '@/lib/voiceSpec';

export type JobStatus = 'running' | 'interrupted' | 'failed' | 'done';
export interface JobSettings { voice: string; style: string; speed: number; format: 'm4b' | 'mp3' }
export interface JobInput extends JobSettings { filename: string; title: string; author?: string; cover?: BookCover; chapters: { title: string; text: string }[] }
export interface Job {
    id: string; status: JobStatus; message: string; error?: string; downloadUrl?: string;
    filename: string; totalChunks: number; completedChunks: number;
    totalCharacters: number; processedCharacters: number; resumedCharacters: number;
    createdAt: number; startedAt: number; finishedAt?: number;
}
export type JobView = Job & { elapsedSeconds: number };
export class JobBusyError extends Error {}

interface StoredChunk { chapter: number; title: string; text: string }
interface StoredInput extends Omit<JobSettings, 'style'> {
    style?: string; filename: string; title?: string; author?: string; coverFile?: string; chunks: StoredChunk[];
}
interface ActiveJob { job: Job; controller: AbortController; finished: Promise<void> }

class JobCancelledError extends Error {}

const CONCURRENCY = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const registry = () => {
    const holder = globalThis as typeof globalThis & { __audiobookJobs?: Map<string, ActiveJob> };
    return (holder.__audiobookJobs ??= new Map<string, ActiveJob>());
};

const isUuid = (id: string) => UUID.test(id);
const jobDir = (id: string) => path.join(jobsDir(), id);
const chunkPath = (id: string, index: number) => path.join(jobDir(id), 'chunks', `${String(index).padStart(5, '0')}.mp3`);

const voiceCopyPath = (id: string, uuid: string) => path.join(jobDir(id), 'voices', `${uuid}.mp3`);

const writeJson = (file: string, value: unknown) => {
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value));
    fs.renameSync(temp, file);
};

const saveJob = (job: Job) => writeJson(path.join(jobDir(job.id), 'job.json'), job);

const readJson = <T>(file: string): T | null => {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
    } catch {
        return null;
    }
};

const toView = (job: Job): JobView => ({
    ...job,
    elapsedSeconds: Math.max(0, Math.floor(((job.finishedAt ?? Date.now()) - job.startedAt) / 1000)),
});

const loadJob = (id: string): Job | null => {
    if (!isUuid(id)) return null;
    const active = registry().get(id);
    if (active) return active.job;
    const job = readJson<Job>(path.join(jobDir(id), 'job.json'));
    if (!job) return null;
    return job.status === 'running' ? { ...job, status: 'interrupted' } : job;
};

const buildChunks = (chapters: JobInput['chapters']): StoredChunk[] => {
    const chunks: StoredChunk[] = [];
    let chapter = 0;
    for (const source of chapters) {
        if (!source.text.trim()) continue;
        for (const text of chunkText(source.text)) {
            chunks.push({ chapter, title: source.title, text });
        }
        chapter++;
    }
    return chunks;
};

const scanDone = (job: Job, chunks: StoredChunk[]): Set<number> => {
    const done = new Set<number>();
    let characters = 0;
    chunks.forEach((chunk, index) => {
        try {
            if (fs.statSync(chunkPath(job.id, index)).size > 0) {
                done.add(index);
                characters += chunk.text.length;
            }
        } catch {
            return;
        }
    });
    job.completedChunks = done.size;
    job.processedCharacters = characters;
    job.resumedCharacters = characters;
    return done;
};

const writeChunk = async (id: string, index: number, audio: Buffer) => {
    const target = chunkPath(id, index);
    const temp = `${target}.tmp`;
    await fs.promises.writeFile(temp, audio);
    await fs.promises.rename(temp, target);
};

const uniqueName = (dir: string, name: string) => {
    const { name: base, ext } = path.parse(name);
    let candidate = name;
    for (let n = 2; fs.existsSync(path.join(dir, candidate)); n++) {
        candidate = `${base} (${n})${ext}`;
    }
    return candidate;
};

const safeName = (filename: string) =>
    filename.replace(/[\\/\0]/g, '_').replace(/^[\s.]+/, '').trim() || 'audiobook';

const COVER_FILE = /^cover\.(jpg|png)$/;

const coverPathFor = (id: string, input: StoredInput): string | undefined => {
    if (!input.coverFile || !COVER_FILE.test(input.coverFile)) return undefined;
    const file = path.join(jobDir(id), input.coverFile);
    return fs.existsSync(file) ? file : undefined;
};

const isCancelled = (controller: AbortController) =>
    controller.signal.aborted && controller.signal.reason instanceof JobCancelledError;

async function run(job: Job, input: StoredInput, done: Set<number>, controller: AbortController): Promise<void> {
    const { signal } = controller;
    const totalChapters = (input.chunks[input.chunks.length - 1]?.chapter ?? -1) + 1;
    let failure: unknown;

    try {
        fs.mkdirSync(path.join(jobDir(job.id), 'chunks'), { recursive: true });
        const instruct = styleInstruct(input.style ?? DEFAULT_STYLE);
        const customUuid = customVoiceUuid(input.voice);
        const spec = toVoiceSpec(input.voice, {
            instruct,
            refAudio: customUuid ? path.resolve(voiceCopyPath(job.id, customUuid)) : undefined,
            refText: REFERENCE_TEXT,
        });
        const limit = pLimit(CONCURRENCY);

        const tasks = input.chunks.map((chunk, index) =>
            limit(async () => {
                if (signal.aborted || done.has(index)) return;
                try {
                    const audio = await synthesize(chunk.text, spec, signal);
                    if (signal.aborted) return;
                    await writeChunk(job.id, index, audio);
                    job.completedChunks++;
                    job.processedCharacters += chunk.text.length;
                    job.message = `Processing chapter ${chunk.chapter + 1}/${totalChapters}: ${chunk.title}`;
                    saveJob(job);
                } catch (error) {
                    if (!signal.aborted) {
                        failure = error;
                        controller.abort(error);
                    }
                }
            })
        );
        await Promise.allSettled(tasks);

        if (isCancelled(controller)) return;
        if (failure) throw failure;

        job.message = 'Merging audio files...';
        saveJob(job);

        const grouped: AudioChapter[] = [];
        input.chunks.forEach((chunk, index) => {
            const file = chunkPath(job.id, index);
            if (!fs.existsSync(file)) throw new Error(`Missing audio for part ${index + 1}`);
            const last = grouped[grouped.length - 1];
            if (last && input.chunks[index - 1].chapter === chunk.chapter) last.files.push(file);
            else grouped.push({ title: chunk.title, files: [file] });
        });

        const merged = await AudioProcessor.mergeAudio(
            grouped,
            jobDir(job.id),
            safeName(input.filename),
            input.format,
            { title: input.title || input.filename, author: input.author, coverPath: coverPathFor(job.id, input) },
            input.speed
        );
        if (isCancelled(controller)) return;

        fs.mkdirSync(downloadsDir(), { recursive: true });
        const finalName = uniqueName(downloadsDir(), path.basename(merged));
        fs.renameSync(merged, path.join(downloadsDir(), finalName));

        job.status = 'done';
        job.message = 'Generation complete!';
        job.downloadUrl = downloadUrl(finalName);
        job.finishedAt = Date.now();
        saveJob(job);
        fs.rmSync(path.join(jobDir(job.id), 'chunks'), { recursive: true, force: true });
        fs.rmSync(path.join(jobDir(job.id), 'input.json'), { force: true });
        fs.rmSync(path.join(jobDir(job.id), 'voices'), { recursive: true, force: true });
    } catch (error) {
        if (isCancelled(controller)) return;
        console.error('Job failed:', error);
        job.status = 'failed';
        job.error = error instanceof Error ? error.message : String(error);
        job.message = 'Generation failed.';
        job.finishedAt = Date.now();
        saveJob(job);
    } finally {
        registry().delete(job.id);
    }
}

function launch(job: Job, input: StoredInput, done: Set<number>): JobView {
    const controller = new AbortController();
    const finished = Promise.resolve().then(() => run(job, input, done, controller));
    registry().set(job.id, { job, controller, finished });
    return toView(job);
}

export function startJob(input: JobInput): JobView {
    if (registry().size > 0) throw new JobBusyError('A job is already running');
    const chunks = buildChunks(input.chapters);
    if (chunks.length === 0) throw new Error('No readable text found');

    const customUuid = customVoiceUuid(input.voice);
    const reference = customUuid ? voiceReferencePath(input.voice) : null;
    if (customUuid && !reference) throw new Error('Unknown voice');

    fs.mkdirSync(jobsDir(), { recursive: true });
    for (const entry of fs.readdirSync(jobsDir())) {
        fs.rmSync(path.join(jobsDir(), entry), { recursive: true, force: true });
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const job: Job = {
        id,
        status: 'running',
        message: 'Starting generation...',
        filename: input.filename,
        totalChunks: chunks.length,
        completedChunks: 0,
        totalCharacters: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
        processedCharacters: 0,
        resumedCharacters: 0,
        createdAt: now,
        startedAt: now,
    };
    const coverFile = input.cover ? `cover.${input.cover.extension}` : undefined;
    const stored: StoredInput = {
        voice: input.voice, style: input.style, speed: input.speed, format: input.format,
        filename: input.filename, title: input.title, author: input.author, coverFile, chunks,
    };

    fs.mkdirSync(path.join(jobDir(id), 'chunks'), { recursive: true });
    if (customUuid && reference) {
        fs.mkdirSync(path.join(jobDir(id), 'voices'), { recursive: true });
        fs.copyFileSync(reference, voiceCopyPath(id, customUuid));
    }
    if (input.cover && coverFile) fs.writeFileSync(path.join(jobDir(id), coverFile), input.cover.data);
    writeJson(path.join(jobDir(id), 'input.json'), stored);
    saveJob(job);
    return launch(job, stored, new Set());
}

export function resumeJob(id: string): JobView | null {
    const existing = loadJob(id);
    if (!existing) return null;
    if (registry().size > 0) throw new JobBusyError('A job is already running');
    if (existing.status !== 'failed' && existing.status !== 'interrupted') return null;
    const stored = readJson<StoredInput>(path.join(jobDir(id), 'input.json'));
    if (!stored) return null;

    const job: Job = { ...existing, status: 'running', message: 'Resuming...', startedAt: Date.now() };
    delete job.error;
    delete job.finishedAt;
    const done = scanDone(job, stored.chunks);
    saveJob(job);
    return launch(job, stored, done);
}

export function getJob(id: string): JobView | null {
    const job = loadJob(id);
    return job ? toView(job) : null;
}

export function latestJob(): JobView | null {
    const running = [...registry().values()][0];
    if (running) return toView(running.job);
    if (!fs.existsSync(jobsDir())) return null;
    const jobs = fs.readdirSync(jobsDir())
        .map(loadJob)
        .filter((job): job is Job => job !== null);
    jobs.sort((a, b) => b.createdAt - a.createdAt);
    return jobs[0] ? toView(jobs[0]) : null;
}

export async function cancelJob(id: string): Promise<boolean> {
    if (!isUuid(id)) return false;
    const active = registry().get(id);
    if (active) {
        active.controller.abort(new JobCancelledError('Job cancelled'));
        await active.finished;
    } else if (!fs.existsSync(jobDir(id))) {
        return false;
    }
    await fs.promises.rm(jobDir(id), { recursive: true, force: true });
    return true;
}

export async function waitForJob(id: string): Promise<void> {
    await registry().get(id)?.finished;
}
