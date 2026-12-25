import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as JobsModule from './jobs';
import type { StoredChunk } from './jobs';

let jobs: typeof JobsModule;
let voices: typeof import('./customVoices');
let ollama: http.Server;
let tts: http.Server;
let wav: Buffer;
let mp3: Buffer;
let root: string;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL, ollamaUrl: process.env.OLLAMA_BASE_URL };

interface Call { engine: 'phonon' | 'tts'; voice: string; text: string }
let calls: Call[];
let chats: number;
let chatStatus: (index: number) => number;
let chatHold: ((index: number) => boolean) | null;
let audioHold: ((call: Call) => boolean) | null;
let release: () => void;
let gate: Promise<void>;

const settings = { voice: 'aiden', style: 'neutral', speed: 1, format: 'mp3' as const, fullCast: true };
const story = [
    { title: 'One', text: 'It was late.\n“Alpha one,” said Ann. “Bravo two,” said Bob. “Alpha three.” “Bravo four.”\nThe clock struck.' },
    { title: 'Two', text: 'Morning came.\n“Alpha five,” said Ann. “Bravo six,” said Bob. “Charlie seven.” “Alpha eight.” “Bravo nine.”' },
];
const words = (text: string) => text.split(/\s+/).filter(Boolean);
const storyWords = story.flatMap(chapter => words(chapter.text));

const globalJobs = () =>
    (globalThis as unknown as { __audiobookJobs?: Map<string, { finished: Promise<void>; controller: AbortController }> }).__audiobookJobs;
const jobFolder = (id: string) => path.join(root, 'data', 'jobs', id);
const readInput = (id: string) => JSON.parse(fs.readFileSync(path.join(jobFolder(id), 'input.json'), 'utf-8'));
const chunksOf = (id: string): StoredChunk[] => readInput(id).chunks;
const callVoice = (call: Call) => call.voice;

const until = async (check: () => boolean) => {
    for (let waited = 0; !check(); waited += 10) {
        if (waited > 15000) throw new Error('Timed out waiting');
        await new Promise(resolve => setTimeout(resolve, 10));
    }
};

const speakerFor = (quote: string) => (quote.startsWith('Alpha') ? 'Ann' : quote.startsWith('Bravo') ? 'Bob' : 'Cleo');

const chatReply = (content: string) => {
    const excerpt = content.slice(content.indexOf('Excerpt:'));
    const lines = [...excerpt.matchAll(/\[(\d+)\]“([^”]*)”/g)].map(match => ({ id: Number(match[1]), speaker: speakerFor(match[2]) }));
    return {
        characters: [
            { name: 'Ann', description: 'a bright alto', gender: 'female' },
            { name: 'Bob', description: 'a gruff baritone', gender: 'male' },
            { name: 'Cleo', description: 'a quiet whisper', gender: 'female' },
        ],
        lines,
    };
};

const respondAudio = async (res: http.ServerResponse, call: Call, body: Buffer, type: string) => {
    calls.push(call);
    if (audioHold?.(call)) await gate;
    res.setHeader('Content-Type', type);
    res.end(body);
};

const readBody = (req: http.IncomingMessage) =>
    new Promise<Record<string, unknown>>(resolve => {
        const parts: Buffer[] = [];
        req.on('data', part => parts.push(part));
        req.on('end', () => resolve(JSON.parse(Buffer.concat(parts).toString() || '{}')));
    });

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-cast-test-'));
    const mp3File = path.join(root, 'sample.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:a', 'libmp3lame', mp3File]);
    mp3 = fs.readFileSync(mp3File);
    const wavFile = path.join(root, 'sample.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=0.4', '-ar', '24000', '-ac', '1', wavFile]);
    wav = fs.readFileSync(wavFile);
    wav.writeUInt32LE(0xffffffff, 4);
    wav.writeUInt32LE(0xffffffff, wav.indexOf('data') + 4);

    ollama = http.createServer(async (req, res) => {
        const body = await readBody(req);
        if (req.url === '/api/chat') {
            if (body.keep_alive === 0) {
                res.end('{}');
                return;
            }
            const index = chats++;
            if (chatHold?.(index)) await gate;
            const status = chatStatus(index);
            res.statusCode = status;
            res.setHeader('content-type', 'application/json');
            if (status >= 400) {
                res.end('{"error":"nope"}');
                return;
            }
            const messages = body.messages as { content: string }[];
            res.end(JSON.stringify({ message: { role: 'assistant', content: JSON.stringify(chatReply(messages[messages.length - 1].content)) }, done: true }));
            return;
        }
        await respondAudio(res, { engine: 'phonon', voice: `phonon:${body.voice}`, text: body.input as string }, wav, 'audio/wav');
    });
    await new Promise<void>(resolve => ollama.listen(0, '127.0.0.1', resolve));
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;

    tts = http.createServer(async (req, res) => {
        const body = await readBody(req);
        const voice = typeof body.ref_audio === 'string' ? `ref:${body.ref_audio}` : (body.voice as string | undefined) ?? 'design';
        await respondAudio(res, { engine: 'tts', voice, text: body.input as string }, mp3, 'audio/mpeg');
    });
    await new Promise<void>(resolve => tts.listen(0, '127.0.0.1', resolve));
    process.env.TTS_BASE_URL = `http://127.0.0.1:${(tts.address() as AddressInfo).port}/v1`;
    process.env.DATA_DIR = path.join(root, 'data');
    jobs = await import('./jobs');
    voices = await import('./customVoices');
});

afterAll(async () => {
    release?.();
    await new Promise<void>(resolve => ollama.close(() => resolve()));
    await new Promise<void>(resolve => tts.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl], ['OLLAMA_BASE_URL', previous.ollamaUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
    calls = [];
    chats = 0;
    chatStatus = () => 200;
    chatHold = null;
    audioHold = null;
    gate = new Promise<void>(resolve => (release = resolve));
});

afterEach(async () => {
    release();
    for (const entry of globalJobs()?.values() ?? []) await entry.finished;
    ollama.closeAllConnections();
    tts.closeAllConnections();
});

const startToReview = async (input: Partial<JobsModule.JobInput> = {}) => {
    const started = jobs.startJob({ ...settings, filename: 'Cast', title: 'Cast', chapters: story, ...input });
    await jobs.waitForJob(started.id);
    return started;
};

const restart = async (id: string) => {
    const entry = globalJobs()!.get(id)!;
    const file = path.join(jobFolder(id), 'job.json');
    const saved = fs.readFileSync(file);
    entry.controller.abort(new Error('killed'));
    await entry.finished;
    fs.writeFileSync(file, saved);
    expect(jobs.getJob(id)!.status).toBe('interrupted');
};

const probe = (file: string, args: string[]) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', ...args, file]).toString());

describe('full cast jobs', () => {
    it('finds the speakers, waits for approval and makes no audio before it', async () => {
        const started = jobs.startJob({ ...settings, filename: 'Cast', title: 'Cast', chapters: story });
        expect(started.status).toBe('running');
        expect(started.message).toBe('Finding who is speaking...');
        await jobs.waitForJob(started.id);

        const review = jobs.getJob(started.id)!;
        expect(review.status).toBe('review');
        expect(review.narrator).toBe('aiden');
        expect(review.cast!.map(member => [member.name, member.lines])).toEqual([['Ann', 4], ['Bob', 4], ['Cleo', 1]]);
        expect(review.cast![0].voice).toMatch(/^phonon:/);
        expect(review.cast![2].voice).toBe('aiden');
        expect(jobs.latestJob()!.cast).toEqual(review.cast);
        expect(chats).toBe(2);
        expect(calls).toEqual([]);
        expect(fs.existsSync(path.join(jobFolder(started.id), 'chunks', '00000.mp3'))).toBe(false);
        expect(fs.existsSync(path.join(root, 'data', 'downloads'))).toBe(false);
        expect(globalJobs()?.size ?? 0).toBe(0);
    });

    it('shows how far speaker finding has got', async () => {
        chatHold = index => index === 1;
        const started = jobs.startJob({ ...settings, filename: 'Progress', title: 'Progress', chapters: story });
        await until(() => jobs.getJob(started.id)!.message === 'Finding who is speaking: 1 of 2');
        expect(jobs.getJob(started.id)!.status).toBe('running');
        release();
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('review');
    });

    it('generates the audio with the approved voices, every word once and in order, then finishes with chapters', async () => {
        const started = await startToReview();
        const review = jobs.getJob(started.id)!;
        const ann = review.cast!.find(member => member.name === 'Ann')!.voice;
        audioHold = () => true;
        const approved = jobs.approveCast(started.id, { Bob: 'phonon:Hugh' })!;
        expect(approved.status).toBe('running');
        expect(approved.cast).toBeUndefined();

        const chunks = chunksOf(started.id);
        expect(chunks.flatMap(chunk => words(chunk.text))).toEqual(storyWords);
        expect(readInput(started.id).chapters).toBeUndefined();
        const byText = (needle: string) => chunks.filter(chunk => chunk.text.includes(needle));
        expect(byText('Alpha').every(chunk => chunk.voice === ann)).toBe(true);
        expect(byText('Bravo').every(chunk => chunk.voice === 'phonon:Hugh')).toBe(true);
        expect(byText('Charlie').every(chunk => chunk.voice === 'aiden')).toBe(true);
        expect(chunks.map(chunk => chunk.chapter)).toEqual([...chunks.map(chunk => chunk.chapter)].sort());

        release();
        await jobs.waitForJob(started.id);
        const done = jobs.getJob(started.id)!;
        expect(done.status).toBe('done');
        expect(calls).toHaveLength(chunks.length);
        const pair = (text: string, voice: string | undefined) => `${voice}|${text}`;
        expect(calls.map(call => pair(call.text, callVoice(call))).sort()).toEqual(chunks.map(chunk => pair(chunk.text, chunk.voice)).sort());
        const output = path.join(root, 'data', 'downloads', 'Cast.mp3');
        const marks = probe(output, ['-show_chapters']).chapters;
        expect(marks.map((mark: { tags: { title: string } }) => mark.tags.title)).toEqual(['One', 'Two']);
        const total = Number(probe(output, ['-show_format']).format.duration);
        expect(Math.abs(Number(marks[marks.length - 1].end_time) - total)).toBeLessThan(0.05);
        expect(total).toBeGreaterThan(chunks.length * 0.65);
        for (const leftover of ['chunks', 'input.json', 'cast.json', 'speakers', 'voices']) {
            expect(fs.existsSync(path.join(jobFolder(started.id), leftover))).toBe(false);
        }
    });

    it('uses the suggestion for every name left out', async () => {
        const started = await startToReview();
        const suggested = Object.fromEntries(jobs.getJob(started.id)!.cast!.map(member => [member.name, member.voice]));
        audioHold = () => true;
        jobs.approveCast(started.id, {});
        const chunks = chunksOf(started.id);
        for (const chunk of chunks) {
            const name = chunk.text.includes('Alpha') ? 'Ann' : chunk.text.includes('Bravo') ? 'Bob' : chunk.text.includes('Charlie') ? 'Cleo' : null;
            if (name) expect(chunk.voice).toBe(suggested[name]);
        }
    });

    it('rejects an unknown name or voice, and anything but a review', async () => {
        const started = await startToReview();
        expect(() => jobs.approveCast(started.id, { Nobody: 'phonon:Hugh' })).toThrow(jobs.CastInputError);
        expect(() => jobs.approveCast(started.id, { Ann: 'phonon:Nobody' })).toThrow(jobs.CastInputError);
        expect(() => jobs.approveCast(started.id, { Ann: 'custom:00000000-0000-4000-8000-000000000000' })).toThrow(jobs.CastInputError);
        expect(() => jobs.approveCast(started.id, { Narrator: 'phonon:Hugh' })).toThrow(jobs.CastInputError);
        expect(jobs.getJob(started.id)!.status).toBe('review');
        expect(calls).toEqual([]);
        expect(jobs.approveCast('00000000-0000-4000-8000-000000000000', {})).toBeNull();
        expect(jobs.approveCast('../etc', {})).toBeNull();

        jobs.approveCast(started.id, {});
        expect(() => jobs.approveCast(started.id, {})).toThrow(jobs.JobStateError);
        await jobs.waitForJob(started.id);
        expect(() => jobs.approveCast(started.id, {})).toThrow(jobs.JobStateError);
    });

    it('resumes finding speakers after a failure without asking again about finished parts', async () => {
        chatStatus = index => (index === 1 ? 400 : 200);
        const started = await startToReview();
        const failed = jobs.getJob(started.id)!;
        expect(failed.status).toBe('failed');
        expect(failed.error).toContain('400');
        expect(chats).toBe(2);
        expect(fs.readdirSync(path.join(jobFolder(started.id), 'speakers'))).toEqual(['0.json']);

        chatStatus = () => 200;
        const resumed = jobs.resumeJob(started.id)!;
        expect(resumed.status).toBe('running');
        await jobs.waitForJob(started.id);
        expect(chats).toBe(3);
        const review = jobs.getJob(started.id)!;
        expect(review.status).toBe('review');
        expect(review.cast!.map(member => member.name)).toEqual(['Ann', 'Bob', 'Cleo']);
    });

    it('resumes finding speakers after a restart', async () => {
        chatHold = index => index === 1;
        const started = jobs.startJob({ ...settings, filename: 'Restart', title: 'Restart', chapters: story });
        await until(() => chats === 2);
        await restart(started.id);
        chatHold = null;
        chats = 0;

        const resumed = jobs.resumeJob(started.id)!;
        expect(resumed.status).toBe('running');
        await jobs.waitForJob(started.id);
        expect(chats).toBe(1);
        expect(jobs.getJob(started.id)!.status).toBe('review');
        expect(jobs.getJob(started.id)!.cast).toHaveLength(3);
        expect(calls).toEqual([]);
    });

    it('keeps the review open after a restart and still lets the user approve', async () => {
        const started = await startToReview();
        const before = jobs.getJob(started.id)!.cast;
        vi.resetModules();
        const fresh = await import('./jobs');
        expect(fresh.getJob(started.id)!.status).toBe('review');
        expect(fresh.latestJob()!.cast).toEqual(before);
        expect(fresh.resumeJob(started.id)).toBeNull();
        fresh.approveCast(started.id, {});
        await fresh.waitForJob(started.id);
        expect(fresh.getJob(started.id)!.status).toBe('done');
    });

    it('keeps every voice the same after a restart during the audio, and only redoes unfinished parts', async () => {
        const custom = await voices.createVoice('Bob', 'A gruff baritone with a slow, rough delivery.');
        const started = await startToReview();
        audioHold = call => call.text.includes('Bravo');
        calls = [];
        jobs.approveCast(started.id, { Bob: custom.id });
        const chunks = chunksOf(started.id);
        await until(() => calls.length === chunks.length);
        await until(() => fs.readdirSync(path.join(jobFolder(started.id), 'chunks')).filter(name => name.endsWith('.mp3')).length === chunks.filter(chunk => !chunk.text.includes('Bravo')).length);
        const finished = chunks.filter(chunk => !chunk.text.includes('Bravo')).map(chunk => chunk.text);
        const before = new Map(calls.map(call => [call.text, call.voice]));
        await restart(started.id);
        expect(voices.deleteVoice(custom.id)).toBe(true);
        audioHold = null;
        calls = [];

        expect(chunksOf(started.id)).toEqual(chunks);
        const resumed = jobs.resumeJob(started.id)!;
        expect(resumed.completedChunks).toBe(finished.length);
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(calls.map(call => call.text).sort()).toEqual(chunks.filter(chunk => chunk.text.includes('Bravo')).map(chunk => chunk.text).sort());
        for (const call of calls) expect(call.voice).toBe(before.get(call.text));
        const copy = path.resolve(jobFolder(started.id), 'voices', `${custom.id.slice('custom:'.length)}.mp3`);
        for (const call of calls) expect(call.voice).toBe(`ref:${copy}`);
        expect(chunks.filter(chunk => chunk.text.includes('Bravo')).every(chunk => chunk.voice === custom.id)).toBe(true);
    });

    it('cancels in every phase and keeps finished audiobooks', async () => {
        const downloads = path.join(root, 'data', 'downloads');
        fs.mkdirSync(downloads, { recursive: true });
        fs.writeFileSync(path.join(downloads, 'keep.m4b'), 'finished');

        chatHold = () => true;
        const finding = jobs.startJob({ ...settings, filename: 'A', title: 'A', chapters: story });
        await until(() => chats === 1);
        expect(await jobs.cancelJob(finding.id)).toBe(true);
        expect(fs.existsSync(jobFolder(finding.id))).toBe(false);

        chatHold = null;
        const reviewing = await startToReview({ filename: 'B' });
        expect(jobs.getJob(reviewing.id)!.status).toBe('review');
        expect(await jobs.cancelJob(reviewing.id)).toBe(true);
        expect(fs.existsSync(jobFolder(reviewing.id))).toBe(false);

        audioHold = () => true;
        const generating = await startToReview({ filename: 'C' });
        jobs.approveCast(generating.id, {});
        await until(() => calls.length > 0);
        expect(await jobs.cancelJob(generating.id)).toBe(true);
        expect(fs.existsSync(jobFolder(generating.id))).toBe(false);
        expect(fs.readFileSync(path.join(downloads, 'keep.m4b'), 'utf-8')).toBe('finished');
    });

    it('does not count a review as busy, and starting another job removes it', async () => {
        const first = await startToReview();
        const second = jobs.startJob({ ...settings, fullCast: undefined, filename: 'Plain', title: 'Plain', chapters: story });
        expect(fs.existsSync(jobFolder(first.id))).toBe(false);
        await jobs.waitForJob(second.id);
        expect(jobs.getJob(second.id)!.status).toBe('done');
    });

    it('leaves single-voice jobs exactly as before', async () => {
        audioHold = () => true;
        const started = jobs.startJob({ ...settings, fullCast: undefined, filename: 'Plain', title: 'Plain', chapters: story });
        const stored = readInput(started.id);
        expect(stored).not.toHaveProperty('fullCast');
        expect(stored).not.toHaveProperty('chapters');
        expect(stored.chunks.every((chunk: StoredChunk) => !('voice' in chunk))).toBe(true);
        expect(started.status).toBe('running');
        expect(started.totalChunks).toBe(stored.chunks.length);
        release();
        await jobs.waitForJob(started.id);
        expect(chats).toBe(0);
        expect(calls.every(call => call.engine === 'tts' && call.voice === 'aiden')).toBe(true);
        const output = path.join(root, 'data', 'downloads', 'Plain.mp3');
        const total = Number(probe(output, ['-show_format']).format.duration);
        expect(total).toBeLessThan(stored.chunks.length * 0.6);
    });

    it('refuses a full cast job with an unknown voice or no text', () => {
        expect(() => jobs.startJob({ ...settings, voice: 'custom:00000000-0000-4000-8000-000000000000', filename: 'x', title: 'x', chapters: story })).toThrow('Unknown voice');
        expect(() => jobs.startJob({ ...settings, filename: 'x', title: 'x', chapters: [{ title: 'a', text: ' ' }] })).toThrow('No readable text found');
        expect(globalJobs()?.size ?? 0).toBe(0);
    });

    it('goes to review with only the narrator when nobody speaks', async () => {
        const started = await startToReview({ chapters: [{ title: 'Only', text: 'Nothing is said here.' }] });
        expect(jobs.getJob(started.id)!.status).toBe('review');
        expect(jobs.getJob(started.id)!.cast).toEqual([]);
        expect(chats).toBe(0);
        audioHold = () => true;
        jobs.approveCast(started.id, {});
        expect(chunksOf(started.id).map(chunk => chunk.text)).toEqual(['Nothing is said here.']);
    });
});
