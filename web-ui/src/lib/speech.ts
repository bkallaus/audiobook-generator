import axios, { isAxiosError } from 'axios';
import { spawn } from 'child_process';
import { REQUEST_TIMEOUT_MS, RETRY_DELAYS_MS, TtsClient, withRetries } from '@/lib/tts';

export type VoiceSpec =
    | { engine: 'qwen'; voice: string; instruct?: string }
    | { engine: 'phonon'; voice: string }
    | { engine: 'breeze'; refAudio: string; refText: string };

const PHONON_PREFIX = 'phonon:';
const ollamaBaseUrl = () => process.env.OLLAMA_BASE_URL || 'http://localhost:11434';

const describeOllamaFailure = (error: unknown, baseUrl: string) => {
    if (isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
            return new Error(`Could not reach Ollama at ${baseUrl}. Is it running?`);
        }
        if (error.response?.status === 404) {
            return new Error('Phonon is not installed. Run: ollama pull phonon');
        }
        return new Error(`Ollama error: ${error.response?.status ?? error.message}`);
    }
    return error instanceof Error ? error : new Error(`Ollama error: ${String(error)}`);
};

export function toMp3(audio: Buffer, signal?: AbortSignal): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const child = spawn(
            'ffmpeg',
            ['-v', 'error', '-i', 'pipe:0', '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1'],
            { signal }
        );
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        child.stdout.on('data', chunk => out.push(chunk));
        child.stderr.on('data', chunk => err.push(chunk));
        child.stdin.on('error', () => {});
        child.on('error', error => reject(signal?.aborted ? signal.reason : error));
        child.on('close', code => {
            if (code === 0 && out.length > 0) resolve(Buffer.concat(out));
            else reject(new Error(`ffmpeg could not convert the audio: ${Buffer.concat(err).toString().trim() || `exit ${code}`}`));
        });
        child.stdin.end(audio);
    });
}

export async function synthesizePhonon(
    text: string,
    voice: string,
    signal?: AbortSignal,
    delays: number[] = RETRY_DELAYS_MS
): Promise<Buffer> {
    const baseUrl = ollamaBaseUrl();
    const wav = await withRetries(
        async () => {
            const response = await axios.post(
                `${baseUrl}/v1/audio/speech`,
                {
                    model: 'phonon',
                    input: text,
                    voice: voice.startsWith(PHONON_PREFIX) ? voice.slice(PHONON_PREFIX.length) : voice,
                    response_format: 'wav',
                },
                { responseType: 'arraybuffer', signal, timeout: REQUEST_TIMEOUT_MS }
            );
            return Buffer.from(response.data);
        },
        { signal, delays, describe: error => describeOllamaFailure(error, baseUrl) }
    );
    return toMp3(wav, signal);
}

export function synthesize(text: string, spec: VoiceSpec, signal?: AbortSignal): Promise<Buffer> {
    switch (spec.engine) {
        case 'qwen':
            return new TtsClient().generateAudio(text, spec.voice, signal, spec.instruct);
        case 'phonon':
            return synthesizePhonon(text, spec.voice, signal);
        case 'breeze':
            return new TtsClient().cloneVoice(text, spec.refAudio, spec.refText, signal);
    }
}
