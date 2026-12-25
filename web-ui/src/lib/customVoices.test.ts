import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as CustomVoicesModule from './customVoices';

let voices: typeof CustomVoicesModule;
let server: http.Server;
let root: string;
let mp3: Buffer;
let bodies: Record<string, unknown>[];
let status: number;
const previous = { dataDir: process.env.DATA_DIR, ttsUrl: process.env.TTS_BASE_URL };

const voicesFolder = () => path.join(root, 'data', 'voices');
const uuidOf = (id: string) => id.slice('custom:'.length);

beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-test-'));
    const sample = path.join(root, 'sample.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:a', 'libmp3lame', sample]);
    mp3 = fs.readFileSync(sample);
    server = http.createServer((req, res) => {
        const body: Buffer[] = [];
        req.on('data', c => body.push(c));
        req.on('end', () => {
            bodies.push(JSON.parse(Buffer.concat(body).toString()));
            res.statusCode = status;
            res.end(status === 200 ? mp3 : 'bad');
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.TTS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    process.env.DATA_DIR = path.join(root, 'data');
    voices = await import('./customVoices');
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const [key, value] of [['DATA_DIR', previous.dataDir], ['TTS_BASE_URL', previous.ttsUrl]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
    bodies = [];
    status = 200;
    fs.rmSync(voicesFolder(), { recursive: true, force: true });
});

const description = 'A warm, unhurried older man with a slight rasp.';

describe('createVoice', () => {
    it('designs a clip of the fixed text and saves it', async () => {
        const voice = await voices.createVoice('  Grandfather  ', description);
        expect(voice.id).toMatch(/^custom:[0-9a-f-]{36}$/);
        expect(voice.name).toBe('Grandfather');
        expect(voice.description).toBe(description);
        expect(typeof voice.createdAt).toBe('number');

        expect(bodies).toHaveLength(1);
        expect(bodies[0]).toEqual({
            model: 'mlx-community/Breeze-TTS-2-mlx-8bit',
            input: voices.REFERENCE_TEXT,
            instruct: `${description} Natural audiobook narration at a steady pace.`,
            seed: expect.any(Number),
            max_tokens: 4096,
        });
        const seed = bodies[0].seed as number;
        expect(Number.isInteger(seed) && seed >= 0 && seed <= 2 ** 32 - 1).toBe(true);

        const folder = path.join(voicesFolder(), uuidOf(voice.id));
        expect(fs.readFileSync(path.join(folder, 'reference.mp3')).equals(mp3)).toBe(true);
        expect(JSON.parse(fs.readFileSync(path.join(folder, 'voice.json'), 'utf-8'))).toEqual(voice);
        expect(fs.readdirSync(voicesFolder())).toEqual([uuidOf(voice.id)]);
    });

    it('lists, finds and deletes a saved voice', async () => {
        const first = await voices.createVoice('First', description);
        const second = await voices.createVoice('Second', description);
        expect(voices.listVoices().map(v => v.id)).toEqual([first.id, second.id]);
        expect(voices.isKnownVoice(first.id)).toBe(true);
        expect(voices.voiceReferencePath(first.id)).toBe(path.join(voicesFolder(), uuidOf(first.id), 'reference.mp3'));

        expect(voices.deleteVoice(first.id)).toBe(true);
        expect(voices.deleteVoice(first.id)).toBe(false);
        expect(voices.isKnownVoice(first.id)).toBe(false);
        expect(voices.voiceReferencePath(first.id)).toBeNull();
        expect(voices.listVoices().map(v => v.id)).toEqual([second.id]);
    });

    it.each([
        ['', description],
        ['   ', description],
        ['x'.repeat(41), description],
        ['Name', 'too short'],
        ['Name', 'x'.repeat(301)],
    ])('rejects name %j and description of %j', async (name, text) => {
        await expect(voices.createVoice(name, text)).rejects.toBeInstanceOf(voices.VoiceInputError);
        expect(bodies).toHaveLength(0);
        expect(fs.existsSync(voicesFolder())).toBe(false);
    });

    it('accepts the limits', async () => {
        await voices.createVoice('x', 'x'.repeat(10));
        await voices.createVoice('x'.repeat(40), 'x'.repeat(300));
        expect(voices.listVoices()).toHaveLength(2);
    });

    it('saves nothing when the TTS server fails', async () => {
        status = 400;
        await expect(voices.createVoice('Broken', description)).rejects.toThrow('TTS server error: 400');
        expect(voices.listVoices()).toEqual([]);
        expect(fs.existsSync(voicesFolder())).toBe(false);
    });

    it('saves nothing when aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(voices.createVoice('Aborted', description, controller.signal)).rejects.toThrow();
        expect(voices.listVoices()).toEqual([]);
    });
});

describe('voice ids', () => {
    it('knows built-in, Phonon and saved voices only', async () => {
        const voice = await voices.createVoice('Known', description);
        expect(voices.isKnownVoice('aiden')).toBe(true);
        expect(voices.isKnownVoice('phonon:Freya')).toBe(true);
        expect(voices.isKnownVoice(voice.id)).toBe(true);
        expect(voices.isKnownVoice('nobody')).toBe(false);
        expect(voices.isKnownVoice('phonon:Nobody')).toBe(false);
        expect(voices.isKnownVoice('phonon:default')).toBe(false);
        expect(voices.isKnownVoice('custom:00000000-0000-4000-8000-000000000000')).toBe(false);
    });

    it('never touches the disk for ids that are not UUIDs', async () => {
        const voice = await voices.createVoice('Safe', description);
        for (const id of ['custom:..', 'custom:../' + uuidOf(voice.id), uuidOf(voice.id), 'custom:', 'custom:%2e%2e']) {
            expect(voices.isKnownVoice(id)).toBe(false);
            expect(voices.deleteVoice(id)).toBe(false);
            expect(voices.voiceReferencePath(id)).toBeNull();
        }
        expect(voices.listVoices()).toHaveLength(1);
    });

    it('ignores stray folders when listing', async () => {
        await voices.createVoice('Real', description);
        fs.mkdirSync(path.join(voicesFolder(), 'stray'));
        fs.mkdirSync(path.join(voicesFolder(), '00000000-0000-4000-8000-000000000000'));
        expect(voices.listVoices().map(v => v.name)).toEqual(['Real']);
    });

    it('lists nothing before any voice exists', () => {
        expect(voices.listVoices()).toEqual([]);
    });
});
