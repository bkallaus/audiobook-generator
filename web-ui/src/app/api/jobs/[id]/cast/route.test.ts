import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

type Routes = {
    list: typeof import('../../route');
    one: typeof import('../route');
    cast: typeof import('./route');
};

let routes: Routes;
let server: http.Server;
let root: string;
let wav: Buffer;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL, ollamaUrl: process.env.OLLAMA_BASE_URL };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const unknownId = '00000000-0000-4000-8000-000000000000';
const text = 'Mara looked up. "One," said Mara. "Two," said Mara. "Three," said Mara. "Four," said Mara.';

const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    return new NextRequest('http://localhost/api/jobs', { method: 'POST', body: data });
};

const approve = (id: string, body: unknown) =>
    routes.cast.POST(
        new NextRequest(`http://localhost/api/jobs/${id}/cast`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
        ctx(id)
    );

const reviewJob = async () => {
    const created = await (await routes.list.POST(form({ text, fullCast: 'true' }))).json();
    for (let waited = 0; waited < 10000; waited += 20) {
        const job = await (await routes.one.GET(new Request('http://localhost'), ctx(created.id))).json();
        if (job.status === 'review') return job;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('The job never reached review');
};

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cast-route-'));
    const file = path.join(root, 'sample.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=0.4', '-ar', '24000', '-ac', '1', file]);
    wav = fs.readFileSync(file);
    server = http.createServer((req, res) => {
        const parts: Buffer[] = [];
        req.on('data', part => parts.push(part));
        req.on('end', () => {
            if (req.url === '/api/chat') {
                const body = JSON.parse(Buffer.concat(parts).toString());
                if (body.keep_alive === 0) {
                    res.end('{}');
                    return;
                }
                const reply = {
                    characters: [{ name: 'Mara', description: 'a calm alto', gender: 'female' }],
                    lines: [1, 2, 3, 4].map(id => ({ id, speaker: 'Mara' })),
                };
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify({ message: { role: 'assistant', content: JSON.stringify(reply) }, done: true }));
                return;
            }
            res.setHeader('Content-Type', 'audio/wav');
            res.end(wav);
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.TTS_BASE_URL = `${base}/v1`;
    process.env.OLLAMA_BASE_URL = base;
    process.env.DATA_DIR = root;
    routes = {
        list: await import('../../route'),
        one: await import('../route'),
        cast: await import('./route'),
    };
});

afterEach(async () => {
    const { job } = await (await routes.list.GET()).json();
    if (job) await routes.one.DELETE(new Request('http://localhost'), ctx(job.id));
});

afterAll(() => {
    server.closeAllConnections();
    server.close();
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl], ['OLLAMA_BASE_URL', previous.ollamaUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

describe('POST /api/jobs/[id]/cast', () => {
    it('shows the suggested cast while reviewing', async () => {
        const job = await reviewJob();
        expect(job.status).toBe('review');
        expect(job.cast).toEqual([
            expect.objectContaining({ name: 'Mara', lines: 4, gender: 'female', voice: expect.stringMatching(/^phonon:/) }),
        ]);
        expect(job.narrator).toBe('aiden');
    });

    it('returns 404 for an unknown job', async () => {
        expect((await approve(unknownId, { voices: {} })).status).toBe(404);
        expect((await approve('not-an-id', { voices: {} })).status).toBe(404);
    });

    it('returns 400 for a body that is not JSON or has the wrong shape', async () => {
        const job = await reviewJob();
        expect((await approve(job.id, 'nope')).status).toBe(400);
        expect((await approve(job.id, { voices: 'x' })).status).toBe(400);
        expect((await approve(job.id, { voices: ['phonon:Hugh'] })).status).toBe(400);
        expect((await approve(job.id, { voices: { Mara: 5 } })).status).toBe(400);
    });

    it('returns 400 for an unknown character or voice and leaves the review open', async () => {
        const job = await reviewJob();
        const unknownName = await approve(job.id, { voices: { Nobody: 'phonon:Hugh' } });
        expect(unknownName.status).toBe(400);
        expect((await unknownName.json()).error).toContain('Nobody');
        expect((await approve(job.id, { voices: { Mara: 'phonon:Nobody' } })).status).toBe(400);
        const after = await (await routes.one.GET(new Request('http://localhost'), ctx(job.id))).json();
        expect(after.status).toBe('review');
    });

    it('starts the audio for a valid cast, then returns 409', async () => {
        const job = await reviewJob();
        const res = await approve(job.id, { voices: { Mara: 'phonon:Hugh' } });
        expect(res.status).toBe(200);
        expect((await res.json()).status).toBe('running');
        expect((await approve(job.id, { voices: {} })).status).toBe(409);
    });

    it('accepts a body with no voices and uses the suggestions', async () => {
        const job = await reviewJob();
        expect((await approve(job.id, {})).status).toBe(200);
    });
});
