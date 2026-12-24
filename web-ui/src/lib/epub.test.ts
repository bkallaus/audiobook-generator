import { describe, expect, it } from 'vitest';
import { makeEpub } from '@/test/makeEpub';
import { EpubParser } from './epub';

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

        const chapters = await EpubParser.parse(filePath);

        expect(chapters.map((c) => c.title)).toEqual(['Alpha', 'Beta']);
        expect(chapters.map((c) => c.text)).toEqual(['First chapter text.', 'Second chapter text.']);
    });
});
