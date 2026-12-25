import { execFileSync, spawnSync } from 'child_process';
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
let gapped: Buffer;
let replies: Buffer[];
const previous = { ollama: process.env.OLLAMA_BASE_URL, tts: process.env.TTS_BASE_URL };

const probe = (file: string) =>
    JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).toString());

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-test-'));
    const file = path.join(root, 'tone.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '24000', '-ac', '1', file]);
    wav = fs.readFileSync(file);
    const gap = path.join(root, 'gap.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-af', "volume=0:enable='between(t,1,7)'", '-ar', '24000', '-ac', '1', gap]);
    gapped = fs.readFileSync(gap);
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
            res.end(status === 200 ? replies.shift() ?? bogusWav : 'nope');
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
    replies = [];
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

    it('evens out the volume and adds 0.3 seconds of silence for full cast, still without a Xing header', async () => {
        const quiet = path.join(root, 'quiet.wav');
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-af', 'volume=0.02', '-ar', '24000', '-ac', '1', quiet]);
        const input = fs.readFileSync(quiet);
        const plain = await speech.toMp3(input);
        const polished = await speech.toMp3(input, undefined, { fullCast: true });
        const plainFile = path.join(root, 'plain.mp3');
        const polishedFile = path.join(root, 'polished.mp3');
        fs.writeFileSync(plainFile, plain);
        fs.writeFileSync(polishedFile, polished);
        const gain = (file: string) => {
            const log = spawnSync('ffmpeg', ['-i', file, '-af', 'volumedetect', '-f', 'null', '-']).stderr.toString();
            return Number(/mean_volume: (-?[\d.]+) dB/.exec(log)![1]);
        };
        expect(Number(probe(polishedFile).format.duration) - Number(probe(plainFile).format.duration)).toBeGreaterThan(0.27);
        expect(Number(probe(polishedFile).format.duration) - Number(probe(plainFile).format.duration)).toBeLessThan(0.33);
        expect(gain(polishedFile)).toBeGreaterThan(gain(plainFile) + 10);
        expect(polished.includes(Buffer.from('Xing'))).toBe(false);
        expect(polished.includes(Buffer.from('Info'))).toBe(false);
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
            max_tokens: 4096,
        });
    });
});

describe('synthesize for full cast', () => {
    const slow = () => {
        const file = path.join(root, 'twenty.wav');
        if (!fs.existsSync(file)) {
            execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', '-ar', '24000', '-ac', '1', file]);
        }
        return fs.readFileSync(file);
    };
    const text = 'word '.repeat(20).trim().padEnd(101, 'x');

    it('checks the audio before the pause and loudness step', async () => {
        replies = [slow()];
        const mp3 = await speech.synthesize(text, { engine: 'phonon', voice: 'phonon:Zoey' }, undefined, { fullCast: true });
        expect(requests).toHaveLength(1);
        const file = path.join(root, 'checked.mp3');
        fs.writeFileSync(file, mp3);
        expect(Number(probe(file).format.duration)).toBeGreaterThan(20.3);
    });

    it('still redoes broken audio', async () => {
        replies = [gapped];
        await speech.synthesize('Hello there.', { engine: 'phonon', voice: 'phonon:Zoey' }, undefined, { fullCast: true });
        expect(requests).toHaveLength(2);
    });

    it('applies the same step to engines that already return MP3', async () => {
        replies = [wav];
        const mp3 = await speech.synthesize('Hello.', { engine: 'qwen', voice: 'aiden' }, undefined, { fullCast: true });
        const file = path.join(root, 'qwen.mp3');
        fs.writeFileSync(file, mp3);
        expect(Number(probe(file).format.duration)).toBeGreaterThan(2.2);
    });
});

describe('synthesize quality check', () => {
    const spec = { engine: 'breeze' as const, refAudio: '/tmp/ref.mp3', refText: 'Ref.' };

    it('redoes a section with a long silence, with the same voice', async () => {
        replies = [gapped, gapped];
        await speech.synthesize('Hello there.', spec);
        expect(requests).toHaveLength(3);
        expect(requests[2].body).toEqual(requests[0].body);
    });

    it('redoes a section read impossibly slowly', async () => {
        const slow = path.join(root, 'slow.wav');
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-ar', '24000', '-ac', '1', slow]);
        replies = [fs.readFileSync(slow)];
        await speech.synthesize('word '.repeat(24).trim(), spec);
        expect(requests).toHaveLength(2);
    });

    it('gives up with a clear message instead of keeping bad audio', async () => {
        replies = Array.from({ length: 10 }, () => gapped);
        await expect(speech.synthesize('Hello there.', spec)).rejects.toThrow('The voice model kept producing broken audio for one section. Press Resume to try it again.');
        expect(requests).toHaveLength(6);
    });

    it('checks every engine', async () => {
        replies = [gapped];
        await speech.synthesize('Hello there.', { engine: 'phonon', voice: 'phonon:Zoey' });
        replies = [gapped];
        await speech.synthesize('Hello there.', { engine: 'qwen', voice: 'aiden' });
        expect(requests).toHaveLength(4);
    });
});

describe('synthesizePhonon', () => {
    it.each(['said Tobias.', 'laughed Mara.', 'began the old man.', 'says Pip.', 'shouted Rourke.', 'growled the dog.'])(
        'adds a leading comma so Phonon pronounces "%s" clearly',
        async text => {
            await speech.synthesizePhonon(text, 'phonon:Freya');
            expect(requests[0].body.input).toBe(`, ${text}`);
        }
    );

    it.each(['asked Mara.', '“Yes.”', 'Said the tall man, turning.', 'saidiya smiled.', 'The storm said nothing.'])(
        'leaves "%s" alone',
        async text => {
            await speech.synthesizePhonon(text, 'phonon:Freya');
            expect(requests[0].body.input).toBe(text);
        }
    );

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
