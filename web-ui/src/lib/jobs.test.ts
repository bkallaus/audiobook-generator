import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as JobsModule from './jobs';
import { styleInstruct } from './styles';

let jobs: typeof JobsModule;
let voices: typeof import('./customVoices');
let server: http.Server;
let ollama: http.Server;
let wav: Buffer;
let ollamaBodies: Record<string, unknown>[];
let payloads: Record<string, unknown>[];
let root: string;
let mp3: Buffer;
let png: Buffer;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL, ollamaUrl: process.env.OLLAMA_BASE_URL };

let requested: string[];
let instructs: (string | undefined)[];
let failOn: string[];
let delays: Record<string, number>;
let gate: Promise<void> | null;

const para = (label: string) => `${label} ${'word '.repeat(190)}`.trim();
const settings = { voice: 'aiden', style: 'neutral', speed: 1, format: 'mp3' as const };
const chapters = [
    { title: 'Alpha', text: `${para('A1')}\n${para('A2')}` },
    { title: 'Beta', text: para('B1') },
];

const chapterTitles = (file: string): string[] => {
    const out = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_chapters', file]).toString();
    return JSON.parse(out).chapters.map((c: { tags: { title: string } }) => c.tags.title);
};

const formatTags = (file: string) => {
    const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).toString());
    const tags = Object.fromEntries(
        Object.entries((out.format.tags ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])
    );
    const hasCover = out.streams.some((s: { codec_type: string; disposition: { attached_pic: number } }) =>
        s.codec_type === 'video' && s.disposition.attached_pic === 1);
    return { tags, hasCover };
};

const globalJobs = () =>
    (globalThis as unknown as { __audiobookJobs?: Map<string, { finished: Promise<void> }> }).__audiobookJobs;

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-test-'));
    const sample = path.join(root, 'sample.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:a', 'libmp3lame', sample]);
    mp3 = fs.readFileSync(sample);
    const image = path.join(root, 'cover.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', image]);
    png = fs.readFileSync(image);

    const wavFile = path.join(root, 'sample.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=0.4', '-ar', '24000', '-ac', '1', wavFile]);
    wav = fs.readFileSync(wavFile);
    wav.writeUInt32LE(0xffffffff, 4);
    wav.writeUInt32LE(0xffffffff, wav.indexOf('data') + 4);
    ollama = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', () => {
            ollamaBodies.push(JSON.parse(Buffer.concat(body).toString()));
            res.setHeader('Content-Type', 'audio/wav');
            res.end(wav);
        });
    });
    await new Promise<void>(resolve => ollama.listen(0, '127.0.0.1', resolve));
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;

    server = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', async () => {
            const payload = JSON.parse(Buffer.concat(body).toString());
            const text: string = payload.input;
            instructs.push(payload.instruct);
            payloads.push(payload);
            const label = text.split(' ')[0];
            requested.push(label);
            if (gate) await gate;
            const delay = delays[label];
            if (delay) await new Promise(r => setTimeout(r, delay));
            if (failOn.includes(label)) {
                res.statusCode = 400;
                res.end('bad');
                return;
            }
            res.setHeader('Content-Type', 'audio/mpeg');
            res.end(mp3);
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.TTS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    process.env.DATA_DIR = path.join(root, 'data');
    jobs = await import('./jobs');
    voices = await import('./customVoices');
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await new Promise<void>(resolve => ollama.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl], ['OLLAMA_BASE_URL', previous.ollamaUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
    requested = [];
    instructs = [];
    payloads = [];
    ollamaBodies = [];
    failOn = [];
    delays = {};
    gate = null;
});

afterEach(async () => {
    for (const entry of globalJobs()?.values() ?? []) await entry.finished;
});

const jobFolder = (id: string) => path.join(root, 'data', 'jobs', id);

describe('jobs', () => {
    it('runs a job to completion with chapter marks in order', async () => {
        delays = { A1: 150 };
        const started = jobs.startJob({ ...settings, filename: 'My Book', title: 'My Book', chapters });
        expect(started.status).toBe('running');
        expect(started.totalChunks).toBe(3);
        await jobs.waitForJob(started.id);

        const job = jobs.getJob(started.id)!;
        expect(job.status).toBe('done');
        expect(job.completedChunks).toBe(3);
        expect(job.processedCharacters).toBe(job.totalCharacters);
        expect(job.downloadUrl).toBe('/api/downloads/My%20Book.mp3');
        const output = path.join(root, 'data', 'downloads', 'My Book.mp3');
        expect(fs.existsSync(output)).toBe(true);
        expect(chapterTitles(output)).toEqual(['Alpha', 'Beta']);
        expect(fs.existsSync(path.join(jobFolder(started.id), 'chunks'))).toBe(false);
        expect(fs.existsSync(path.join(jobFolder(started.id), 'input.json'))).toBe(false);
        expect(jobs.latestJob()?.id).toBe(started.id);
    });

    it('tags the audiobook with the book title, author and cover', async () => {
        const started = jobs.startJob({ ...settings, filename: 'upload', title: 'Real Title', author: 'Real Author', cover: { data: png, extension: 'png' }, chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        const { tags, hasCover } = formatTags(path.join(root, 'data', 'downloads', 'upload.mp3'));
        expect(tags.title).toBe('Real Title');
        expect(tags.artist).toBe('Real Author');
        expect(tags.album).toBe('Real Title');
        expect(hasCover).toBe(true);
    });

    it('keeps the cover when a failed job is resumed', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, filename: 'Covered', title: 'Covered Title', author: 'Someone', cover: { data: png, extension: 'png' }, chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('failed');
        expect(fs.existsSync(path.join(jobFolder(started.id), 'cover.png'))).toBe(true);

        failOn = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        const { tags, hasCover } = formatTags(path.join(root, 'data', 'downloads', 'Covered.mp3'));
        expect(tags.title).toBe('Covered Title');
        expect(tags.artist).toBe('Someone');
        expect(hasCover).toBe(true);
    });

    it('resumes a job saved without title, author or cover using the filename as the title', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, filename: 'Old Job', title: 'Ignored', author: 'Ignored', cover: { data: png, extension: 'png' }, chapters });
        await jobs.waitForJob(started.id);
        const file = path.join(jobFolder(started.id), 'input.json');
        const stored = JSON.parse(fs.readFileSync(file, 'utf-8'));
        delete stored.title;
        delete stored.author;
        delete stored.coverFile;
        fs.writeFileSync(file, JSON.stringify(stored));

        failOn = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        const { tags, hasCover } = formatTags(path.join(root, 'data', 'downloads', 'Old Job.mp3'));
        expect(tags.title).toBe('Old Job');
        expect(tags.artist).toBeUndefined();
        expect(hasCover).toBe(false);
    });

    it('still finishes the audiobook when the saved cover is corrupt', async () => {
        const started = jobs.startJob({ ...settings, filename: 'Bad Cover', title: 'Bad Cover', cover: { data: Buffer.from('nope'), extension: 'png' }, chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        const { tags, hasCover } = formatTags(path.join(root, 'data', 'downloads', 'Bad Cover.mp3'));
        expect(tags.title).toBe('Bad Cover');
        expect(hasCover).toBe(false);
    });

    it('does not overwrite a finished audiobook with the same name', async () => {
        const first = jobs.startJob({ ...settings, filename: 'Same', title: 'Same', chapters });
        await jobs.waitForJob(first.id);
        const firstUrl = jobs.getJob(first.id)!.downloadUrl;
        const second = jobs.startJob({ ...settings, filename: 'Same', title: 'Same', chapters });
        await jobs.waitForJob(second.id);
        const names = fs.readdirSync(path.join(root, 'data', 'downloads'));
        expect(names).toContain('Same.mp3');
        expect(jobs.getJob(second.id)!.downloadUrl).not.toBe(firstUrl);
        expect(names.filter(n => n.startsWith('Same')).length).toBe(2);
    });

    it('strips leading dots so the finished file can be downloaded', async () => {
        const started = jobs.startJob({ ...settings, filename: '...And Ladies of the Club', title: '...And Ladies of the Club', chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.downloadUrl).toBe('/api/downloads/And%20Ladies%20of%20the%20Club.mp3');
    });

    it('fails, then resumes requesting only the missing chunks', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, filename: 'Resume', title: 'Resume', chapters });
        await jobs.waitForJob(started.id);

        const failed = jobs.getJob(started.id)!;
        expect(failed.status).toBe('failed');
        expect(failed.error).toContain('400');
        expect(failed.finishedAt).toBeDefined();
        expect(fs.readdirSync(path.join(jobFolder(started.id), 'chunks')).sort()).toEqual(['00000.mp3', '00002.mp3']);

        failOn = [];
        requested = [];
        const resumed = jobs.resumeJob(started.id)!;
        expect(resumed.status).toBe('running');
        expect(resumed.error).toBeUndefined();
        expect(resumed.finishedAt).toBeUndefined();
        expect(resumed.completedChunks).toBe(2);
        expect(resumed.resumedCharacters).toBeGreaterThan(0);
        await jobs.waitForJob(started.id);

        expect(requested).toEqual(['A2']);
        const done = jobs.getJob(started.id)!;
        expect(done.status).toBe('done');
        expect(chapterTitles(path.join(root, 'data', 'downloads', 'Resume.mp3'))).toEqual(['Alpha', 'Beta']);
    });

    it('keeps the style a job started with when it is resumed', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, style: 'dramatic', filename: 'Styled', title: 'Styled', chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('failed');
        const stored = JSON.parse(fs.readFileSync(path.join(jobFolder(started.id), 'input.json'), 'utf-8'));
        expect(stored.style).toBe('dramatic');
        expect(instructs.length).toBeGreaterThan(0);
        expect(instructs.every(i => i === styleInstruct('dramatic'))).toBe(true);

        failOn = [];
        instructs = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(instructs).toEqual([styleInstruct('dramatic')]);
    });

    it('resumes a job saved without a style as neutral', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, filename: 'Legacy', title: 'Legacy', chapters });
        await jobs.waitForJob(started.id);
        const file = path.join(jobFolder(started.id), 'input.json');
        const stored = JSON.parse(fs.readFileSync(file, 'utf-8'));
        delete stored.style;
        fs.writeFileSync(file, JSON.stringify(stored));

        failOn = [];
        instructs = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(instructs).toEqual([undefined]);
    });

    it('keeps a Qwen3 job on its own voice when it is resumed', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, voice: 'ryan', filename: 'Qwen', title: 'Qwen', chapters });
        await jobs.waitForJob(started.id);
        expect(payloads.every(p => p.voice === 'ryan' && p.response_format === 'mp3' && !('ref_audio' in p))).toBe(true);

        failOn = [];
        payloads = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);
        expect(payloads).toHaveLength(1);
        expect(payloads[0]).toMatchObject({ voice: 'ryan', input: expect.stringMatching(/^A2 /) });
        expect(jobs.getJob(started.id)!.status).toBe('done');
    });

    it('runs a Phonon job end to end with chapters and without touching the TTS server', async () => {
        const started = jobs.startJob({ ...settings, voice: 'phonon:Freya', filename: 'Phonon', title: 'Phonon', chapters });
        await jobs.waitForJob(started.id);

        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(requested).toEqual([]);
        expect(ollamaBodies).toHaveLength(3);
        for (const body of ollamaBodies) {
            expect(body).toMatchObject({ model: 'phonon', voice: 'Freya', response_format: 'wav' });
        }
        const output = path.join(root, 'data', 'downloads', 'Phonon.mp3');
        expect(chapterTitles(output)).toEqual(['Alpha', 'Beta']);
        const total = Number(JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', output]).toString()).format.duration);
        const marks = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_chapters', output]).toString()).chapters;
        expect(Math.abs(Number(marks[marks.length - 1].end_time) - total)).toBeLessThan(0.05);
    });

    it('ignores a style for a Phonon job', async () => {
        const started = jobs.startJob({ ...settings, voice: 'phonon:Zoey', style: 'dramatic', filename: 'PhononStyle', title: 'PhononStyle', chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(ollamaBodies).toHaveLength(3);
        for (const body of ollamaBodies) expect(Object.keys(body).sort()).toEqual(['input', 'model', 'response_format', 'voice']);
    });

    it('sends a copy of the custom voice clip and the exact text for every chunk', async () => {
        const voice = await voices.createVoice('Narrator', 'A warm, unhurried older man with a slight rasp.');
        payloads = [];
        const uuid = voice.id.slice('custom:'.length);
        const started = jobs.startJob({ ...settings, voice: voice.id, filename: 'Custom', title: 'Custom', chapters });
        const copy = path.join(jobFolder(started.id), 'voices', `${uuid}.mp3`);
        expect(fs.readFileSync(copy).equals(fs.readFileSync(voices.voiceReferencePath(voice.id)!))).toBe(true);
        await jobs.waitForJob(started.id);

        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(payloads).toHaveLength(3);
        for (const payload of payloads) {
            expect(payload).toMatchObject({ ref_audio: path.resolve(copy), ref_text: voices.REFERENCE_TEXT });
            expect(payload).not.toHaveProperty('voice');
            expect(payload).not.toHaveProperty('instruct');
        }
        expect(payloads.map(p => (p.input as string).split(' ')[0]).sort()).toEqual(['A1', 'A2', 'B1']);
        expect(chapterTitles(path.join(root, 'data', 'downloads', 'Custom.mp3'))).toEqual(['Alpha', 'Beta']);
        expect(fs.existsSync(path.join(jobFolder(started.id), 'voices'))).toBe(false);
    });

    it('resumes with the same voice clip after the saved voice is deleted', async () => {
        const voice = await voices.createVoice('Doomed', 'A warm, unhurried older man with a slight rasp.');
        const uuid = voice.id.slice('custom:'.length);
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, voice: voice.id, filename: 'Orphan', title: 'Orphan', chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.status).toBe('failed');

        expect(voices.deleteVoice(voice.id)).toBe(true);
        failOn = [];
        payloads = [];
        jobs.resumeJob(started.id);
        await jobs.waitForJob(started.id);

        expect(jobs.getJob(started.id)!.status).toBe('done');
        expect(payloads).toHaveLength(1);
        expect(payloads[0].ref_audio).toBe(path.resolve(jobFolder(started.id), 'voices', `${uuid}.mp3`));
        expect(payloads[0].ref_text).toBe(voices.REFERENCE_TEXT);
        expect(chapterTitles(path.join(root, 'data', 'downloads', 'Orphan.mp3'))).toEqual(['Alpha', 'Beta']);
    });

    it('refuses to start a job for a voice that does not exist', async () => {
        const missing = 'custom:00000000-0000-4000-8000-000000000000';
        expect(() => jobs.startJob({ ...settings, voice: missing, filename: 'Gone', title: 'Gone', chapters })).toThrow('Unknown voice');
        expect(globalJobs()?.size ?? 0).toBe(0);
    });

    it('keeps older job folders when a job is refused', async () => {
        failOn = ['B1'];
        const old = jobs.startJob({ ...settings, filename: 'Older', title: 'Older', chapters });
        await jobs.waitForJob(old.id);
        failOn = [];
        expect(() => jobs.startJob({ ...settings, voice: 'custom:00000000-0000-4000-8000-000000000000', filename: 'Nope', title: 'Nope', chapters })).toThrow();
        expect(fs.existsSync(jobFolder(old.id))).toBe(true);
    });

    it('reports a running job missing from memory as interrupted', async () => {
        let release!: () => void;
        gate = new Promise<void>(r => (release = r));
        const started = jobs.startJob({ ...settings, filename: 'Interrupted', title: 'Interrupted', chapters });
        const finished = globalJobs()!.get(started.id)!.finished;
        globalJobs()!.clear();

        expect(jobs.getJob(started.id)!.status).toBe('interrupted');
        expect(jobs.latestJob()!.status).toBe('interrupted');
        release();
        await finished;
    });

    it('rejects a second job while one is running', async () => {
        let release!: () => void;
        gate = new Promise<void>(r => (release = r));
        const started = jobs.startJob({ ...settings, filename: 'Busy', title: 'Busy', chapters });
        expect(() => jobs.startJob({ ...settings, filename: 'Other', title: 'Other', chapters })).toThrow(jobs.JobBusyError);
        expect(() => jobs.resumeJob(started.id)).toThrow(jobs.JobBusyError);
        release();
        await jobs.waitForJob(started.id);
    });

    it('cancels a running job, removes its folder and leaves downloads alone', async () => {
        const downloads = path.join(root, 'data', 'downloads');
        fs.mkdirSync(downloads, { recursive: true });
        fs.writeFileSync(path.join(downloads, 'keep.m4b'), 'finished');
        let release!: () => void;
        gate = new Promise<void>(r => (release = r));
        const started = jobs.startJob({ ...settings, filename: 'Cancel', title: 'Cancel', chapters });
        const cancelling = jobs.cancelJob(started.id);
        release();
        expect(await cancelling).toBe(true);

        expect(fs.existsSync(jobFolder(started.id))).toBe(false);
        expect(jobs.getJob(started.id)).toBeNull();
        expect(fs.readFileSync(path.join(downloads, 'keep.m4b'), 'utf-8')).toBe('finished');
        const before = fs.readdirSync(downloads).sort();
        await new Promise(r => setTimeout(r, 300));
        expect(fs.readdirSync(downloads).sort()).toEqual(before);
        expect(fs.existsSync(jobFolder(started.id))).toBe(false);
    });

    it('deletes older job folders when starting a new job but keeps audiobooks', async () => {
        failOn = ['B1'];
        const old = jobs.startJob({ ...settings, filename: 'Old', title: 'Old', chapters });
        await jobs.waitForJob(old.id);
        expect(fs.existsSync(jobFolder(old.id))).toBe(true);
        const downloads = path.join(root, 'data', 'downloads');
        const existing = fs.readdirSync(downloads);

        failOn = [];
        const next = jobs.startJob({ ...settings, filename: 'New', title: 'New', chapters });
        await jobs.waitForJob(next.id);

        expect(fs.existsSync(jobFolder(old.id))).toBe(false);
        expect(fs.existsSync(jobFolder(next.id))).toBe(true);
        for (const name of existing) expect(fs.existsSync(path.join(downloads, name))).toBe(true);
    });

    it('returns null or false for ids that are not UUIDs', async () => {
        expect(jobs.getJob('../etc')).toBeNull();
        expect(jobs.resumeJob('../etc')).toBeNull();
        expect(await jobs.cancelJob('../etc')).toBe(false);
        expect(await jobs.cancelJob('00000000-0000-4000-8000-000000000000')).toBe(false);
        expect(jobs.getJob('00000000-0000-4000-8000-000000000000')).toBeNull();
    });

    it('throws when there is no readable text', () => {
        expect(() => jobs.startJob({ ...settings, filename: 'Empty', title: 'Empty', chapters: [{ title: 'x', text: '  \n ' }] })).toThrow('No readable text found');
        expect(globalJobs()?.size ?? 0).toBe(0);
    });
});
