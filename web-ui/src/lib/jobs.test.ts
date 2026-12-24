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
let server: http.Server;
let root: string;
let mp3: Buffer;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL };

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

const globalJobs = () =>
    (globalThis as unknown as { __audiobookJobs?: Map<string, { finished: Promise<void> }> }).__audiobookJobs;

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-test-'));
    const sample = path.join(root, 'sample.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:a', 'libmp3lame', sample]);
    mp3 = fs.readFileSync(sample);

    server = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', async () => {
            const payload = JSON.parse(Buffer.concat(body).toString());
            const text: string = payload.input;
            instructs.push(payload.instruct);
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
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
    requested = [];
    instructs = [];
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
        const started = jobs.startJob({ ...settings, filename: 'My Book', chapters });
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

    it('does not overwrite a finished audiobook with the same name', async () => {
        const first = jobs.startJob({ ...settings, filename: 'Same', chapters });
        await jobs.waitForJob(first.id);
        const firstUrl = jobs.getJob(first.id)!.downloadUrl;
        const second = jobs.startJob({ ...settings, filename: 'Same', chapters });
        await jobs.waitForJob(second.id);
        const names = fs.readdirSync(path.join(root, 'data', 'downloads'));
        expect(names).toContain('Same.mp3');
        expect(jobs.getJob(second.id)!.downloadUrl).not.toBe(firstUrl);
        expect(names.filter(n => n.startsWith('Same')).length).toBe(2);
    });

    it('strips leading dots so the finished file can be downloaded', async () => {
        const started = jobs.startJob({ ...settings, filename: '...And Ladies of the Club', chapters });
        await jobs.waitForJob(started.id);
        expect(jobs.getJob(started.id)!.downloadUrl).toBe('/api/downloads/And%20Ladies%20of%20the%20Club.mp3');
    });

    it('fails, then resumes requesting only the missing chunks', async () => {
        failOn = ['A2'];
        delays = { A2: 200 };
        const started = jobs.startJob({ ...settings, filename: 'Resume', chapters });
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
        const started = jobs.startJob({ ...settings, style: 'dramatic', filename: 'Styled', chapters });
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
        const started = jobs.startJob({ ...settings, filename: 'Legacy', chapters });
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

    it('reports a running job missing from memory as interrupted', async () => {
        let release!: () => void;
        gate = new Promise<void>(r => (release = r));
        const started = jobs.startJob({ ...settings, filename: 'Interrupted', chapters });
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
        const started = jobs.startJob({ ...settings, filename: 'Busy', chapters });
        expect(() => jobs.startJob({ ...settings, filename: 'Other', chapters })).toThrow(jobs.JobBusyError);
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
        const started = jobs.startJob({ ...settings, filename: 'Cancel', chapters });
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
        const old = jobs.startJob({ ...settings, filename: 'Old', chapters });
        await jobs.waitForJob(old.id);
        expect(fs.existsSync(jobFolder(old.id))).toBe(true);
        const downloads = path.join(root, 'data', 'downloads');
        const existing = fs.readdirSync(downloads);

        failOn = [];
        const next = jobs.startJob({ ...settings, filename: 'New', chapters });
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
        expect(() => jobs.startJob({ ...settings, filename: 'Empty', chapters: [{ title: 'x', text: '  \n ' }] })).toThrow('No readable text found');
        expect(globalJobs()?.size ?? 0).toBe(0);
    });
});
