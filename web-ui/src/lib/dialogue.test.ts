import { describe, it, expect } from 'vitest';
import { splitDialogue, Passage } from './dialogue';

const n = (text: string): Passage => ({ kind: 'narration', text });
const s = (text: string): Passage => ({ kind: 'speech', text });

const words = (paragraphs: Passage[][]) =>
    paragraphs.flatMap(p => p.map(x => x.text).join(' ').split(/\s+/).filter(Boolean));

describe('splitDialogue', () => {
    it('splits straight double quotes', () => {
        expect(splitDialogue('He said "Hello there" and left.')).toEqual([
            [n('He said'), s('"Hello there"'), n('and left.')],
        ]);
    });

    it('splits curly double quotes', () => {
        expect(splitDialogue('He said “Hello there,” and left.')).toEqual([
            [n('He said'), s('“Hello there,”'), n('and left.')],
        ]);
    });

    it('returns one array per paragraph', () => {
        expect(splitDialogue('One.\n“Two.”\nThree.')).toEqual([[n('One.')], [s('“Two.”')], [n('Three.')]]);
    });

    it('ignores blank paragraphs', () => {
        expect(splitDialogue('One.\n\n  \nTwo.')).toEqual([[n('One.')], [n('Two.')]]);
    });

    it('returns nothing for empty text', () => {
        expect(splitDialogue('')).toEqual([]);
    });

    it('keeps quote marks around speech at the start and end of a paragraph', () => {
        expect(splitDialogue('“Go,” “now.”')).toEqual([[s('“Go,”'), s('“now.”')]]);
    });

    it('treats an opening quote with no close as speech to the end of the paragraph', () => {
        expect(splitDialogue('He said “Come here and listen\nNext paragraph.')).toEqual([
            [n('He said'), s('“Come here and listen')],
            [n('Next paragraph.')],
        ]);
    });

    it('treats an unbalanced straight quote as speech to the end of the paragraph', () => {
        expect(splitDialogue('She said "Wait for me')).toEqual([[n('She said'), s('"Wait for me')]]);
    });

    it('ignores a stray closing curly quote', () => {
        expect(splitDialogue('It ended” there.')).toEqual([[n('It ended” there.')]]);
    });

    it('keeps nested double quotes inside the outer speech', () => {
        expect(splitDialogue('“He said “run” and I ran,” she said.')).toEqual([
            [s('“He said “run” and I ran,”'), n('she said.')],
        ]);
    });

    it('keeps nested single quotes inside double-quoted speech', () => {
        expect(splitDialogue('“He called it ‘fine’ at the time,” she said.')).toEqual([
            [s('“He called it ‘fine’ at the time,”'), n('she said.')],
        ]);
    });

    it('treats each paragraph of multi-paragraph speech on its own', () => {
        expect(splitDialogue('“First part\n“Second part,” he finished.')).toEqual([
            [s('“First part')],
            [s('“Second part,”'), n('he finished.')],
        ]);
    });

    it('never treats straight single quotes as dialogue', () => {
        expect(splitDialogue("He said 'hello' to her.")).toEqual([[n("He said 'hello' to her.")]]);
    });

    it('does not treat apostrophes as quotes', () => {
        const text = 'I don’t know. ’Tis late and the boys’ room is cold.';
        expect(splitDialogue(text)).toEqual([[n(text)]]);
    });

    it('uses curly single quotes when there are fewer than 3 double-quoted passages', () => {
        const text = 'He said ‘I don’t know,’ and she said ‘It’s the boys’ room.’ Then silence.';
        expect(splitDialogue(text)).toEqual([
            [
                n('He said'),
                s('‘I don’t know,’'),
                n('and she said'),
                s('‘It’s the boys’ room.’'),
                n('Then silence.'),
            ],
        ]);
    });

    it('prefers double quotes when there are at least 3 double-quoted passages', () => {
        const text = '“One.”\n“Two.”\n“Three.”\nHe said ‘hello’ to her.';
        expect(splitDialogue(text)).toEqual([
            [s('“One.”')],
            [s('“Two.”')],
            [s('“Three.”')],
            [n('He said ‘hello’ to her.')],
        ]);
    });

    it('keeps double quotes as narration when single quotes carry the dialogue', () => {
        const text = '‘One.’\n‘Two.’\nHe saw a “sign” there.';
        expect(splitDialogue(text)).toEqual([[s('‘One.’')], [s('‘Two.’')], [n('He saw a “sign” there.')]]);
    });

    it('returns plain narration when there is no dialogue', () => {
        expect(splitDialogue('Just some text.\nAnd more.')).toEqual([[n('Just some text.')], [n('And more.')]]);
    });

    it('keeps every word of a long mixed text in order', () => {
        const paragraphs = [
            'It was a dark night. “Who goes there?” called the guard, “and why so late?”',
            'Nobody answered. The wind didn’t help; ’tis always so on the moor.',
            '“I am a friend,” said a voice. “Open the gate',
            'He thought about it for “a while” and then “sighed.”',
            'The end of the story, with the boys’ room still cold.',
        ];
        const text = Array.from({ length: 40 }, () => paragraphs.join('\n')).join('\n');
        const expected = text.split(/\s+/).filter(Boolean);
        expect(words(splitDialogue(text))).toEqual(expected);
    });
});
