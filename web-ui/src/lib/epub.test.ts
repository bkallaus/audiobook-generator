import { describe, expect, it } from 'vitest';
import { makeEpub } from '@/test/makeEpub';
import { EpubParser } from './epub';
import { chunkText } from './chunks';

describe('EpubParser.parse', () => {
    it('returns chapters in order with their TOC titles', async () => {
        const filePath = makeEpub({
            title: 'Two Parts',
            author: 'A. Writer',
            sections: [
                { file: 'one.xhtml', body: '<p>First chapter text.</p>' },
                { file: 'two.xhtml', body: '<p>Second chapter text.</p>' },
            ],
            toc: [
                { title: 'Alpha', href: 'one.xhtml' },
                { title: 'Beta', href: 'two.xhtml' },
            ],
        });

        const { chapters } = await EpubParser.parse(filePath);

        expect(chapters.map((c) => c.title)).toEqual(['Alpha', 'Beta']);
        expect(chapters.map((c) => c.text)).toEqual(['First chapter text.', 'Second chapter text.']);
    });
});

const parseSingle = async (body: string) => {
    const { chapters: [chapter] } = await EpubParser.parse(
        makeEpub({
            sections: [{ file: 'one.xhtml', body }],
            toc: [{ title: 'One', href: 'one.xhtml' }],
        })
    );
    return chapter.text;
};

describe('EpubParser.parse text extraction', () => {
    it('decodes entities', async () => {
        expect(await parseSingle('<p>It&#8217;s one&nbsp;&amp; two</p>')).toBe('It\u2019s one & two');
    });

    it('joins inline tags without inserting spaces', async () => {
        expect(await parseSingle('<p><em>par</em>a</p>')).toBe('para');
    });

    it('separates paragraphs and line breaks with newlines', async () => {
        expect(await parseSingle('<p>First</p><p>Second<br/>Third</p>')).toBe('First\nSecond\nThird');
    });

    it('leaves no URLs or symbols for links, images, rules and bullets', async () => {
        const text = await parseSingle(
            '<p>See <a href="http://example.com/x">the site</a>.</p><img src="a.png" alt="pic"/><hr/><ul><li>Apple</li><li>Pear</li></ul>'
        );
        expect(text).toBe('See the site.\nApple\nPear');
    });

    it('keeps every word of a long chapter in order', async () => {
        const paragraphs = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} has some words in it.`);
        const text = await parseSingle(paragraphs.map((p) => `<p>${p}</p>`).join(''));
        expect(text.split('\n')).toEqual(paragraphs);
    });

    it('yields chunks of at most 1200 characters for a 20,000-character chapter', async () => {
        const sentence = 'The quick brown fox jumps over the lazy dog.';
        const paragraph = Array.from({ length: 4 }, () => sentence).join(' ');
        const body = Array.from({ length: 115 }, () => `<p>${paragraph}</p>`).join('');
        const text = await parseSingle(body);
        expect(text.length).toBeGreaterThan(20000);
        const chunks = chunkText(text);
        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(1200);
        }
        expect(chunks.join(' ').split(/\s+/)).toEqual(text.split(/\s+/));
    });
});

describe('EpubParser.parse titles', () => {
    it('uses the TOC title for an anchored link', async () => {
        const { chapters: [chapter] } = await EpubParser.parse(
            makeEpub({
                sections: [{ file: 'one.xhtml', body: '<p>Text.</p>' }],
                toc: [{ title: 'Anchored', href: 'one.xhtml#start' }],
            })
        );
        expect(chapter.title).toBe('Anchored');
    });

    it('uses the first of two TOC links to a file', async () => {
        const { chapters: [chapter] } = await EpubParser.parse(
            makeEpub({
                sections: [{ file: 'one.xhtml', body: '<p>Text.</p>' }],
                toc: [
                    { title: 'First', href: 'one.xhtml#a' },
                    { title: 'Second', href: 'one.xhtml#b' },
                ],
            })
        );
        expect(chapter.title).toBe('First');
    });

    it('falls back to the first h1 or h2 on one line', async () => {
        const { chapters } = await EpubParser.parse(
            makeEpub({
                sections: [
                    { file: 'one.xhtml', body: '<h2>Heading\n  Two</h2><p>Text.</p>' },
                    { file: 'two.xhtml', body: '<h1>Big <em>One</em></h1><h2>Sub</h2><p>More.</p>' },
                ],
            })
        );
        expect(chapters.map((c) => c.title)).toEqual(['Heading Two', 'Big One']);
    });

    it('appends an untitled section to the previous chapter', async () => {
        const { chapters } = await EpubParser.parse(
            makeEpub({
                sections: [
                    { file: 'one.xhtml', body: '<p>First.</p>' },
                    { file: 'two.xhtml', body: '<p>Second.</p>' },
                ],
                toc: [{ title: 'One', href: 'one.xhtml' }],
            })
        );
        expect(chapters).toEqual([{ title: 'One', text: 'First.\nSecond.' }]);
    });

    it('starts Front matter when the first section is untitled', async () => {
        const { chapters } = await EpubParser.parse(
            makeEpub({
                sections: [
                    { file: 'zero.xhtml', body: '<p>Preface text.</p>' },
                    { file: 'one.xhtml', body: '<p>First.</p>' },
                ],
                toc: [{ title: 'One', href: 'one.xhtml' }],
            })
        );
        expect(chapters).toEqual([
            { title: 'Front matter', text: 'Preface text.' },
            { title: 'One', text: 'First.' },
        ]);
    });
});

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
    'base64'
);
const oneSection = [{ file: 'one.xhtml', body: '<p>Text.</p>' }];

describe('EpubParser.parse metadata', () => {
    it('returns the trimmed title, author and a PNG cover', async () => {
        const book = await EpubParser.parse(
            makeEpub({
                title: '  The Book ',
                author: ' A. Writer ',
                cover: { data: PNG, mediaType: 'image/png' },
                sections: oneSection,
            })
        );
        expect(book.title).toBe('The Book');
        expect(book.author).toBe('A. Writer');
        expect(book.cover?.extension).toBe('png');
        expect(book.cover?.data.equals(PNG)).toBe(true);
    });

    it('maps image/jpeg to the jpg extension', async () => {
        const book = await EpubParser.parse(
            makeEpub({ cover: { data: PNG, mediaType: 'image/jpeg' }, sections: oneSection })
        );
        expect(book.cover?.extension).toBe('jpg');
    });

    it('leaves out missing or blank title and author', async () => {
        const missing = await EpubParser.parse(makeEpub({ sections: oneSection }));
        expect(missing.title).toBeUndefined();
        expect(missing.author).toBeUndefined();
        expect(missing.cover).toBeUndefined();
        const blank = await EpubParser.parse(makeEpub({ title: '  ', author: '', sections: oneSection }));
        expect(blank.title).toBeUndefined();
        expect(blank.author).toBeUndefined();
    });

    it('ignores an SVG cover', async () => {
        const book = await EpubParser.parse(
            makeEpub({
                cover: { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), mediaType: 'image/svg+xml' },
                sections: oneSection,
            })
        );
        expect(book.cover).toBeUndefined();
        expect(book.chapters).toHaveLength(1);
    });

    it('ignores a cover reference that is not in the manifest', async () => {
        const book = await EpubParser.parse(
            makeEpub({
                cover: { data: PNG, mediaType: 'image/png' },
                coverRef: 'missing-id',
                sections: oneSection,
            })
        );
        expect(book.cover).toBeUndefined();
        expect(book.chapters).toHaveLength(1);
    });
});
