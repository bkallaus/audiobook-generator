import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

type Routes = {
    list: typeof import('./route');
    one: typeof import('./[id]/route');
    sample: typeof import('./[id]/sample/route');
};

let routes: Routes;
let server: http.Server;
let root: string;
let mp3: Buffer;
let status: number;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL };

const description = 'A warm, unhurried older man with a slight rasp.';
const post = (body: unknown) =>
    new NextRequest('http://localhost/api/voices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const unknownId = 'custom:00000000-0000-4000-8000-000000000000';

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-route-'));
    const sample = path.join(root, 'sample.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:a', 'libmp3lame', sample]);
    mp3 = fs.readFileSync(sample);
    server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            res.statusCode = status;
            res.end(status === 200 ? mp3 : 'bad');
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.TTS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    process.env.DATA_DIR = path.join(root, 'data');
    routes = {
        list: await import('./route'),
        one: await import('./[id]/route'),
        sample: await import('./[id]/sample/route'),
    };
});

beforeEach(() => {
    status = 200;
    fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

describe('/api/voices', () => {
    it('lists nothing at first', async () => {
        const res = await routes.list.GET();
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ voices: [] });
    });

    it('creates a voice that is then listed, streamed and deleted', async () => {
        const created = await routes.list.POST(post({ name: 'Grandfather', description }));
        expect(created.status).toBe(201);
        const voice = await created.json();
        expect(voice).toMatchObject({ name: 'Grandfather', description });
        expect(voice.id).toMatch(/^custom:/);

        const listed = await (await routes.list.GET()).json();
        expect(listed.voices.map((v: { id: string }) => v.id)).toEqual([voice.id]);

        const clip = await routes.sample.GET(new Request('http://localhost'), ctx(voice.id));
        expect(clip.status).toBe(200);
        expect(clip.headers.get('content-type')).toBe('audio/mpeg');
        expect(Buffer.from(await clip.arrayBuffer()).equals(mp3)).toBe(true);

        expect((await routes.one.DELETE(new Request('http://localhost'), ctx(voice.id))).status).toBe(204);
        expect((await routes.one.DELETE(new Request('http://localhost'), ctx(voice.id))).status).toBe(404);
        expect((await routes.sample.GET(new Request('http://localhost'), ctx(voice.id))).status).toBe(404);
    });

    it('accepts a percent-encoded id', async () => {
        const voice = await (await routes.list.POST(post({ name: 'Encoded', description }))).json();
        const res = await routes.one.DELETE(new Request('http://localhost'), ctx(encodeURIComponent(voice.id)));
        expect(res.status).toBe(204);
    });

    it.each([
        [{ name: '', description }],
        [{ name: 'x'.repeat(41), description }],
        [{ name: 'Name', description: 'short' }],
        [{ name: 'Name', description: 'x'.repeat(301) }],
        [{ description }],
        [{ name: 'Name' }],
        [{ name: 5, description }],
        ['not json'],
    ])('rejects %j with a reason', async body => {
        const res = await routes.list.POST(post(body));
        expect(res.status).toBe(400);
        expect(typeof (await res.json()).error).toBe('string');
    });

    it('reports a failing TTS server without saving anything', async () => {
        status = 400;
        const res = await routes.list.POST(post({ name: 'Broken', description }));
        expect(res.status).toBe(500);
        expect((await res.json()).error).toContain('TTS server error');
        expect((await (await routes.list.GET()).json()).voices).toEqual([]);
    });

    it('returns 404 for unknown or malformed ids', async () => {
        for (const id of [unknownId, '../etc', 'aiden', 'phonon:Freya']) {
            expect((await routes.one.DELETE(new Request('http://localhost'), ctx(id))).status).toBe(404);
            expect((await routes.sample.GET(new Request('http://localhost'), ctx(id))).status).toBe(404);
        }
    });
});
