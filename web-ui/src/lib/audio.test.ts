import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AudioProcessor, buildChapterMetadata, AudioChapter } from './audio';

describe('buildChapterMetadata', () => {
    it('writes a chapter block per chapter from cumulative seconds', () => {
        expect(buildChapterMetadata([
            { title: 'One', seconds: 1.5 },
            { title: 'Two', seconds: 2.25 },
        ])).toBe([
            ';FFMETADATA1',
            '[CHAPTER]',
            'TIMEBASE=1/1000',
            'START=0',
            'END=1500',
            'title=One',
            '[CHAPTER]',
            'TIMEBASE=1/1000',
            'START=1500',
            'END=3750',
            'title=Two',
            '',
        ].join('\n'));
    });

    it('rounds the running total rather than each chapter', () => {
        const text = buildChapterMetadata([
            { title: 'A', seconds: 0.0004 },
            { title: 'B', seconds: 0.0004 },
            { title: 'C', seconds: 0.0004 },
        ]);
        expect(text).toContain('END=0\ntitle=A');
        expect(text).toContain('END=1\ntitle=C');
    });

    it('escapes special characters and flattens newlines', () => {
        const text = buildChapterMetadata([{ title: 'a=b;c#d\\e\nf', seconds: 1 }]);
        expect(text).toContain(String.raw`title=a\=b\;c\#d\\e f`);
    });
});

const probe = (file: string, args: string[]) =>
    JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', ...args, file]).toString());

describe('AudioProcessor.mergeAudio', () => {
    let dir: string;
    let chapters: AudioChapter[];
    const durations = [1, 2, 1.5, 0.5];

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-test-'));
        const files = durations.map((d, i) => {
            const file = path.join(dir, `it's ${i}.mp3`);
            execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${d}`, '-ar', '24000', '-ac', '1', '-b:a', '64k', file]);
            return file;
        });
        chapters = [
            { title: 'First; Chapter', files: files.slice(0, 2) },
            { title: 'Second', files: files.slice(2) },
            { title: 'Empty', files: [] },
        ];
    });

    afterAll(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    for (const format of ['m4b', 'mp3'] as const) {
        for (const speed of [1, 1.5]) {
            it(`writes chapters to ${format} at speed ${speed}`, async () => {
                const out = await AudioProcessor.mergeAudio(chapters, dir, `book-${format}-${speed}`, format, { title: 'Book', author: 'Me' }, speed);
                const result = probe(out, ['-show_chapters']);
                expect(result.chapters).toHaveLength(2);
                const first = 3 / speed;
                expect(Number(result.chapters[0].start_time)).toBeCloseTo(0, 1);
                expect(Math.abs(Number(result.chapters[1].start_time) - first)).toBeLessThan(0.05);
                expect(result.chapters[0].tags.title).toBe('First; Chapter');
                expect(result.chapters[1].tags.title).toBe('Second');
            });
        }
    }
});
