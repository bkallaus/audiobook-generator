import http from 'http';
import { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectSpeakers, NARRATOR } from './speakers';

interface ChatBody {
    model: string;
    messages?: { role: string; content: string }[];
    stream?: boolean;
    think?: boolean;
    format?: unknown;
    options?: { temperature: number; num_ctx: number };
    keep_alive?: number;
}

type Reply = { status?: number; body?: unknown; raw?: string };

let server: http.Server;
let bodies: ChatBody[];
let unloads: ChatBody[];
let script: Reply[];
let responder: ((body: ChatBody, index: number) => Reply) | null;

const reply = (characters: { name: string; description?: string; gender?: string }[], lines: [number, string][]): Reply => ({
    body: {
        characters: characters.map(c => ({ description: 'a voice', gender: 'unknown', ...c })),
        lines: lines.map(([id, speaker]) => ({ id, speaker })),
    },
});

const prompt = (body: ChatBody) => body.messages!.map(m => m.content).join('\n');
const numbers = (body: ChatBody) => [...body.messages!.at(-1)!.content.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1]));
const allWords = (text: string) => text.split(/\s+/).filter(Boolean);
const segmentWords = (segments: { text: string }[]) => segments.flatMap(s => allWords(s.text));

beforeEach(async () => {
    bodies = [];
    unloads = [];
    script = [];
    responder = null;
    server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
            const body = JSON.parse(Buffer.concat(chunks).toString()) as ChatBody;
            if (body.keep_alive === 0) {
                unloads.push(body);
                res.end('{}');
                return;
            }
            const index = bodies.length;
            bodies.push(body);
            const next = responder ? responder(body, index) : script[index] ?? reply([], []);
            res.statusCode = next.status ?? 200;
            res.setHeader('content-type', 'application/json');
            if (next.status && next.status >= 400) {
                res.end(JSON.stringify(next.body ?? { error: 'nope' }));
                return;
            }
            const content = next.raw ?? JSON.stringify(next.body);
            res.end(JSON.stringify({ message: { role: 'assistant', content }, done: true }));
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.CAST_MODEL = 'test-model';
});

afterEach(async () => {
    delete process.env.OLLAMA_BASE_URL;
    delete process.env.CAST_MODEL;
    await new Promise<void>(resolve => server.close(() => resolve()));
});

const chapter = (text: string) => ({ title: 'Chapter', text });

describe('detectSpeakers', () => {
    it('sends no request for text without dialogue and keeps every word', async () => {
        const text = 'One two.\nThree four.';
        const result = await detectSpeakers([chapter(text), chapter('Five.')]);
        expect(bodies).toHaveLength(0);
        expect(unloads).toHaveLength(0);
        expect(result.characters).toEqual([]);
        expect(result.segments).toEqual([
            { chapter: 0, speaker: NARRATOR, text: 'One two.\nThree four.' },
            { chapter: 1, speaker: NARRATOR, text: 'Five.' },
        ]);
    });

    it('assigns speakers and builds characters', async () => {
        script = [
            reply(
                [
                    { name: 'Anna Reed', description: 'a warm alto', gender: 'female' },
                    { name: 'Tom', description: 'a gruff baritone', gender: 'male' },
                ],
                [[1, 'Anna Reed'], [2, 'Anna Reed'], [3, 'Tom']],
            ),
        ];
        const text = 'The room was quiet.\n“Hello,” said Anna. “How are you?” Tom looked up. “Fine.” She nodded.';
        const result = await detectSpeakers([chapter(text)]);
        expect(result.characters).toEqual([
            { name: 'Anna Reed', description: 'a warm alto', gender: 'female', lines: 2 },
            { name: 'Tom', description: 'a gruff baritone', gender: 'male', lines: 1 },
        ]);
        expect(result.segments).toEqual([
            { chapter: 0, speaker: NARRATOR, text: 'The room was quiet.' },
            { chapter: 0, speaker: 'Anna Reed', text: '“Hello,”' },
            { chapter: 0, speaker: NARRATOR, text: 'said Anna.' },
            { chapter: 0, speaker: 'Anna Reed', text: '“How are you?”' },
            { chapter: 0, speaker: NARRATOR, text: 'Tom looked up.' },
            { chapter: 0, speaker: 'Tom', text: '“Fine.”' },
            { chapter: 0, speaker: NARRATOR, text: 'She nodded.' },
        ]);
    });

    it('merges neighbouring speech by the same speaker in a paragraph but not across paragraphs', async () => {
        script = [reply([{ name: 'Anna' }], [[1, 'Anna'], [2, 'Anna'], [3, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.” “Two.”\n“Three.”')]);
        expect(result.segments).toEqual([
            { chapter: 0, speaker: 'Anna', text: '“One.” “Two.”' },
            { chapter: 0, speaker: 'Anna', text: '“Three.”' },
        ]);
    });

    it('sends the documented request', async () => {
        script = [reply([], [[1, 'NONE']])];
        await detectSpeakers([chapter('He said “hi”.')]);
        const body = bodies[0];
        expect(body.model).toBe('test-model');
        expect(body.stream).toBe(false);
        expect(body.think).toBe(false);
        expect(body.options).toEqual({ temperature: 0, num_ctx: 16384 });
        expect(body.format).toMatchObject({ type: 'object', required: ['characters', 'lines'] });
        expect(prompt(body)).toContain('[1]“hi”');
        expect(prompt(body)).toContain('NONE');
    });

    it('splits windows at 25 speech passages', async () => {
        const text = Array.from({ length: 60 }, (_, i) => `“Line ${i}.”`).join('\n');
        await detectSpeakers([chapter(text)]);
        expect(bodies.map(b => numbers(b).length)).toEqual([25, 25, 10]);
        expect(numbers(bodies[1])[0]).toBe(1);
    });

    it('splits windows at 6000 characters without splitting a paragraph', async () => {
        const paragraph = (label: string) => `“${label} ${'word '.repeat(300)}”`;
        const text = ['a', 'b', 'c', 'd'].map(paragraph).join('\n');
        const result = await detectSpeakers([chapter(text)]);
        expect(bodies.map(b => numbers(b).length)).toEqual([3, 1]);
        expect(segmentWords(result.segments)).toEqual(allWords(text));
    });

    it('splits a paragraph that alone exceeds the limit', async () => {
        const paragraph = Array.from({ length: 30 }, (_, i) => `“Line ${i}.”`).join(' ');
        const result = await detectSpeakers([chapter(paragraph)]);
        expect(bodies.map(b => numbers(b).length)).toEqual([25, 5]);
        expect(segmentWords(result.segments)).toEqual(allWords(paragraph));
    });

    it('does not split windows across chapters and numbers them from 1', async () => {
        await detectSpeakers([chapter('“A.”'), chapter('“B.”')]);
        expect(bodies).toHaveLength(2);
        expect(numbers(bodies[1])).toEqual([1]);
    });

    it('carries characters and previous text into the next window', async () => {
        script = [
            reply([{ name: 'Anna Reed', description: 'a warm alto', gender: 'female' }], [[1, 'Anna Reed']]),
            reply([], [[1, 'Anna Reed']]),
        ];
        const first = Array.from({ length: 25 }, (_, i) => `“Line ${i}.”`).join('\n');
        const second = '“Second window.”';
        const result = await detectSpeakers([chapter(`${first}\n${second}`)]);
        expect(prompt(bodies[0])).not.toContain('Anna Reed');
        expect(prompt(bodies[1])).toContain('Anna Reed');
        expect(prompt(bodies[1])).toContain('a warm alto');
        expect(prompt(bodies[1])).toContain('Anna Reed: “Line 0.”');
        expect(prompt(bodies[1])).toContain('Narrator: “Line 24.”');
        expect(result.characters).toEqual([
            { name: 'Anna Reed', description: 'a warm alto', gender: 'female', lines: 2 },
        ]);
        expect(result.segments.at(-1)).toEqual({ chapter: 0, speaker: 'Anna Reed', text: '“Second window.”' });
    });

    it('limits previous text to 1500 characters', async () => {
        const long = `“${'x'.repeat(5000)}”`;
        await detectSpeakers([chapter(`${long}\n${Array.from({ length: 25 }, () => '“Hi.”').join('\n')}\n“Last.”`)]);
        const content = prompt(bodies[bodies.length - 1]);
        expect(content.match(/x+/g)?.[0].length ?? 0).toBeLessThanOrEqual(1500);
    });

    it('reuses a known name when the reply lists it again', async () => {
        script = [
            reply([{ name: 'Anna Reed', gender: 'female' }], [[1, 'Anna Reed']]),
            reply([{ name: 'anna reed', gender: 'male' }], [[1, 'ANNA REED']]),
        ];
        const text = `${Array.from({ length: 25 }, () => '“Hi.”').join('\n')}\n“Again.”`;
        const result = await detectSpeakers([chapter(text)]);
        expect(result.characters).toHaveLength(1);
        expect(result.characters[0]).toMatchObject({ name: 'Anna Reed', gender: 'female', lines: 2 });
    });

    it('uses the narrator for missing ids, NONE, empty speakers and unknown names', async () => {
        script = [
            reply(
                [{ name: 'Anna' }],
                [[1, 'Anna'], [2, 'NONE'], [3, ''], [5, 'Anna'], [99, 'Anna'], [0, 'Anna'], [6, 'Stranger']],
            ),
        ];
        const text = '“One.”\n“Two.”\n“Three.”\n“Four.”\n“Five.”\n“Six.”';
        const result = await detectSpeakers([chapter(text)]);
        expect(result.segments.map(s => s.speaker)).toEqual(['Anna', NARRATOR, 'Anna', NARRATOR]);
        expect(result.segments[1].text).toBe('“Two.”\n“Three.”\n“Four.”');
        expect(result.characters).toEqual([{ name: 'Anna', description: 'a voice', gender: 'unknown', lines: 2 }]);
    });

    it('accepts the narrator name and ignores a character called Narrator', async () => {
        script = [reply([{ name: 'Narrator' }], [[1, 'Narrator']])];
        const result = await detectSpeakers([chapter('“One.”')]);
        expect(result.characters).toEqual([]);
        expect(result.segments).toEqual([{ chapter: 0, speaker: NARRATOR, text: '“One.”' }]);
    });

    it('treats an unknown gender value as unknown', async () => {
        script = [reply([{ name: 'Anna', gender: 'robot' }], [[1, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.”')]);
        expect(result.characters[0].gender).toBe('unknown');
    });

    it('matches names ignoring a title when exactly one character fits', async () => {
        script = [
            reply([{ name: 'Sherlock Holmes' }, { name: 'Dr. Watson' }], [[1, 'Sherlock Holmes'], [2, 'Dr. Watson']]),
            reply([], [[1, 'Mr Holmes'], [2, 'WATSON'], [3, 'inspector holmes'], [4, 'Holmes']]),
        ];
        const text = `${Array.from({ length: 25 }, () => '“Hi.”').join('\n')}\n“A.”\n“B.”\n“C.”\n“D.”`;
        const result = await detectSpeakers([chapter(text)]);
        const last = result.segments.slice(-1)[0];
        expect(last.speaker).toBe('Sherlock Holmes');
        const names = result.segments.map(s => s.speaker);
        expect(names.slice(-4)).toEqual(['Sherlock Holmes', 'Dr. Watson', 'Sherlock Holmes', 'Sherlock Holmes']);
        expect(result.characters.map(c => c.name)).toEqual(['Sherlock Holmes', 'Dr. Watson']);
    });

    it('gives the narrator a line when two characters share a surname', async () => {
        script = [
            reply([{ name: 'John Smith' }, { name: 'Mary Smith' }], [[1, 'John Smith'], [2, 'Mary Smith']]),
            reply([], [[1, 'Smith'], [2, 'Mr Smith'], [3, 'Mary Smith'], [4, 'John']]),
        ];
        const text = `${Array.from({ length: 25 }, () => '“Hi.”').join('\n')}\n“A.”\n“B.”\n“C.”\n“D.”`;
        const result = await detectSpeakers([chapter(text)]);
        expect(result.segments.slice(-3).map(s => s.speaker)).toEqual([NARRATOR, 'Mary Smith', 'John Smith']);
        expect(result.characters.map(c => c.name)).toEqual(['John Smith', 'Mary Smith']);
    });

    it('keeps characters that differ only by title apart', async () => {
        script = [
            reply([{ name: 'Mr Smith' }, { name: 'Mrs Smith' }], [[1, 'Mr Smith'], [2, 'Mrs Smith']]),
            reply([], [[1, 'Mrs. Smith'], [2, 'Smith']]),
        ];
        const text = `${Array.from({ length: 25 }, () => '“Hi.”').join('\n')}\n“A.”\n“B.”`;
        const result = await detectSpeakers([chapter(text)]);
        expect(result.segments.slice(-2).map(s => s.speaker)).toEqual(['Mrs Smith', NARRATOR]);
    });

    it('keeps family members of different genders apart', async () => {
        script = [
            reply([{ name: 'Thomas Whitby', gender: 'male' }], [[1, 'Thomas Whitby'], [2, 'Mrs. Whitby']]),
            reply([{ name: 'Mrs. Whitby', gender: 'female' }], [[1, 'Mrs. Whitby'], [2, 'Mr. Whitby']]),
        ];
        const text = `“A.”\n“B.”\n${Array.from({ length: 23 }, () => '“Hi.”').join('\n')}\n“C.”\n“D.”`;
        const result = await detectSpeakers([chapter(text)]);
        expect(result.segments[1].speaker).toBe(NARRATOR);
        expect(result.segments.slice(-2).map(s => s.speaker)).toEqual(['Mrs. Whitby', 'Thomas Whitby']);
    });

    it('does not merge a full name into a parent known only by title and surname', async () => {
        script = [
            reply(
                [{ name: 'Mr. Ashcroft', gender: 'male' }, { name: 'Daniel Ashcroft', gender: 'male' }],
                [[1, 'Mr. Ashcroft'], [2, 'Daniel Ashcroft'], [3, 'Daniel']],
            ),
            reply([{ name: 'Peter Ashcroft', gender: 'male' }], [[1, 'Peter Ashcroft'], [2, 'Mr. Ashcroft'], [3, 'George Ashcroft']]),
        ];
        const text = `“A.”\n“B.”\n“C.”\n${Array.from({ length: 22 }, () => '“Hi.”').join('\n')}\n“D.”\n“E.”\n“F.”`;
        const result = await detectSpeakers([chapter(text)]);
        expect(result.segments.slice(0, 3).map(s => s.speaker)).toEqual(['Mr. Ashcroft', 'Daniel Ashcroft', 'Daniel Ashcroft']);
        expect(result.segments.slice(-3).map(s => s.speaker)).toEqual(['Peter Ashcroft', 'Mr. Ashcroft', NARRATOR]);
    });

    it('keeps people listed in the same reply apart', async () => {
        script = [reply([{ name: 'Martha Whitby', gender: 'female' }, { name: 'Mrs. Whitby', gender: 'female' }], [[1, 'Martha Whitby'], [2, 'Mrs. Whitby']])];
        const result = await detectSpeakers([chapter('“A.”\n“B.”')]);
        expect(result.segments.map(s => s.speaker)).toEqual(['Martha Whitby', 'Mrs. Whitby']);
    });

    it('retries invalid JSON once', async () => {
        script = [{ raw: 'not json' }, reply([{ name: 'Anna' }], [[1, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.”')]);
        expect(bodies).toHaveLength(2);
        expect(result.segments[0].speaker).toBe('Anna');
    });

    it('retries a reply of the wrong shape once', async () => {
        script = [{ body: { characters: 'x' } }, reply([{ name: 'Anna' }], [[1, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.”')]);
        expect(bodies).toHaveLength(2);
        expect(result.segments[0].speaker).toBe('Anna');
    });

    it('sends the whole window to the narrator after two invalid replies and does not save it', async () => {
        script = [{ raw: 'nope' }, { raw: '{' }];
        const saved: number[] = [];
        const text = 'Before.\n“One.” “Two.”\nAfter.';
        const result = await detectSpeakers([chapter(text)], { saveWindow: i => saved.push(i) });
        expect(bodies).toHaveLength(2);
        expect(saved).toEqual([]);
        expect(result.characters).toEqual([]);
        expect(result.segments).toEqual([{ chapter: 0, speaker: NARRATOR, text: 'Before.\n“One.” “Two.”\nAfter.' }]);
    });

    it('retries a server error', async () => {
        script = [{ status: 500 }, reply([{ name: 'Anna' }], [[1, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.”')]);
        expect(bodies).toHaveLength(2);
        expect(result.segments[0].speaker).toBe('Anna');
    });

    it('reuses saved windows without calling Ollama and saves new ones', async () => {
        const text = `${Array.from({ length: 25 }, (_, i) => `“Line ${i}.”`).join('\n')}\n“Last.”`;
        script = [reply([{ name: 'Anna', gender: 'female' }], Array.from({ length: 25 }, (_, i) => [i + 1, 'Anna'] as [number, string]))];
        const store = new Map<number, unknown>();
        const first = await detectSpeakers([chapter(text)], { saveWindow: (i, r) => store.set(i, r) });
        expect([...store.keys()]).toEqual([0, 1]);
        const requests = bodies.length;
        const second = await detectSpeakers([chapter(text)], { loadWindow: i => store.get(i) ?? null });
        expect(bodies.length).toBe(requests);
        expect(unloads).toHaveLength(1);
        expect(second).toEqual(first);
    });

    it('resumes with only the missing windows and carries saved names forward', async () => {
        const text = `${Array.from({ length: 25 }, (_, i) => `“Line ${i}.”`).join('\n')}\n“Last.”`;
        const saved = reply([{ name: 'Anna Reed', description: 'warm', gender: 'female' }], [[1, 'Anna Reed']]).body;
        script = [reply([], [[1, 'Anna Reed']])];
        const result = await detectSpeakers([chapter(text)], { loadWindow: i => (i === 0 ? saved : null) });
        expect(bodies).toHaveLength(1);
        expect(prompt(bodies[0])).toContain('Anna Reed');
        expect(result.characters[0]).toMatchObject({ name: 'Anna Reed', lines: 2 });
    });

    it('ignores a saved window of the wrong shape', async () => {
        script = [reply([{ name: 'Anna' }], [[1, 'Anna']])];
        const result = await detectSpeakers([chapter('“One.”')], { loadWindow: () => 'garbage' });
        expect(bodies).toHaveLength(1);
        expect(result.segments[0].speaker).toBe('Anna');
    });

    it('reports progress per window including saved ones', async () => {
        const text = `${Array.from({ length: 25 }, (_, i) => `“Line ${i}.”`).join('\n')}\n“Last.”`;
        const calls: [number, number][] = [];
        const saved = reply([], []).body;
        await detectSpeakers([chapter(text)], {
            loadWindow: i => (i === 0 ? saved : null),
            onProgress: (done, total) => calls.push([done, total]),
        });
        expect(calls).toEqual([[1, 2], [2, 2]]);
    });

    it('unloads the model after the last window', async () => {
        await detectSpeakers([chapter('“One.”'), chapter('“Two.”')]);
        expect(bodies).toHaveLength(2);
        expect(unloads).toEqual([expect.objectContaining({ model: 'test-model', keep_alive: 0 })]);
    });

    it('stops when aborted between windows', async () => {
        const controller = new AbortController();
        responder = () => {
            controller.abort(new Error('stopped'));
            return reply([], []);
        };
        await expect(
            detectSpeakers([chapter('“One.”'), chapter('“Two.”'), chapter('“Three.”')], { signal: controller.signal }),
        ).rejects.toThrow('stopped');
        expect(bodies).toHaveLength(1);
    });

    it('does not start when already aborted', async () => {
        const controller = new AbortController();
        controller.abort(new Error('stopped'));
        await expect(detectSpeakers([chapter('“One.”')], { signal: controller.signal })).rejects.toThrow('stopped');
        expect(bodies).toHaveLength(0);
    });

    it('explains when Ollama is not reachable', async () => {
        const url = process.env.OLLAMA_BASE_URL!;
        await new Promise<void>(resolve => server.close(() => resolve()));
        await expect(detectSpeakers([chapter('“One.”')])).rejects.toThrow(`Could not reach Ollama at ${url}. Is it running?`);
    });

    it('explains when the model is not installed', async () => {
        script = [{ status: 404, body: { error: "model 'test-model' not found" } }];
        await expect(detectSpeakers([chapter('“One.”')])).rejects.toThrow(
            'test-model is not installed. Run: ollama pull test-model',
        );
        expect(bodies).toHaveLength(1);
    });

    it('keeps every word of a long mixed book in order', async () => {
        const paragraphs = [
            'It was late. “Who goes there?” called the guard, “and why?”',
            'Nobody answered, and the wind didn’t help.',
            '“I am a friend,” said a voice. “Open the gate',
            'He said “a while” and then “sighed.” The end.',
        ];
        const book = Array.from({ length: 3 }, (_, c) =>
            chapter(Array.from({ length: 12 }, () => paragraphs.join('\n')).join('\n') + `\nChapter ${c}.`),
        );
        responder = body => {
            const ids = numbers(body);
            return reply([{ name: 'Guard' }], ids.map(id => [id, id % 3 === 0 ? 'Guard' : id % 3 === 1 ? 'NONE' : 'Guard']));
        };
        const result = await detectSpeakers(book);
        for (let c = 0; c < 3; c++) {
            const got = segmentWords(result.segments.filter(s => s.chapter === c));
            expect(got).toEqual(allWords(book[c].text));
        }
        const total = result.characters.reduce((sum, ch) => sum + ch.lines, 0);
        expect(total).toBeGreaterThan(0);
    });
});
