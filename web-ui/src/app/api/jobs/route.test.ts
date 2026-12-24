import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

type Routes = {
    list: typeof import('./route');
    one: typeof import('./[id]/route');
    resume: typeof import('./[id]/resume/route');
};

let routes: Routes;
let server: http.Server;
let root: string;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL };

const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    return new NextRequest('http://localhost/api/jobs', { method: 'POST', body: data });
};

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const unknownId = '00000000-0000-4000-8000-000000000000';

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-route-'));
    server = http.createServer(() => {});
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.TTS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    process.env.DATA_DIR = root;
    routes = {
        list: await import('./route'),
        one: await import('./[id]/route'),
        resume: await import('./[id]/resume/route'),
    };
});

afterEach(async () => {
    const { job } = await (await routes.list.GET()).json();
    if (job) await routes.one.DELETE(new Request('http://localhost'), ctx(job.id));
});

afterAll(() => {
    server.closeAllConnections();
    server.close();
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

describe('POST /api/jobs validation', () => {
    it('rejects an unknown voice', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'nobody' }));
        expect(res.status).toBe(400);
    });

    it('rejects an unknown style', async () => {
        const res = await routes.list.POST(form({ text: 'hello', style: 'robotic' }));
        expect(res.status).toBe(400);
    });

    it.each(['0.4', '2.1', 'fast'])('rejects speed %s', async speed => {
        const res = await routes.list.POST(form({ text: 'hello', speed }));
        expect(res.status).toBe(400);
    });

    it('rejects an unknown format', async () => {
        const res = await routes.list.POST(form({ text: 'hello', format: 'wav' }));
        expect(res.status).toBe(400);
    });

    it('rejects a request with no file or text', async () => {
        const res = await routes.list.POST(form({ voice: 'aiden' }));
        expect(res.status).toBe(400);
    });

    it('rejects input with no readable text', async () => {
        const res = await routes.list.POST(form({ text: '   ' }));
        expect(res.status).toBe(400);
    });

    it('rejects an unreadable epub', async () => {
        const data = new FormData();
        data.append('file', new File(['not an epub'], 'broken.epub'));
        const res = await routes.list.POST(new NextRequest('http://localhost/api/jobs', { method: 'POST', body: data }));
        expect(res.status).toBe(400);
    });
});

describe('jobs routes', () => {
    it('creates a job that GET then shows, and refuses a second one', async () => {
        const created = await routes.list.POST(form({ text: 'Hello there. General Kenobi.', voice: 'ryan', speed: '1.5', format: 'mp3' }));
        expect(created.status).toBe(201);
        const job = await created.json();
        expect(job.status).toBe('running');
        expect(job.totalChunks).toBe(1);

        const latest = await (await routes.list.GET()).json();
        expect(latest.job.id).toBe(job.id);

        const byId = await routes.one.GET(new Request('http://localhost'), ctx(job.id));
        expect(byId.status).toBe(200);
        expect((await byId.json()).id).toBe(job.id);

        const second = await routes.list.POST(form({ text: 'Another one.' }));
        expect(second.status).toBe(409);
        expect((await second.json()).error).toBeTruthy();

        const resume = await routes.resume.POST(new Request('http://localhost'), ctx(job.id));
        expect(resume.status).toBe(409);
    });

    it('returns null for the latest job when there is none', async () => {
        const res = await routes.list.GET();
        expect((await res.json()).job).toBeNull();
    });

    it('returns 404 for unknown jobs', async () => {
        const req = new Request('http://localhost');
        expect((await routes.one.GET(req, ctx(unknownId))).status).toBe(404);
        expect((await routes.one.DELETE(req, ctx(unknownId))).status).toBe(404);
        expect((await routes.resume.POST(req, ctx(unknownId))).status).toBe(404);
        expect((await routes.one.GET(req, ctx('not-an-id'))).status).toBe(404);
    });

    it('deletes a running job', async () => {
        const job = await (await routes.list.POST(form({ text: 'Hello there.' }))).json();
        const res = await routes.one.DELETE(new Request('http://localhost'), ctx(job.id));
        expect(res.status).toBe(200);
        expect((await routes.one.GET(new Request('http://localhost'), ctx(job.id))).status).toBe(404);
    });
});
