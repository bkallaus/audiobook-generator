import ffmpeg from 'fluent-ffmpeg';
import fs from 'fs';
import path from 'path';
import os from 'os';
import pLimit from 'p-limit';

export interface AudioChapter { title: string; files: string[] }

const MIN_SPEED = 0.5;
const MAX_SPEED = 2.0;
const PROBE_CONCURRENCY = 8;

const escapeMetadata = (value: string) =>
    value.replace(/[\\=;#]/g, '\\$&').replace(/[\r\n]+/g, ' ');

const probeDuration = (file: string) =>
    new Promise<number>((resolve, reject) => {
        ffmpeg.ffprobe(file, (err, data) => {
            if (err) reject(err);
            else resolve(Number(data.format.duration) || 0);
        });
    });

export function buildChapterMetadata(chapters: { title: string; seconds: number }[]): string {
    let total = 0;
    let start = 0;
    const blocks = chapters.map(chapter => {
        total += chapter.seconds;
        const end = Math.round(total * 1000);
        const block = [
            '[CHAPTER]',
            'TIMEBASE=1/1000',
            `START=${start}`,
            `END=${end}`,
            `title=${escapeMetadata(chapter.title)}`,
        ].join('\n');
        start = end;
        return block;
    });
    return [';FFMETADATA1', ...blocks, ''].join('\n');
}

export class AudioProcessor {
    static async mergeAudio(
        chapters: AudioChapter[],
        outputDir: string,
        filename: string,
        format: 'm4b' | 'mp3',
        metadata: { title?: string; author?: string; coverPath?: string },
        speed: number = 1.0
    ): Promise<string> {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-merge-'));
        // The TTS model has no native speed control, so tempo is applied here.
        // atempo changes speed without shifting pitch; it accepts 0.5–100.
        const changeSpeed = Math.abs(speed - 1.0) > 0.001;
        const clampedSpeed = Math.min(Math.max(speed, MIN_SPEED), MAX_SPEED);

        const outputPath = path.join(outputDir, `${filename}.${format}`);
        const fileListPath = path.join(tempDir, 'files.txt');
        const metadataPath = path.join(tempDir, 'chapters.txt');

        try {
            const nonEmpty = chapters.filter(chapter => chapter.files.length > 0);
            const limit = pLimit(PROBE_CONCURRENCY);
            const timed = await Promise.all(nonEmpty.map(async chapter => {
                const durations = await Promise.all(chapter.files.map(f => limit(() => probeDuration(f))));
                const seconds = durations.reduce((sum, d) => sum + d, 0) / clampedSpeed;
                return { title: chapter.title, seconds };
            }));

            const inputFiles = nonEmpty.flatMap(chapter => chapter.files);
            const fileContent = inputFiles.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');
            fs.writeFileSync(fileListPath, fileContent);
            fs.writeFileSync(metadataPath, buildChapterMetadata(timed));
        } catch (err) {
            fs.rmSync(tempDir, { recursive: true, force: true });
            throw err;
        }

        const encode = (coverPath?: string) => new Promise<void>((resolve, reject) => {
            let command = ffmpeg()
                .input(fileListPath)
                .inputOptions(['-f', 'concat', '-safe', '0'])
                .input(metadataPath);

            if (coverPath) command = command.input(coverPath);

            command = command
                .outputOptions(['-map', '0:a', ...(coverPath ? ['-map', '2:v'] : []), '-map_metadata', '1', '-map_chapters', '1'])
                .output(outputPath);

            if (coverPath) {
                command = command.outputOptions(['-c:v', 'copy', '-disposition:v:0', 'attached_pic']);
                if (format === 'mp3') command = command.outputOptions(['-id3v2_version', '3']);
            }

            if (format === 'm4b') {
                command = command
                    .audioCodec('aac')
                    .audioBitrate('128k')
                    .outputOptions('-movflags', '+faststart');
            } else if (changeSpeed) {
                // Tempo change requires re-encoding
                command = command
                    .audioCodec('libmp3lame')
                    .audioBitrate('128k');
            } else {
                // Inputs are already MP3 from the TTS server, so copy the stream.
                // This avoids re-encoding artifacts and is much faster.
                command = command
                    .audioCodec('copy');
            }

            if (changeSpeed) {
                command = command.audioFilters(`atempo=${clampedSpeed}`);
            }

            if (metadata.title) {
                command = command.outputOptions('-metadata', `title=${metadata.title}`, '-metadata', `album=${metadata.title}`);
            }
            if (metadata.author) {
                command = command.outputOptions('-metadata', `artist=${metadata.author}`, '-metadata', `album_artist=${metadata.author}`);
            }

            command
                .on('end', () => resolve())
                .on('error', (err) => reject(err))
                .run();
        });

        try {
            try {
                await encode(metadata.coverPath);
            } catch (error) {
                if (!metadata.coverPath) throw error;
                fs.rmSync(outputPath, { force: true });
                await encode();
            }
            return outputPath;
        } finally {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    }
}
