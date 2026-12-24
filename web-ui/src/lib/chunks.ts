// Max characters per TTS request. Qwen3-TTS is autoregressive, so shorter
// chunks keep each request well under the server's audio-token ceiling and
// limit quality drift over long passages (~1200 chars ≈ 75s of speech).
export const MAX_CHUNK_CHARS = 1200;

const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

function pack(parts: string[], maxChars: number): string[] {
    const chunks: string[] = [];
    let current = '';
    for (const part of parts) {
        if (current && current.length + 1 + part.length > maxChars) {
            chunks.push(current);
            current = part;
        } else {
            current = current ? `${current} ${part}` : part;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

function splitWords(sentence: string, maxChars: number): string[] {
    const pieces: string[] = [];
    for (const word of sentence.split(/\s+/).filter(Boolean)) {
        for (let i = 0; i < word.length; i += maxChars) {
            pieces.push(word.slice(i, i + maxChars));
        }
    }
    return pack(pieces, maxChars);
}

function splitParagraph(paragraph: string, maxChars: number): string[] {
    if (paragraph.length <= maxChars) return [paragraph];
    const sentences = Array.from(sentenceSegmenter.segment(paragraph), s => s.segment.trim()).filter(Boolean);
    return sentences.flatMap(sentence =>
        sentence.length <= maxChars ? [sentence] : splitWords(sentence, maxChars)
    );
}

export function chunkText(text: string, maxChars: number = MAX_CHUNK_CHARS): string[] {
    const paragraphs = text.split(/\n+/).map(p => p.trim()).filter(Boolean);
    return pack(paragraphs.flatMap(p => splitParagraph(p, maxChars)), maxChars);
}
