import axios, { isAxiosError } from 'axios';
import { Passage, splitDialogue } from './dialogue';

export const NARRATOR = 'Narrator';

export interface Character { name: string; description: string; gender: 'female' | 'male' | 'unknown'; lines: number }
export interface Segment { chapter: number; speaker: string; text: string }
export interface DetectOptions {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    loadWindow?: (index: number) => unknown | null;
    saveWindow?: (index: number, result: unknown) => void;
}

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_CAST_MODEL = 'gemma4:12b';

const MAX_SPEECH_PER_WINDOW = 25;
const MAX_CHARS_PER_WINDOW = 6000;
const CONTEXT_CHARS = 1500;
const NUM_CTX = 16384;
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
const UNLOAD_TIMEOUT_MS = 15 * 1000;
const RETRY_DELAYS_MS = [1000, 4000];
const TITLES = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'sir', 'lady', 'inspector', 'constable']);

const REPLY_SCHEMA = {
    type: 'object',
    properties: {
        characters: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    name: { type: 'string' },
                    description: { type: 'string' },
                    gender: { type: 'string', enum: ['female', 'male', 'unknown'] },
                },
                required: ['name', 'description', 'gender'],
            },
        },
        lines: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    id: { type: 'integer' },
                    speaker: { type: 'string' },
                },
                required: ['id', 'speaker'],
            },
        },
    },
    required: ['characters', 'lines'],
};

const SYSTEM_PROMPT = [
    'You decide who speaks each numbered quotation in an excerpt from a novel. Reply with JSON only.',
    '',
    'Rules:',
    '- Quotations are numbered like [1]"...". Return one entry in "lines" for every number, with its id and the speaker.',
    '- Use one full name per character, spelled the same way every time. If the character is in the known list, reuse that exact name.',
    '- List a character in "characters" only the first time they speak, with a short description of their voice (age, tone, manner) and their gender (female, male or unknown). Do not list known characters again.',
    '- Give unnamed speakers a short label such as "Old Man" or "Waiter", and list them in "characters" too.',
    '- Use NONE as the speaker for quoted text that is not speech, such as titles, scare quotes or quoted writing.',
    '- When quotations go back and forth without any tags, the speakers usually alternate between the people in the conversation.',
    '- For lines without a tag, use what is said: people do not address themselves, names and words like Father or Doctor point to the listener, and an answer comes from the person who was asked.',
    '- The previous text is only context. Label only the numbered quotations in the excerpt.',
].join('\n');

const TITLE_GENDERS: Record<string, Character['gender']> = {
    mr: 'male', sir: 'male', mrs: 'female', miss: 'female', ms: 'female', lady: 'female',
};

interface Row { passages: Passage[]; continues: boolean }
interface Window { chapter: number; rows: Row[]; speech: number }
interface Reply { characters: { name: string; description: string; gender: Character['gender'] }[]; lines: { id: number; speaker: string }[] }
interface Known extends Character { full: string; stripped: string[]; title: string }
type Match = { kind: 'found'; character: Known } | { kind: 'ambiguous' } | { kind: 'none' };

const countSpeech = (passages: Passage[]) => passages.filter(p => p.kind === 'speech').length;
const countChars = (passages: Passage[]) => passages.reduce((total, p) => total + p.text.length, 0);
const fits = (speech: number, chars: number) => speech <= MAX_SPEECH_PER_WINDOW && chars <= MAX_CHARS_PER_WINDOW;

const splitRow = (passages: Passage[]): Row[] => {
    if (fits(countSpeech(passages), countChars(passages))) return [{ passages, continues: false }];
    const rows: Row[] = [];
    let current: Passage[] = [];
    for (const passage of passages) {
        const next = [...current, passage];
        if (current.length > 0 && !fits(countSpeech(next), countChars(next))) {
            rows.push({ passages: current, continues: rows.length > 0 });
            current = [passage];
        } else {
            current = next;
        }
    }
    rows.push({ passages: current, continues: rows.length > 0 });
    return rows;
};

const buildWindows = (chapters: { title: string; text: string }[]): Window[] => {
    const windows: Window[] = [];
    chapters.forEach((chapter, index) => {
        let current: Window | null = null;
        let chars = 0;
        const rows = splitDialogue(chapter.text).flatMap(splitRow);
        for (const row of rows) {
            const speech = countSpeech(row.passages);
            const size = countChars(row.passages);
            if (current && !fits(current.speech + speech, chars + size)) {
                windows.push(current);
                current = null;
            }
            if (!current) {
                current = { chapter: index, rows: [], speech: 0 };
                chars = 0;
            }
            current.rows.push(row);
            current.speech += speech;
            chars += size;
        }
        if (current) windows.push(current);
    });
    return windows;
};

const normalizeName = (name: string) =>
    name
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);

const stripTitle = (tokens: string[]) => (tokens.length > 1 && TITLES.has(tokens[0]) ? tokens.slice(1) : tokens);

const leadingTitle = (tokens: string[]) => (tokens.length > 1 && TITLES.has(tokens[0]) ? tokens[0] : '');

const toKnown = (character: Character): Known => {
    const tokens = normalizeName(character.name);
    return { ...character, full: tokens.join(' '), stripped: stripTitle(tokens), title: leadingTitle(tokens) };
};

const genderOf = (title: string, gender: Character['gender']) => TITLE_GENDERS[title] ?? gender;

const resolve = (known: Known[], name: string, gender: Character['gender'] = 'unknown'): Match => {
    const tokens = normalizeName(name);
    if (tokens.length === 0) return { kind: 'none' };
    const full = tokens.join(' ');
    const stripped = stripTitle(tokens);
    const title = leadingTitle(tokens);
    const wanted = genderOf(title, gender);
    const compatible = (k: Known) => {
        const actual = genderOf(k.title, k.gender);
        const sameGender = wanted === 'unknown' || actual === 'unknown' || wanted === actual;
        return sameGender && (!title || !k.title || title === k.title);
    };
    const surnameOnly = (k: Known) => k.title !== '' && k.stripped.length === 1 && k.title !== title;
    const tiers: ((k: Known) => boolean)[] = [
        k => k.full === full,
        k => compatible(k) && k.stripped.join(' ') === stripped.join(' '),
        k => compatible(k) && (stripped.every(t => k.stripped.includes(t)) || (!surnameOnly(k) && k.stripped.every(t => stripped.includes(t)))),
    ];
    for (const tier of tiers) {
        const hits = known.filter(tier);
        if (hits.length === 1) return { kind: 'found', character: hits[0] };
        if (hits.length > 1) return { kind: 'ambiguous' };
    }
    return { kind: 'none' };
};

const isNarratorName = (name: string) => {
    const trimmed = name.trim().toLowerCase();
    return trimmed === '' || trimmed === 'none' || trimmed === NARRATOR.toLowerCase();
};

const toGender = (value: unknown): Character['gender'] => {
    const gender = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return gender === 'female' || gender === 'male' ? gender : 'unknown';
};

const parseReply = (value: unknown): Reply | null => {
    if (typeof value !== 'object' || value === null) return null;
    const { characters, lines } = value as { characters?: unknown; lines?: unknown };
    if (!Array.isArray(characters) || !Array.isArray(lines)) return null;
    const reply: Reply = { characters: [], lines: [] };
    for (const item of characters) {
        if (typeof item !== 'object' || item === null || typeof item.name !== 'string') continue;
        reply.characters.push({
            name: item.name.trim(),
            description: typeof item.description === 'string' ? item.description.trim() : '',
            gender: toGender(item.gender),
        });
    }
    for (const item of lines) {
        if (typeof item !== 'object' || item === null) continue;
        const id = typeof item.id === 'string' && item.id.trim() !== '' ? Number(item.id) : item.id;
        if (!Number.isInteger(id)) continue;
        reply.lines.push({ id, speaker: typeof item.speaker === 'string' ? item.speaker : '' });
    }
    return reply;
};

const isRetryable = (error: unknown) => {
    if (!isAxiosError(error)) return false;
    if (error.code === 'ERR_CANCELED' || error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') return false;
    const status = error.response?.status;
    if (status === undefined) return true;
    return status === 429 || status >= 500;
};

const describeFailure = (error: unknown, baseUrl: string, model: string) => {
    if (isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
            return new Error(`Could not reach Ollama at ${baseUrl}. Is it running?`);
        }
        if (error.response?.status === 404) {
            return new Error(`${model} is not installed. Run: ollama pull ${model}`);
        }
        return new Error(`Ollama error: ${error.response?.status ?? error.message}`);
    }
    return error instanceof Error ? error : new Error(`Ollama error: ${String(error)}`);
};

const wait = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });

class OllamaChat {
    used = false;

    constructor(
        private baseUrl: string,
        private model: string,
        private signal?: AbortSignal,
    ) {}

    async ask(system: string, user: string): Promise<string> {
        for (let attempt = 0; ; attempt++) {
            try {
                const response = await axios.post(
                    `${this.baseUrl}/api/chat`,
                    {
                        model: this.model,
                        messages: [
                            { role: 'system', content: system },
                            { role: 'user', content: user },
                        ],
                        stream: false,
                        think: false,
                        format: REPLY_SCHEMA,
                        options: { temperature: 0, num_ctx: NUM_CTX },
                    },
                    { signal: this.signal, timeout: REQUEST_TIMEOUT_MS },
                );
                this.used = true;
                const content = response.data?.message?.content;
                return typeof content === 'string' ? content : '';
            } catch (error) {
                if (this.signal?.aborted) throw this.signal.reason;
                if (!isRetryable(error) || attempt >= RETRY_DELAYS_MS.length) {
                    console.error('Error asking Ollama who is speaking:', error);
                    throw describeFailure(error, this.baseUrl, this.model);
                }
                await wait(RETRY_DELAYS_MS[attempt], this.signal);
            }
        }
    }

    async unload() {
        if (!this.used) return;
        try {
            await axios.post(
                `${this.baseUrl}/api/chat`,
                { model: this.model, messages: [], keep_alive: 0 },
                { timeout: UNLOAD_TIMEOUT_MS },
            );
        } catch {
            return;
        }
    }
}

const renderKnown = (known: Known[]) =>
    known.length === 0
        ? 'none yet'
        : known.map(k => `- ${k.name} (${k.gender})${k.description ? `: ${k.description}` : ''}`).join('\n');

const renderWindow = (window: Window) => {
    let number = 0;
    return window.rows
        .map(row => row.passages.map(p => (p.kind === 'speech' ? `[${++number}]${p.text}` : p.text)).join(' '))
        .join('\n');
};

const buildPrompt = (known: Known[], context: string, window: Window) =>
    [
        `Known characters:\n${renderKnown(known)}`,
        `Previous text (context only, speakers already decided):\n${context || 'none'}`,
        `Excerpt:\n${renderWindow(window)}`,
    ].join('\n\n');

const appendSegment = (segments: Segment[], chapter: number, speaker: string, text: string, separator: string) => {
    const last = segments[segments.length - 1];
    if (last && last.chapter === chapter && last.speaker === speaker && (separator === ' ' || speaker === NARRATOR)) {
        last.text += separator + text;
        return;
    }
    segments.push({ chapter, speaker, text });
};

export async function detectSpeakers(
    chapters: { title: string; text: string }[],
    options: DetectOptions = {},
): Promise<{ characters: Character[]; segments: Segment[] }> {
    const { signal, onProgress, loadWindow, saveWindow } = options;
    const baseUrl = (process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
    const model = process.env.CAST_MODEL || DEFAULT_CAST_MODEL;
    const chat = new OllamaChat(baseUrl, model, signal);
    const windows = buildWindows(chapters);
    const total = windows.filter(w => w.speech > 0).length;
    const known: Known[] = [];
    const segments: Segment[] = [];
    let context = '';
    let sent = 0;

    const applyReply = (window: Window, reply: Reply | null): (string | null)[] => {
        const assigned: (string | null)[] = Array.from({ length: window.speech }, () => null);
        if (!reply) return assigned;
        const earlier = [...known];
        for (const candidate of reply.characters) {
            if (isNarratorName(candidate.name)) continue;
            const listed = known.some(k => k.full === normalizeName(candidate.name).join(' '));
            if (!listed && resolve(earlier, candidate.name, candidate.gender).kind === 'none') {
                known.push(toKnown({ name: candidate.name, description: candidate.description, gender: candidate.gender, lines: 0 }));
            }
        }
        for (const line of reply.lines) {
            if (line.id < 1 || line.id > window.speech || assigned[line.id - 1] !== null) continue;
            const match = isNarratorName(line.speaker) ? null : resolve(known, line.speaker);
            assigned[line.id - 1] = match?.kind === 'found' ? match.character.name : NARRATOR;
        }
        return assigned;
    };

    const emit = (window: Window, assigned: (string | null)[]) => {
        let speechIndex = 0;
        const contextLines: string[] = [];
        for (const row of window.rows) {
            const rowSegments: { speaker: string; text: string }[] = [];
            for (const passage of row.passages) {
                let speaker = NARRATOR;
                if (passage.kind === 'speech') {
                    speaker = assigned[speechIndex++] ?? NARRATOR;
                    const character = known.find(k => k.name === speaker);
                    if (character) character.lines++;
                }
                const last = rowSegments[rowSegments.length - 1];
                if (last && last.speaker === speaker) {
                    last.text += ` ${passage.text}`;
                } else {
                    rowSegments.push({ speaker, text: passage.text });
                }
            }
            rowSegments.forEach((segment, index) => {
                const separator = index === 0 && !row.continues ? '\n' : ' ';
                appendSegment(segments, window.chapter, segment.speaker, segment.text, separator);
                contextLines.push(`${segment.speaker}: ${segment.text}`);
            });
        }
        context = `${context}\n${contextLines.join('\n')}`.trim().slice(-CONTEXT_CHARS).trim();
    };

    try {
        for (const window of windows) {
            signal?.throwIfAborted();
            if (window.speech === 0) {
                emit(window, []);
                continue;
            }
            const index = sent++;
            let reply = parseReply(loadWindow?.(index));
            if (!reply) {
                const prompt = buildPrompt(known, context, window);
                for (let attempt = 0; attempt < 2 && !reply; attempt++) {
                    const content = await chat.ask(SYSTEM_PROMPT, prompt);
                    try {
                        reply = parseReply(JSON.parse(content));
                    } catch {
                        reply = null;
                    }
                }
                if (reply) saveWindow?.(index, reply);
            }
            emit(window, applyReply(window, reply));
            onProgress?.(sent, total);
        }
        signal?.throwIfAborted();
    } finally {
        await chat.unload();
    }

    return {
        characters: known
            .filter(k => k.lines > 0)
            .map(({ name, description, gender, lines }) => ({ name, description, gender, lines })),
        segments,
    };
}
