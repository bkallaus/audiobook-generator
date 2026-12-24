import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { downloadsDir } from '@/lib/paths';

const CONTENT_TYPES: Record<string, string> = {
    '.m4b': 'audio/mp4',
    '.mp3': 'audio/mpeg',
};

type ByteRange = { start: number; end: number } | 'unsatisfiable' | null;

function parseRange(header: string | null, size: number): ByteRange {
    const match = header?.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) return null;

    let start: number;
    let end: number;
    if (!match[1]) {
        const suffix = Number(match[2]);
        if (suffix === 0) return 'unsatisfiable';
        start = Math.max(size - suffix, 0);
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : Number.MAX_SAFE_INTEGER;
        if (end < start) return null;
    }

    if (start >= size) return 'unsatisfiable';
    return { start, end: Math.min(end, size - 1) };
}

export async function GET(req: NextRequest) {
    const segment = new URL(req.url).pathname.split('/').pop() ?? '';
    let name: string;
    try {
        name = decodeURIComponent(segment);
    } catch {
        return NextResponse.json({ error: 'Malformed file name' }, { status: 400 });
    }

    if (!name || name.startsWith('.') || name.includes('/') || name.includes('\\')) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const filePath = path.join(downloadsDir(), name);
    let size: number;
    try {
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) throw new Error('Not a file');
        size = stat.size;
    } catch {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const headers: Record<string, string> = {
        'Accept-Ranges': 'bytes',
        'Content-Type': CONTENT_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
    };

    const range = parseRange(req.headers.get('range'), size);
    if (range === 'unsatisfiable') {
        return new NextResponse(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    }

    if (range) {
        const stream = Readable.toWeb(fs.createReadStream(filePath, { start: range.start, end: range.end }));
        return new NextResponse(stream as ReadableStream, {
            status: 206,
            headers: {
                ...headers,
                'Content-Length': String(range.end - range.start + 1),
                'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
            },
        });
    }

    const stream = Readable.toWeb(fs.createReadStream(filePath));
    return new NextResponse(stream as ReadableStream, {
        status: 200,
        headers: { ...headers, 'Content-Length': String(size) },
    });
}
