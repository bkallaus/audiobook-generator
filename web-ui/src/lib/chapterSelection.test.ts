import { describe, expect, it } from 'vitest';
import { selectChapters, summarizeChapters } from './chapterSelection';

const chapter = (title: string, text = 'Some text.') => ({ title, text });
const selectedOf = (titles: string[]) =>
    summarizeChapters(titles.map(title => chapter(title))).map(c => c.selected);

describe('summarizeChapters', () => {
    it('reports index, title and character count', () => {
        expect(summarizeChapters([chapter('Chapter 1', 'abcd'), chapter('Chapter 2', 'xy')])).toEqual([
            { index: 0, title: 'Chapter 1', characters: 4, selected: true },
            { index: 1, title: 'Chapter 2', characters: 2, selected: true },
        ]);
    });

    it.each([
        'Cover',
        'Title Page',
        'Half-Title',
        'Half title page',
        'Title',
        'Copyright',
        'Copyright Page',
        'Imprint',
        'Colophon',
        'Contents',
        'Table of Contents',
        'TOC',
        'Dedication',
        'Epigraph',
        'Acknowledgments',
        'Acknowledgements',
        'Acknowledgment',
        'About the Author',
        'About the Authors',
        'About the Publisher',
        'Also by Jane Doe',
        'Books by Jane Doe',
        'Other Books by Jane Doe',
        'Praise for The Book',
        'Index',
        'Bibliography',
        'Notes',
        'Endnotes',
        'Credits',
        'Permissions',
        'Newsletter Sign-up',
        'Front Matter',
        '  copyright  ',
        'CONTENTS',
    ])('unticks %s', title => {
        expect(selectedOf([title, 'Chapter 1'])).toEqual([false, true]);
    });

    it.each([
        'Notes from Underground',
        'Index of Refraction',
        'Prologue',
        'Epilogue',
        'Introduction',
        'Foreword',
        'Preface',
        'Afterword',
        'Chapter 1',
        'The Title of the Book',
        'Contents of the Box',
        'Cover Story',
        'Dedication Day',
        'About the Author of This Crime',
        'Credits Roll',
        'Full Text',
    ])('keeps %s', title => {
        expect(selectedOf([title, 'Other'])).toEqual([true, true]);
    });

    it('keeps a long untitled opening ticked because it may hold real chapters', () => {
        const summaries = summarizeChapters([chapter('Front matter', 'x'.repeat(5001)), chapter('Chapter 1')]);
        expect(summaries.map(c => c.selected)).toEqual([true, true]);
    });

    it('selects everything when every title looks like front or back matter', () => {
        expect(selectedOf(['Cover', 'Contents', 'Index'])).toEqual([true, true, true]);
    });

    it('keeps a single chapter selected', () => {
        expect(selectedOf(['Copyright'])).toEqual([true]);
    });
});

describe('selectChapters', () => {
    const items = ['a', 'b', 'c', 'd'];

    it('keeps everything for a null field', () => {
        expect(selectChapters(items, null)).toEqual(items);
    });

    it('keeps book order whatever the order of the indexes', () => {
        expect(selectChapters(items, '[3,0,2]')).toEqual(['a', 'c', 'd']);
    });

    it.each([
        ['empty string', ''],
        ['not JSON', 'abc'],
        ['an object', '{"0":1}'],
        ['a number', '1'],
        ['a string', '"0"'],
        ['an empty array', '[]'],
        ['a duplicate', '[1,1]'],
        ['a negative index', '[-1]'],
        ['an index past the end', '[4]'],
        ['a fraction', '[0.5]'],
        ['a string entry', '["0"]'],
        ['a null entry', '[null]'],
        ['a boolean entry', '[true]'],
        ['a nested array', '[[0]]'],
    ])('rejects %s', (_name, field) => {
        expect(() => selectChapters(items, field)).toThrow('Invalid chapter selection');
    });
});
