import http from 'http';
import { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TtsClient, withRetries } from './tts';

let server: http.Server;
let baseUrl: string;
let statuses: number[];
let requests: number;
let bodies: Record<string, unknown>[];

beforeEach(async () => {
    statuses = [];
    requests = 0;
    bodies = [];
    server = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', () => {
            bodies.push(JSON.parse(Buffer.concat(body).toString() || '{}'));
            const status = statuses[requests] ?? 200;
            requests++;
            res.statusCode = status;
            res.end(status === 200 ? 'audio' : 'nope');
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise<void>(resolve => server.close(() => resolve()));
});

const client = (delays: number[] = [1, 1]) => new TtsClient(baseUrl, 'model', delays);

describe('TtsClient.generateAudio', () => {
    it('succeeds after two 500 responses', async () => {
        statuses = [500, 500, 200];
        const audio = await client().generateAudio('hi', 'aiden');
        expect(audio.toString()).toBe('audio');
        expect(requests).toBe(3);
    });

    it('retries on 429', async () => {
        statuses = [429, 200];
        await client().generateAudio('hi', 'aiden');
        expect(requests).toBe(2);
    });

    it('does not retry a 400', async () => {
        statuses = [400];
        await expect(client().generateAudio('hi', 'aiden')).rejects.toThrow('TTS server error: 400');
        expect(requests).toBe(1);
    });

    it('gives up after 3 attempts', async () => {
        statuses = [500, 500, 500, 200];
        await expect(client().generateAudio('hi', 'aiden')).rejects.toThrow('TTS server error: 500');
        expect(requests).toBe(3);
    });

    it('rejects at once when aborted during a wait', async () => {
        statuses = [500, 200];
        const controller = new AbortController();
        const started = Date.now();
        const promise = client([60000, 60000]).generateAudio('hi', 'aiden', controller.signal);
        setTimeout(() => controller.abort(), 100);
        await expect(promise).rejects.toThrow();
        expect(Date.now() - started).toBeLessThan(5000);
        expect(requests).toBe(1);
    });

    it('does not send a request when already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(client().generateAudio('hi', 'aiden', controller.signal)).rejects.toThrow();
        expect(requests).toBe(0);
    });

    it('explains a refused connection', async () => {
        await new Promise<void>(resolve => server.close(() => resolve()));
        server = http.createServer();
        await expect(client().generateAudio('hi', 'aiden')).rejects.toThrow(
            `Could not reach the TTS server at ${baseUrl}. Is it running?`
        );
    });
});

describe('TtsClient Breeze requests', () => {
    afterEach(() => {
        delete process.env.BREEZE_MODEL;
    });

    it('designs a voice with the exact body', async () => {
        const audio = await client().designVoice('Hello there.', 'A warm voice.', 42);
        expect(audio.toString()).toBe('audio');
        expect(bodies[0]).toEqual({
            model: 'mlx-community/Breeze-TTS-2-mlx-8bit',
            input: 'Hello there.',
            max_tokens: 4096,
            instruct: 'A warm voice.',
            seed: 42,
        });
    });

    it('clones a voice with the exact body', async () => {
        await client().cloneVoice('Hello there.', '/tmp/ref.mp3', 'Reference text.');
        expect(bodies[0]).toEqual({
            model: 'mlx-community/Breeze-TTS-2-mlx-8bit',
            input: 'Hello there.',
            max_tokens: 4096,
            ref_audio: '/tmp/ref.mp3',
            ref_text: 'Reference text.',
        });
    });

    it('uses BREEZE_MODEL when set', async () => {
        process.env.BREEZE_MODEL = 'other/breeze';
        await client().cloneVoice('Hi.', '/tmp/ref.mp3', 'Ref.');
        expect((bodies[0] as { model: string }).model).toBe('other/breeze');
    });

    it('retries a 500 when cloning', async () => {
        statuses = [500, 200];
        await client().cloneVoice('Hi.', '/tmp/ref.mp3', 'Ref.');
        expect(requests).toBe(2);
    });

    it('keeps the Qwen3 body unchanged', async () => {
        await client().generateAudio('hi', 'aiden', undefined, 'Be calm.');
        expect(bodies[0]).toEqual({
            model: 'model',
            input: 'hi',
            voice: 'aiden',
            lang_code: 'english',
            response_format: 'mp3',
            max_tokens: 4096,
            instruct: 'Be calm.',
        });
    });
});

describe('withRetries', () => {
    it('returns the first success without waiting', async () => {
        const run = vi.fn().mockResolvedValue('ok');
        await expect(withRetries(run, { delays: [1], describe: e => e as Error })).resolves.toBe('ok');
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('describes the final failure', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(
            withRetries(() => Promise.reject(new Error('boom')), { delays: [1], describe: () => new Error('described') })
        ).rejects.toThrow('described');
    });
});
