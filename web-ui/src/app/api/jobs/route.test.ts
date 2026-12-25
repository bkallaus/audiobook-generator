import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { makeEpub } from '@/test/makeEpub';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

type Routes = {
    list: typeof import('./route');
    one: typeof import('./[id]/route');
    resume: typeof import('./[id]/resume/route');
};

let routes: Routes;
let server: http.Server;
let root: string;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL, ollamaUrl: process.env.OLLAMA_BASE_URL };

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
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl], ['OLLAMA_BASE_URL', previous.ollamaUrl]] as const) {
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

describe('POST /api/jobs engines', () => {
    const customId = '11111111-1111-4111-8111-111111111111';
    const saveVoice = () => {
        const folder = path.join(root, 'voices', customId);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'reference.mp3'), 'clip');
        fs.writeFileSync(path.join(folder, 'voice.json'), JSON.stringify({ id: `custom:${customId}`, name: 'N', description: 'D', createdAt: 1 }));
    };

    it('accepts a Phonon voice with the neutral style', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'phonon:Freya' }));
        expect(res.status).toBe(201);
    });

    it('accepts a saved custom voice', async () => {
        saveVoice();
        const res = await routes.list.POST(form({ text: 'hello', voice: `custom:${customId}`, style: 'neutral' }));
        expect(res.status).toBe(201);
    });

    it('rejects a Phonon voice that does not exist', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'phonon:Nobody' }));
        expect(res.status).toBe(400);
    });

    it('rejects a custom voice that was never saved', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'custom:33333333-3333-4333-8333-333333333333' }));
        expect(res.status).toBe(400);
    });

    it('rejects a style other than neutral for a Phonon voice', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'phonon:Freya', style: 'dramatic' }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toContain('style');
    });

    it('rejects a style other than neutral for a custom voice', async () => {
        saveVoice();
        const res = await routes.list.POST(form({ text: 'hello', voice: `custom:${customId}`, style: 'calm' }));
        expect(res.status).toBe(400);
    });

    it('still accepts a style for a built-in voice', async () => {
        const res = await routes.list.POST(form({ text: 'hello', voice: 'aiden', style: 'calm' }));
        expect(res.status).toBe(201);
    });
});

describe('POST /api/jobs full cast', () => {
    it('starts by finding who is speaking', async () => {
        const res = await routes.list.POST(form({ text: 'He said, "Hello." She said, "Hi."', fullCast: 'true' }));
        expect(res.status).toBe(201);
        const job = await res.json();
        expect(job.status).toBe('running');
        expect(job.message).toBe('Finding who is speaking...');
        expect(job.totalChunks).toBe(0);
    });

    it('stays a normal job when the switch is off', async () => {
        for (const fullCast of [undefined, 'false', 'yes']) {
            const res = await routes.list.POST(form({ text: 'Hello there.', ...(fullCast ? { fullCast } : {}) }));
            expect(res.status).toBe(201);
            const job = await res.json();
            expect(job.message).toBe('Starting generation...');
            expect(job.totalChunks).toBe(1);
            await routes.one.DELETE(new Request('http://localhost'), ctx(job.id));
        }
    });

    it('rejects a full cast job with no readable text', async () => {
        const res = await routes.list.POST(form({ text: '   ', fullCast: 'true' }));
        expect(res.status).toBe(400);
    });
});

describe('POST /api/jobs chapter selection', () => {
    const epubForm = (chapters?: string) => {
        const filePath = makeEpub({
            sections: [
                { file: 'one.xhtml', body: '<p>First chapter text.</p>' },
                { file: 'two.xhtml', body: '<p>Second chapter text.</p>' },
            ],
            toc: [
                { title: 'Alpha', href: 'one.xhtml' },
                { title: 'Beta', href: 'two.xhtml' },
            ],
        });
        const data = new FormData();
        data.append('file', new File([fs.readFileSync(filePath)], 'book.epub'));
        if (chapters !== undefined) data.append('chapters', chapters);
        return new NextRequest('http://localhost/api/jobs', { method: 'POST', body: data });
    };

    it.each(['[]', '[5]', '[0,0]', 'abc'])('rejects chapters %s', async chapters => {
        const res = await routes.list.POST(epubForm(chapters));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe('Invalid chapter selection');
    });

    it('starts a job with only the chosen chapters', async () => {
        const res = await routes.list.POST(epubForm('[1]'));
        expect(res.status).toBe(201);
        expect((await res.json()).totalCharacters).toBe('Second chapter text.'.length);
    });

    it('starts a job with every chapter when none are chosen', async () => {
        const res = await routes.list.POST(epubForm());
        expect(res.status).toBe(201);
        expect((await res.json()).totalCharacters).toBe('First chapter text.'.length + 'Second chapter text.'.length);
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
