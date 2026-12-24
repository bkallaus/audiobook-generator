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

    describe('metadata and cover', () => {
        let cover: string;
        let corrupt: string;

        beforeAll(() => {
            cover = path.join(dir, 'cover.png');
            execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', cover]);
            corrupt = path.join(dir, 'corrupt.png');
            fs.writeFileSync(corrupt, 'not an image');
        });

        for (const format of ['m4b', 'mp3'] as const) {
            it(`writes tags, cover and chapters to ${format}`, async () => {
                const out = await AudioProcessor.mergeAudio(
                    chapters, dir, `tagged-${format}`, format,
                    { title: 'The Book', author: 'A. Writer', coverPath: cover }
                );
                const result = probe(out, ['-show_chapters', '-show_streams', '-show_format']);
                const tags = Object.fromEntries(
                    Object.entries(result.format.tags as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])
                );
                expect(tags.title).toBe('The Book');
                expect(tags.artist).toBe('A. Writer');
                expect(tags.album).toBe('The Book');
                expect(tags.album_artist).toBe('A. Writer');
                const video = result.streams.filter((s: { codec_type: string }) => s.codec_type === 'video');
                expect(video).toHaveLength(1);
                expect(video[0].disposition.attached_pic).toBe(1);
                expect(result.chapters).toHaveLength(2);
                expect(result.chapters[0].tags.title).toBe('First; Chapter');
            });

            it(`still produces ${format} audio when the cover is corrupt`, async () => {
                const out = await AudioProcessor.mergeAudio(
                    chapters, dir, `corrupt-${format}`, format,
                    { title: 'The Book', coverPath: corrupt }
                );
                const result = probe(out, ['-show_chapters', '-show_streams']);
                expect(result.streams.some((s: { codec_type: string }) => s.codec_type === 'video')).toBe(false);
                expect(result.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
                expect(result.chapters).toHaveLength(2);
            });
        }
    });
});
