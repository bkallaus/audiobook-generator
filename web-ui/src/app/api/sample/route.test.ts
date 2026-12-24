import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET } from './route';

const request = (query: string) => new NextRequest(`http://localhost/api/sample?${query}`);

describe('GET /api/sample validation', () => {
    it('rejects an unknown style', async () => {
        const res = await GET(request('voice=aiden&style=robotic'));
        expect(res.status).toBe(400);
    });

    it('rejects an unknown voice', async () => {
        const res = await GET(request('voice=nobody'));
        expect(res.status).toBe(400);
    });
});
