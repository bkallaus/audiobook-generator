import ffmpeg from 'fluent-ffmpeg';
import fs from 'fs';
import path from 'path';
import os from 'os';

export class AudioProcessor {
    static async mergeAudio(
        inputFiles: string[],
        outputDir: string,
        filename: string,
        format: 'm4b' | 'mp3',
        metadata: { title?: string; author?: string },
        speed: number = 1.0
    ): Promise<string> {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-merge-'));
        // The TTS model has no native speed control, so tempo is applied here.
        // atempo changes speed without shifting pitch; it accepts 0.5–100.
        const changeSpeed = Math.abs(speed - 1.0) > 0.001;

        const outputPath = path.join(outputDir, `${filename}.${format}`);
        const fileListPath = path.join(tempDir, 'files.txt');

        // Create ffmpeg concat list
        const fileContent = inputFiles.map(f => `file '${f}'`).join('\n');
        fs.writeFileSync(fileListPath, fileContent);

        return new Promise((resolve, reject) => {
            let command = ffmpeg()
                .input(fileListPath)
                .inputOptions(['-f', 'concat', '-safe', '0'])
                .output(outputPath);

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
                command = command.audioFilters(`atempo=${Math.min(Math.max(speed, 0.5), 2.0)}`);
            }

            if (metadata.title) command = command.outputOptions('-metadata', `title=${metadata.title}`);
            if (metadata.author) command = command.outputOptions('-metadata', `artist=${metadata.author}`); // 'artist' is often used for author in audio files

            command
                .on('end', () => {
                    // Cleanup temp files
                    fs.rmSync(tempDir, { recursive: true, force: true });
                    resolve(outputPath);
                })
                .on('error', (err) => {
                    // Cleanup temp files
                    fs.rmSync(tempDir, { recursive: true, force: true });
                    reject(err);
                })
                .run();
        });
    }
}
