import fs from 'fs';
import os from 'os';
import path from 'path';
import { EpubParser } from '@/lib/epub';

export async function parseInput(form: FormData): Promise<{ chapters: { title: string; text: string }[]; filename: string }> {
    const file = form.get('file') as File | null;
    const textInput = form.get('text') as string | null;

    if (file) {
        const filename = path.parse(file.name).name;
        if (!file.name.endsWith('.epub')) {
            return { chapters: [{ title: 'Full Text', text: await file.text() }], filename };
        }
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audiobook-upload-'));
        try {
            const tempFilePath = path.join(tempDir, 'upload.epub');
            fs.writeFileSync(tempFilePath, Buffer.from(await file.arrayBuffer()));
            return { chapters: await EpubParser.parse(tempFilePath), filename };
        } finally {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    }

    if (textInput) {
        return { chapters: [{ title: 'Text Input', text: textInput }], filename: `text-input-${Date.now()}` };
    }

    return { chapters: [], filename: '' };
}
