export interface Passage { kind: 'narration' | 'speech'; text: string }

type Mode = 'double' | 'single';

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);
const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);

class PassageBuilder {
    readonly passages: Passage[] = [];
    private buffer = '';
    private speaking = false;

    get inSpeech() {
        return this.speaking;
    }

    add(char: string) {
        this.buffer += char;
    }

    open(char: string) {
        this.flush();
        this.speaking = true;
        this.buffer = char;
    }

    close(char: string) {
        this.buffer += char;
        this.flush();
        this.speaking = false;
    }

    flush() {
        const text = this.buffer.trim();
        if (text) this.passages.push({ kind: this.speaking ? 'speech' : 'narration', text });
        this.buffer = '';
    }
}

const scanDouble = (paragraph: string): Passage[] => {
    const builder = new PassageBuilder();
    let straightOpen = false;
    let curlyDepth = 0;
    for (const char of paragraph) {
        if (char === '"') {
            if (straightOpen) {
                straightOpen = false;
                builder.close(char);
            } else if (curlyDepth === 0) {
                straightOpen = true;
                builder.open(char);
            } else {
                builder.add(char);
            }
        } else if (char === '“') {
            if (straightOpen) {
                builder.add(char);
            } else if (curlyDepth === 0) {
                curlyDepth = 1;
                builder.open(char);
            } else {
                curlyDepth++;
                builder.add(char);
            }
        } else if (char === '”') {
            if (curlyDepth > 1) {
                curlyDepth--;
                builder.add(char);
            } else if (curlyDepth === 1) {
                curlyDepth = 0;
                builder.close(char);
            } else if (straightOpen) {
                straightOpen = false;
                builder.close(char);
            } else {
                builder.add(char);
            }
        } else {
            builder.add(char);
        }
    }
    builder.flush();
    return builder.passages;
};

const isClosingSingle = (chars: string[], index: number) => chars[index] === '’' && !isWordChar(chars[index + 1]);

const isPluralPossessive = (chars: string[], index: number) => {
    if (chars[index - 1]?.toLowerCase() !== 's' || !isSpace(chars[index + 1])) return false;
    const following = chars[index + 2];
    if (following === undefined || following !== following.toLowerCase() || !isWordChar(following)) return false;
    return chars.slice(index + 1).some((_, offset) => isClosingSingle(chars, index + 1 + offset));
};

const scanSingle = (paragraph: string): Passage[] => {
    const builder = new PassageBuilder();
    const chars = Array.from(paragraph);
    let depth = 0;
    chars.forEach((char, index) => {
        const previous = chars[index - 1];
        const next = chars[index + 1];
        if (char === '‘' && !isWordChar(previous) && next !== undefined && !isSpace(next)) {
            if (depth === 0) {
                builder.open(char);
            } else {
                builder.add(char);
            }
            depth++;
        } else if (isClosingSingle(chars, index) && depth > 0 && !isPluralPossessive(chars, index)) {
            depth--;
            if (depth === 0) {
                builder.close(char);
            } else {
                builder.add(char);
            }
        } else {
            builder.add(char);
        }
    });
    builder.flush();
    return builder.passages;
};

const countSpeech = (paragraphs: Passage[][]) =>
    paragraphs.reduce((total, passages) => total + passages.filter(p => p.kind === 'speech').length, 0);

export function splitDialogue(chapterText: string): Passage[][] {
    const lines = chapterText.split('\n').filter(line => line.trim());
    const scan = (mode: Mode) => lines.map(line => (mode === 'double' ? scanDouble(line) : scanSingle(line)));
    const double = scan('double');
    const doubleCount = countSpeech(double);
    if (doubleCount >= 3) return double;
    const single = scan('single');
    return countSpeech(single) > doubleCount ? single : double;
}
