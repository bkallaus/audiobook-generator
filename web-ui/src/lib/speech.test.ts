import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SpeechModule from './speech';

let speech: typeof SpeechModule;
let server: http.Server;
let url: string;
let wav: Buffer;
let bogusWav: Buffer;
let root: string;
let statuses: number[];
let requests: { url: string; body: Record<string, unknown> }[];
let hold: boolean;
const previous = { ollama: process.env.OLLAMA_BASE_URL, tts: process.env.TTS_BASE_URL };

const probe = (file: string) =>
    JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).toString());

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-test-'));
    const file = path.join(root, 'tone.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '24000', '-ac', '1', file]);
    wav = fs.readFileSync(file);
    bogusWav = Buffer.from(wav);
    bogusWav.writeUInt32LE(0xffffffff, 4);
    bogusWav.writeUInt32LE(0xffffffff, wav.indexOf('data') + 4);
});

beforeAll(async () => {
    server = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', () => {
            requests.push({ url: req.url ?? '', body: JSON.parse(Buffer.concat(body).toString() || '{}') });
            if (hold) return;
            const status = statuses[requests.length - 1] ?? 200;
            res.statusCode = status;
            res.end(status === 200 ? bogusWav : 'nope');
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.OLLAMA_BASE_URL = url;
    process.env.TTS_BASE_URL = `${url}/v1`;
    speech = await import('./speech');
});

beforeEach(() => {
    statuses = [];
    requests = [];
    hold = false;
    process.env.OLLAMA_BASE_URL = url;
});

afterEach(() => {
    vi.restoreAllMocks();
    server.closeAllConnections();
});

afterAll(() => {
    server.close();
    for (const [key, value] of [['OLLAMA_BASE_URL', previous.ollama], ['TTS_BASE_URL', previous.tts]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

describe('toMp3', () => {
    it('turns a WAV with a bogus length into a 24 kHz mono MP3 of the right duration', async () => {
        const mp3 = await speech.toMp3(bogusWav);
        const file = path.join(root, 'out.mp3');
        fs.writeFileSync(file, mp3);
        const info = probe(file);
        expect(info.streams[0].codec_name).toBe('mp3');
        expect(info.streams[0].sample_rate).toBe('24000');
        expect(info.streams[0].channels).toBe(1);
        expect(Math.abs(Number(info.format.duration) - 2)).toBeLessThan(0.1);
        expect(mp3.includes(Buffer.from('Xing'))).toBe(false);
        expect(mp3.includes(Buffer.from('Info'))).toBe(false);
    });

    it('rejects input ffmpeg cannot decode', async () => {
        await expect(speech.toMp3(Buffer.from('not audio'))).rejects.toThrow();
    });

    it('rejects when already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(speech.toMp3(bogusWav, controller.signal)).rejects.toThrow();
    });
});

describe('synthesize', () => {
    it('sends the exact Phonon body and returns an MP3', async () => {
        const mp3 = await speech.synthesize('Hello there.', { engine: 'phonon', voice: 'phonon:Freya' });
        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('/v1/audio/speech');
        expect(requests[0].body).toEqual({ model: 'phonon', input: 'Hello there.', voice: 'Freya', response_format: 'wav' });
        const file = path.join(root, 'phonon.mp3');
        fs.writeFileSync(file, mp3);
        expect(probe(file).streams[0].codec_name).toBe('mp3');
    });

    it('sends the exact Qwen3 body', async () => {
        await speech.synthesize('Hello.', { engine: 'qwen', voice: 'aiden', instruct: 'Be calm.' });
        expect(requests[0].url).toBe('/v1/audio/speech');
        expect(requests[0].body).toMatchObject({ input: 'Hello.', voice: 'aiden', instruct: 'Be calm.', response_format: 'mp3' });
    });

    it('sends the exact Breeze clone body', async () => {
        await speech.synthesize('Hello.', { engine: 'breeze', refAudio: '/tmp/ref.mp3', refText: 'Ref text.' });
        expect(requests[0].body).toEqual({
            model: 'mlx-community/Breeze-TTS-2-mlx-8bit',
            input: 'Hello.',
            ref_audio: '/tmp/ref.mp3',
            ref_text: 'Ref text.',
        });
    });
});

describe('synthesizePhonon', () => {
    it('retries a 500 then succeeds', async () => {
        statuses = [500, 200];
        await speech.synthesizePhonon('Hi.', 'phonon:Zoey', undefined, [1, 1]);
        expect(requests).toHaveLength(2);
    });

    it('does not retry a 400', async () => {
        statuses = [400];
        await expect(speech.synthesizePhonon('Hi.', 'phonon:Zoey', undefined, [1, 1])).rejects.toThrow('Ollama error: 400');
        expect(requests).toHaveLength(1);
    });

    it('says how to install a missing model on 404', async () => {
        statuses = [404];
        await expect(speech.synthesizePhonon('Hi.', 'phonon:Zoey', undefined, [1, 1])).rejects.toThrow(
            'Phonon is not installed. Run: ollama pull phonon'
        );
        expect(requests).toHaveLength(1);
    });

    it('explains a refused connection', async () => {
        const closed = http.createServer();
        await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve));
        const dead = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
        await new Promise<void>(resolve => closed.close(() => resolve()));
        process.env.OLLAMA_BASE_URL = dead;
        await expect(speech.synthesizePhonon('Hi.', 'phonon:Zoey', undefined, [1, 1])).rejects.toThrow(
            `Could not reach Ollama at ${dead}. Is it running?`
        );
    });

    it('rejects at once when aborted mid request', async () => {
        hold = true;
        const controller = new AbortController();
        const started = Date.now();
        const promise = speech.synthesizePhonon('Hi.', 'phonon:Zoey', controller.signal, [60000]);
        setTimeout(() => controller.abort(), 100);
        await expect(promise).rejects.toThrow();
        expect(Date.now() - started).toBeLessThan(5000);
    });
});
