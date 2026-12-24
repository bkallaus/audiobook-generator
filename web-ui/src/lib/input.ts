import fs from 'fs';
import os from 'os';
import path from 'path';
import { BookCover, EpubParser } from '@/lib/epub';

export interface ParsedInput {
    chapters: { title: string; text: string }[];
    filename: string;
    title: string;
    author?: string;
    cover?: BookCover;
}

export async function parseInput(form: FormData): Promise<ParsedInput> {
    const file = form.get('file') as File | null;
    const textInput = form.get('text') as string | null;

    if (file) {
        const filename = path.parse(file.name).name;
        if (!file.name.endsWith('.epub')) {
            return { chapters: [{ title: 'Full Text', text: await file.text() }], filename, title: filename };
        }
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audiobook-upload-'));
        try {
            const tempFilePath = path.join(tempDir, 'upload.epub');
            fs.writeFileSync(tempFilePath, Buffer.from(await file.arrayBuffer()));
            const book = await EpubParser.parse(tempFilePath);
            return { chapters: book.chapters, filename, title: book.title ?? filename, author: book.author, cover: book.cover };
        } finally {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    }

    if (textInput) {
        const filename = `text-input-${Date.now()}`;
        return { chapters: [{ title: 'Text Input', text: textInput }], filename, title: filename };
    }

    return { chapters: [], filename: '', title: '' };
}
