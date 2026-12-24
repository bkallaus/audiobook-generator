import { describe, it, expect } from 'vitest';
import { chunkText, MAX_CHUNK_CHARS } from './chunks';

const words = (chunks: string[]) => chunks.join(' ').split(/\s+/).filter(Boolean);

describe('chunkText', () => {
    it('packs short paragraphs into one chunk', () => {
        expect(chunkText('One.\nTwo.\n\nThree.')).toEqual(['One. Two. Three.']);
    });

    it('starts a new chunk when the limit is reached', () => {
        const a = 'a'.repeat(700);
        const b = 'b'.repeat(700);
        expect(chunkText(`${a}\n${b}`)).toEqual([a, b]);
    });

    it('splits a 5000-character paragraph at sentence ends', () => {
        const sentence = 'This is a sentence of moderate length that ends here.';
        const paragraph = Array.from({ length: 95 }, () => sentence).join(' ');
        expect(paragraph.length).toBeGreaterThan(5000);
        const chunks = chunkText(paragraph);
        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
            expect(chunk.endsWith('here.')).toBe(true);
        }
        expect(chunks.join(' ')).toBe(paragraph);
    });

    it('splits a 3000-character sentence at spaces', () => {
        const sentence = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ');
        const chunks = chunkText(sentence);
        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
        }
        expect(words(chunks)).toEqual(sentence.split(' '));
    });

    it('cuts a 3000-character word at the limit', () => {
        const word = 'x'.repeat(3000);
        const chunks = chunkText(word);
        expect(chunks.map(c => c.length)).toEqual([1200, 1200, 600]);
        expect(chunks.join('')).toBe(word);
    });

    it('keeps every word in order and never emits newlines or oversize chunks', () => {
        const text = Array.from({ length: 40 }, (_, p) =>
            Array.from({ length: 30 }, (_, s) => `P${p}S${s} has several words in it.`).join(' ')
        ).join('\n');
        const chunks = chunkText(text);
        expect(words(chunks)).toEqual(text.split(/\s+/));
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
            expect(chunk).not.toContain('\n');
        }
    });

    it('honours a custom limit', () => {
        const chunks = chunkText('aaa bbb ccc ddd', 7);
        expect(chunks).toEqual(['aaa bbb', 'ccc ddd']);
    });

    it('returns an empty array for blank text', () => {
        expect(chunkText('')).toEqual([]);
        expect(chunkText(' \n\n  \n')).toEqual([]);
    });
});
