import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let route: typeof import('./route');
let ollama: http.Server;
let root: string;
let wav: Buffer;
let ollamaBodies: Record<string, unknown>[] = [];
const previous = { dataDir: process.env.DATA_DIR, ollamaUrl: process.env.OLLAMA_BASE_URL };
const customId = '22222222-2222-4222-8222-222222222222';

const request = (query: string) => new NextRequest(`http://localhost/api/sample?${query}`);

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-route-'));
    const file = path.join(root, 'tone.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=0.4', '-ar', '24000', '-ac', '1', file]);
    wav = fs.readFileSync(file);
    ollama = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', () => {
            ollamaBodies.push(JSON.parse(Buffer.concat(body).toString()));
            res.end(wav);
        });
    });
    await new Promise<void>(resolve => ollama.listen(0, '127.0.0.1', resolve));
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;
    process.env.DATA_DIR = root;
    const folder = path.join(root, 'voices', customId);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'reference.mp3'), 'saved clip');
    fs.writeFileSync(path.join(folder, 'voice.json'), JSON.stringify({ id: `custom:${customId}`, name: 'N', description: 'D', createdAt: 1 }));
    route = await import('./route');
});

afterAll(async () => {
    await new Promise<void>(resolve => ollama.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['OLLAMA_BASE_URL', previous.ollamaUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/sample validation', () => {
    it('rejects an unknown style', async () => {
        const res = await route.GET(request('voice=aiden&style=robotic'));
        expect(res.status).toBe(400);
    });

    it('rejects an unknown voice', async () => {
        const res = await route.GET(request('voice=nobody'));
        expect(res.status).toBe(400);
    });

    it('rejects an unknown Phonon or custom voice', async () => {
        expect((await route.GET(request('voice=phonon:Nobody'))).status).toBe(400);
        expect((await route.GET(request(`voice=custom:${'0'.repeat(8)}-0000-4000-8000-000000000000`))).status).toBe(400);
    });

    it('rejects a style other than neutral for non-Qwen3 voices', async () => {
        expect((await route.GET(request('voice=phonon:Freya&style=calm'))).status).toBe(400);
        expect((await route.GET(request(`voice=custom:${customId}&style=calm`))).status).toBe(400);
    });
});

describe('GET /api/sample engines', () => {
    it('returns the saved clip for a custom voice', async () => {
        const res = await route.GET(request(`voice=custom:${customId}`));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        expect(await res.text()).toBe('saved clip');
    });

    it('synthesizes a Phonon sample as MP3', async () => {
        ollamaBodies = [];
        const res = await route.GET(request('voice=phonon:Freya'));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        expect(ollamaBodies).toEqual([{ model: 'phonon', input: 'Hello, this is a sample of my voice.', voice: 'Freya', response_format: 'wav' }]);
        const file = path.join(root, 'sample.mp3');
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).toString().trim()).toBe('mp3');
    });
});
