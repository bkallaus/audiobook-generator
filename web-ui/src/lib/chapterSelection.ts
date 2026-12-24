export interface ChapterSummary {
    index: number;
    title: string;
    characters: number;
    selected: boolean;
}

const SKIPPED_TITLE =
    /^(cover|(half[- ])?title( page)?|copyright( page)?|imprint|colophon|(table of )?contents|toc|dedication|epigraph|acknowledge?ments?|about the (author|authors|publisher)|also by\b.*|(other )?books by\b.*|praise for\b.*|index|bibliography|(end)?notes|credits|permissions|newsletter\b.*)$/i;

const UNTITLED_OPENING = /^front matter$/i;
const MAX_UNTITLED_OPENING_CHARS = 5000;

const isSkipped = (title: string, characters: number) =>
    SKIPPED_TITLE.test(title) || (UNTITLED_OPENING.test(title) && characters <= MAX_UNTITLED_OPENING_CHARS);

export function summarizeChapters(chapters: { title: string; text: string }[]): ChapterSummary[] {
    const summaries = chapters.map((chapter, index) => ({
        index,
        title: chapter.title,
        characters: chapter.text.length,
        selected: !isSkipped(chapter.title.trim(), chapter.text.length),
    }));
    if (summaries.some(summary => summary.selected)) return summaries;
    return summaries.map(summary => ({ ...summary, selected: true }));
}

export function selectChapters<T>(chapters: T[], field: string | null): T[] {
    if (field === null) return chapters;
    let indexes: unknown;
    try {
        indexes = JSON.parse(field);
    } catch {
        throw new Error('Invalid chapter selection');
    }
    if (
        !Array.isArray(indexes) ||
        indexes.length === 0 ||
        new Set(indexes).size !== indexes.length ||
        !indexes.every(index => Number.isInteger(index) && index >= 0 && index < chapters.length)
    ) {
        throw new Error('Invalid chapter selection');
    }
    const chosen = new Set<number>(indexes);
    return chapters.filter((_, index) => chosen.has(index));
}
