import axios, { isAxiosError } from 'axios';
import { spawn } from 'child_process';
import { REQUEST_TIMEOUT_MS, RETRY_DELAYS_MS, TtsClient, withRetries } from '@/lib/tts';

export type VoiceSpec =
    | { engine: 'qwen'; voice: string; instruct?: string }
    | { engine: 'phonon'; voice: string }
    | { engine: 'breeze'; refAudio: string; refText: string };

const PHONON_PREFIX = 'phonon:';
const UNCLEAR_OPENING = /^(said|says|laughed|began|shouted|growled)\b/;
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

export interface SynthesizeOptions { fullCast?: boolean }

const FULL_CAST_FILTER = 'loudnorm=I=-19:TP=-2:LRA=11,apad=pad_dur=0.3';

export function toMp3(audio: Buffer, signal?: AbortSignal, options: SynthesizeOptions = {}): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const child = spawn(
            'ffmpeg',
            ['-v', 'error', '-i', 'pipe:0', ...(options.fullCast ? ['-af', FULL_CAST_FILTER] : []), '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1'],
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
                    input: UNCLEAR_OPENING.test(text) ? `, ${text}` : text,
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

const MAX_ATTEMPTS = 6;
const MAX_SILENCE_SECONDS = 5;
const MIN_CHARS_PER_SECOND = 5;
const PACE_CHECK_MIN_CHARS = 100;

function inspectAudio(audio: Buffer, signal?: AbortSignal): Promise<{ seconds: number; longestSilence: number }> {
    return new Promise((resolve, reject) => {
        const child = spawn('ffmpeg', ['-nostdin', '-i', 'pipe:0', '-af', 'silencedetect=n=-40dB:d=1', '-f', 'null', '-'], { signal });
        const err: Buffer[] = [];
        child.stderr.on('data', chunk => err.push(chunk));
        child.stdin.on('error', () => {});
        child.on('error', error => reject(signal?.aborted ? signal.reason : error));
        child.on('close', code => {
            const log = Buffer.concat(err).toString();
            if (code !== 0) {
                reject(new Error('The voice model returned audio that could not be read'));
                return;
            }
            const [hours, minutes, seconds] = [...log.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1)?.slice(1).map(Number) ?? [0, 0, 0];
            const silences = [...log.matchAll(/silence_duration: ([\d.]+)/g)].map(match => Number(match[1]));
            resolve({ seconds: hours * 3600 + minutes * 60 + seconds, longestSilence: Math.max(0, ...silences) });
        });
        child.stdin.end(audio);
    });
}

async function soundsBroken(text: string, audio: Buffer, signal?: AbortSignal): Promise<boolean> {
    const { seconds, longestSilence } = await inspectAudio(audio, signal);
    const tooSlow = text.length >= PACE_CHECK_MIN_CHARS && text.length / seconds < MIN_CHARS_PER_SECOND;
    return longestSilence >= MAX_SILENCE_SECONDS || tooSlow;
}

export async function synthesize(text: string, spec: VoiceSpec, signal?: AbortSignal, options: SynthesizeOptions = {}): Promise<Buffer> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const audio = await generate(text, spec, signal);
        if (!(await soundsBroken(text, audio, signal))) return options.fullCast ? toMp3(audio, signal, options) : audio;
        console.warn(`Redoing a section with broken audio (attempt ${attempt} of ${MAX_ATTEMPTS}, ${spec.engine})`);
    }
    throw new Error('The voice model kept producing broken audio for one section. Press Resume to try it again.');
}

function generate(text: string, spec: VoiceSpec, signal?: AbortSignal): Promise<Buffer> {
    switch (spec.engine) {
        case 'qwen':
            return new TtsClient().generateAudio(text, spec.voice, signal, spec.instruct);
        case 'phonon':
            return synthesizePhonon(text, spec.voice, signal);
        case 'breeze':
            return new TtsClient().cloneVoice(text, spec.refAudio, spec.refText, signal);
    }
}
