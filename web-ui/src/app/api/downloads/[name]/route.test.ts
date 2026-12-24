import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadUrl } from '@/lib/paths';
import { GET } from './route';

const content = '0123456789';
const trickyName = 'Tom & Co: 100% #1?.mp3';
let root: string;
let previous: string | undefined;

const request = (url: string, range?: string) =>
    new NextRequest(`http://localhost${url}`, { headers: range ? { Range: range } : {} });

beforeAll(() => {
    previous = process.env.DATA_DIR;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'downloads-route-'));
    process.env.DATA_DIR = root;
    fs.mkdirSync(path.join(root, 'downloads', 'subdir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'downloads', 'book.m4b'), content);
    fs.writeFileSync(path.join(root, 'downloads', 'book.mp3'), content);
    fs.writeFileSync(path.join(root, 'downloads', 'book.bin'), content);
    fs.writeFileSync(path.join(root, 'downloads', trickyName), content);
    fs.writeFileSync(path.join(root, 'secret'), 'secret');
});

afterAll(() => {
    if (previous === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/downloads/[name]', () => {
    it('serves the full file with headers', async () => {
        const res = await GET(request('/api/downloads/book.m4b'));
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(content);
        expect(res.headers.get('Accept-Ranges')).toBe('bytes');
        expect(res.headers.get('Content-Length')).toBe('10');
        expect(res.headers.get('Content-Type')).toBe('audio/mp4');
        expect(res.headers.get('Content-Disposition')).toBe("inline; filename*=UTF-8''book.m4b");
    });

    it('picks the content type from the extension', async () => {
        const mp3 = await GET(request('/api/downloads/book.mp3'));
        expect(mp3.headers.get('Content-Type')).toBe('audio/mpeg');
        const bin = await GET(request('/api/downloads/book.bin'));
        expect(bin.headers.get('Content-Type')).toBe('application/octet-stream');
    });

    it('serves bytes=a-b', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=2-5'));
        expect(res.status).toBe(206);
        expect(await res.text()).toBe('2345');
        expect(res.headers.get('Content-Range')).toBe('bytes 2-5/10');
        expect(res.headers.get('Content-Length')).toBe('4');
        expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    });

    it('serves bytes=a-', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=7-'));
        expect(res.status).toBe(206);
        expect(await res.text()).toBe('789');
        expect(res.headers.get('Content-Range')).toBe('bytes 7-9/10');
    });

    it('serves bytes=-n', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=-3'));
        expect(res.status).toBe(206);
        expect(await res.text()).toBe('789');
        expect(res.headers.get('Content-Range')).toBe('bytes 7-9/10');
    });

    it('clamps the end to the file size', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=8-99'));
        expect(res.status).toBe(206);
        expect(await res.text()).toBe('89');
        expect(res.headers.get('Content-Range')).toBe('bytes 8-9/10');
    });

    it('returns 416 for unsatisfiable ranges', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=20-30'));
        expect(res.status).toBe(416);
        expect(res.headers.get('Content-Range')).toBe('bytes */10');
    });

    it('returns 416 for an open range past the end', async () => {
        const res = await GET(request('/api/downloads/book.m4b', 'bytes=50-'));
        expect(res.status).toBe(416);
        expect(res.headers.get('Content-Range')).toBe('bytes */10');
    });

    it('ignores malformed and multiple ranges', async () => {
        for (const range of ['bytes=abc', 'bytes=5-2', 'bytes=0-1,3-4', 'items=0-1']) {
            const res = await GET(request('/api/downloads/book.m4b', range));
            expect(res.status).toBe(200);
            expect(await res.text()).toBe(content);
        }
    });

    it('returns 404 for a missing file', async () => {
        const res = await GET(request('/api/downloads/missing.m4b'));
        expect(res.status).toBe(404);
    });

    it('returns 404 for directories and dotfiles', async () => {
        expect((await GET(request('/api/downloads/subdir'))).status).toBe(404);
        expect((await GET(request('/api/downloads/.hidden'))).status).toBe(404);
    });

    it('returns 404 for path traversal', async () => {
        expect((await GET(request('/api/downloads/..%2Fsecret'))).status).toBe(404);
        expect((await GET(request('/api/downloads/..%5Csecret'))).status).toBe(404);
    });

    it('returns 400 for malformed encoding', async () => {
        const res = await GET(request('/api/downloads/%E0%A4%A'));
        expect(res.status).toBe(400);
    });

    it('serves a file with special characters through downloadUrl', async () => {
        const res = await GET(request(downloadUrl(trickyName)));
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(content);
        expect(res.headers.get('Content-Disposition')).toBe(
            `inline; filename*=UTF-8''${encodeURIComponent(trickyName)}`
        );
    });
});
