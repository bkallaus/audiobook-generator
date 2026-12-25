import { describe, expect, it } from 'vitest';
import { castChunks, MIN_LINES_FOR_VOICE, suggestCast } from './cast';
import { PHONON_VOICES } from './phonon';
import type { Character, Segment } from './speakers';

const NARRATOR_VOICE = 'aiden';
const character = (name: string, lines: number, gender: Character['gender'] = 'unknown'): Character => ({
    name, description: `${name} voice`, gender, lines,
});
const genderOf = (id: string) => PHONON_VOICES.find(voice => voice.id === id)?.gender;
const words = (text: string) => text.split(/\s+/).filter(Boolean);

describe('suggestCast', () => {
    it('sorts by line count and keeps the details', () => {
        const cast = suggestCast([character('Few', 5), character('Many', 40), character('Some', 12)], NARRATOR_VOICE);
        expect(cast.map(member => member.name)).toEqual(['Many', 'Some', 'Few']);
        expect(cast[0]).toMatchObject({ description: 'Many voice', gender: 'unknown', lines: 40 });
    });

    it('gives characters under the minimum the narrator voice', () => {
        const cast = suggestCast([character('Big', MIN_LINES_FOR_VOICE), character('Tiny', MIN_LINES_FOR_VOICE - 1)], 'phonon:Zoey');
        expect(cast.find(member => member.name === 'Tiny')!.voice).toBe('phonon:Zoey');
        expect(cast.find(member => member.name === 'Big')!.voice).not.toBe('phonon:Zoey');
    });

    it('matches voices to gender and never suggests the narrator or a Character voice', () => {
        const cast = suggestCast(
            [character('Ann', 30, 'female'), character('Bob', 29, 'male'), character('Cat', 28, 'female'), character('Dan', 27, 'male'), character('Sam', 26)],
            'phonon:Zoey'
        );
        for (const member of cast) {
            expect(member.voice).not.toBe('phonon:Zoey');
            expect(genderOf(member.voice)).not.toBe('Character');
            expect(genderOf(member.voice)).toBeDefined();
        }
        expect(genderOf(cast.find(member => member.name === 'Ann')!.voice)).toBe('Female');
        expect(genderOf(cast.find(member => member.name === 'Bob')!.voice)).toBe('Male');
        expect(genderOf(cast.find(member => member.name === 'Cat')!.voice)).toBe('Female');
        expect(genderOf(cast.find(member => member.name === 'Dan')!.voice)).toBe('Male');
        expect(new Set(cast.map(member => member.voice)).size).toBe(cast.length);
    });

    it('only repeats a voice once every voice of that gender is used', () => {
        const women = PHONON_VOICES.filter(voice => voice.gender === 'Female').length;
        const cast = suggestCast(
            Array.from({ length: women + 2 }, (_, index) => character(`W${index}`, 100 - index, 'female')),
            NARRATOR_VOICE
        );
        const voices = cast.map(member => member.voice);
        expect(new Set(voices.slice(0, women)).size).toBe(women);
        expect(voices.every(voice => genderOf(voice) === 'Female')).toBe(true);
        expect(voices.slice(women).every(voice => voices.slice(0, women).includes(voice))).toBe(true);
    });

    it('lets an unknown gender take either and spreads them', () => {
        const cast = suggestCast([character('A', 9), character('B', 8), character('C', 7), character('D', 6)], NARRATOR_VOICE);
        expect(new Set(cast.map(member => member.voice)).size).toBe(4);
        expect(new Set(cast.map(member => genderOf(member.voice)))).toEqual(new Set(['Female', 'Male']));
    });

    it('returns an empty cast for no characters', () => {
        expect(suggestCast([], NARRATOR_VOICE)).toEqual([]);
    });
});

describe('castChunks', () => {
    const titles = ['One', 'Two'];
    const voices = { Ann: 'phonon:Zoey', Bob: 'phonon:Easton', Tiny: NARRATOR_VOICE };

    it('keeps every word once and in order', () => {
        const segments: Segment[] = [
            { chapter: 0, speaker: 'Narrator', text: 'The door opened.' },
            { chapter: 0, speaker: 'Ann', text: '“Hello there.”' },
            { chapter: 0, speaker: 'Narrator', text: 'said Ann.' },
            { chapter: 0, speaker: 'Bob', text: '“Hi.”' },
            { chapter: 1, speaker: 'Narrator', text: 'Later.\nMuch later.' },
            { chapter: 1, speaker: 'Bob', text: '“Bye.”' },
        ];
        const chunks = castChunks(segments, voices, NARRATOR_VOICE, titles);
        expect(chunks.flatMap(chunk => words(chunk.text))).toEqual(segments.flatMap(segment => words(segment.text)));
        expect(chunks.map(chunk => [chunk.chapter, chunk.title, chunk.voice])).toEqual([
            [0, 'One', NARRATOR_VOICE],
            [0, 'One', 'phonon:Zoey'],
            [0, 'One', NARRATOR_VOICE],
            [0, 'One', 'phonon:Easton'],
            [1, 'Two', NARRATOR_VOICE],
            [1, 'Two', 'phonon:Easton'],
        ]);
    });

    it('joins neighbours with the same voice, such as a minor character and the narrator', () => {
        const segments: Segment[] = [
            { chapter: 0, speaker: 'Narrator', text: 'He asked,' },
            { chapter: 0, speaker: 'Tiny', text: '“Why?”' },
            { chapter: 0, speaker: 'Narrator', text: 'Nobody knew.' },
        ];
        const chunks = castChunks(segments, voices, NARRATOR_VOICE, titles);
        expect(chunks).toHaveLength(1);
        expect(words(chunks[0].text)).toEqual(['He', 'asked,', '“Why?”', 'Nobody', 'knew.']);
    });

    it('never joins across chapters', () => {
        const segments: Segment[] = [
            { chapter: 0, speaker: 'Narrator', text: 'End.' },
            { chapter: 1, speaker: 'Narrator', text: 'Start.' },
        ];
        const chunks = castChunks(segments, voices, NARRATOR_VOICE, titles);
        expect(chunks.map(chunk => [chunk.chapter, chunk.text])).toEqual([[0, 'End.'], [1, 'Start.']]);
    });

    it('reads a speaker without a chosen voice in the narrator voice', () => {
        const chunks = castChunks([{ chapter: 0, speaker: 'Ghost', text: '“Boo.”' }], {}, 'phonon:Hugh', titles);
        expect(chunks[0].voice).toBe('phonon:Hugh');
    });

    it('splits long text into chunks that stay under the limit and lose nothing', () => {
        const long = Array.from({ length: 400 }, (_, index) => `word${index}.`).join(' ');
        const chunks = castChunks([{ chapter: 0, speaker: 'Ann', text: long }], voices, NARRATOR_VOICE, titles);
        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.every(chunk => chunk.text.length <= 1200 && chunk.voice === 'phonon:Zoey')).toBe(true);
        expect(chunks.flatMap(chunk => words(chunk.text))).toEqual(words(long));
    });

    it('skips segments with no text', () => {
        const chunks = castChunks([{ chapter: 0, speaker: 'Narrator', text: '  ' }, { chapter: 0, speaker: 'Ann', text: 'Hi.' }], voices, NARRATOR_VOICE, titles);
        expect(chunks.map(chunk => chunk.text)).toEqual(['Hi.']);
    });
});
