import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { makeEpub } from '@/test/makeEpub';
import fs from 'fs';
import { POST } from './route';

const request = (data: FormData) => new NextRequest('http://localhost/api/chapters', { method: 'POST', body: data });

const epubFile = () => {
    const filePath = makeEpub({
        sections: [
            { file: 'cover.xhtml', body: '<p>Cover text.</p>' },
            { file: 'one.xhtml', body: '<p>First chapter text.</p>' },
            { file: 'two.xhtml', body: '<p>Second chapter text.</p>' },
        ],
        toc: [
            { title: 'Cover', href: 'cover.xhtml' },
            { title: 'Alpha', href: 'one.xhtml' },
            { title: 'Beta', href: 'two.xhtml' },
        ],
    });
    return new File([fs.readFileSync(filePath)], 'book.epub');
};

describe('POST /api/chapters', () => {
    it('lists chapters with front matter unselected', async () => {
        const data = new FormData();
        data.append('file', epubFile());
        const res = await POST(request(data));
        expect(res.status).toBe(200);
        expect((await res.json()).chapters).toEqual([
            { index: 0, title: 'Cover', characters: 11, selected: false },
            { index: 1, title: 'Alpha', characters: 19, selected: true },
            { index: 2, title: 'Beta', characters: 20, selected: true },
        ]);
    });

    it('rejects a request with no file', async () => {
        const res = await POST(request(new FormData()));
        expect(res.status).toBe(400);
    });

    it('rejects an unreadable epub', async () => {
        const data = new FormData();
        data.append('file', new File(['not an epub'], 'broken.epub'));
        const res = await POST(request(data));
        expect(res.status).toBe(400);
    });
});
