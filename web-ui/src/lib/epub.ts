import EPub from 'epub2';
import { convert } from 'html-to-text';

export interface Chapter {
    title: string;
    text: string;
}

const FRONT_MATTER_TITLE = 'Front matter';

const HTML_OPTIONS = {
    wordwrap: false as const,
    selectors: [
        { selector: 'img', format: 'skip' },
        { selector: 'hr', format: 'skip' },
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'ul', options: { itemPrefix: ' ' } },
        ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
            selector,
            options: { uppercase: false },
        })),
        { selector: 'td', format: 'block' },
        { selector: 'th', format: 'block' },
    ],
};

function htmlToParagraphs(html: string): string {
    return convert(html, HTML_OPTIONS)
        .split('\n')
        .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
        .filter((line) => line.length > 0)
        .join('\n');
}

function stripAnchor(href: string): string {
    return href.split('#')[0];
}

function headingTitle(html: string): string | undefined {
    const match = html.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
    if (!match) return undefined;
    return htmlToParagraphs(match[1]).replace(/\s*\n\s*/g, ' ') || undefined;
}

export class EpubParser {
    static async parse(filePath: string): Promise<Chapter[]> {
        return new Promise((resolve, reject) => {
            const epub = new EPub(filePath);

            epub.on('end', async () => {
                try {
                    const chapters: Chapter[] = [];

                    const tocTitles = new Map<string, string>();
                    for (const entry of epub.toc) {
                        if (!entry.href || !entry.title) continue;
                        const key = stripAnchor(entry.href);
                        if (!tocTitles.has(key)) tocTitles.set(key, entry.title);
                    }

                    for (const item of epub.flow) {
                        if (!item.id) continue;
                        const html = await new Promise<string>((res, rej) => {
                            epub.getChapter(item.id!, (err, text) => {
                                if (err) rej(err);
                                else res(text as string);
                            });
                        });

                        const text = htmlToParagraphs(html);
                        if (text.length === 0) continue;

                        const title =
                            (item.href ? tocTitles.get(stripAnchor(item.href)) : undefined) ||
                            headingTitle(html);

                        if (title) {
                            chapters.push({ title, text });
                        } else if (chapters.length > 0) {
                            const previous = chapters[chapters.length - 1];
                            previous.text = `${previous.text}\n${text}`;
                        } else {
                            chapters.push({ title: FRONT_MATTER_TITLE, text });
                        }
                    }
                    resolve(chapters);
                } catch (error) {
                    reject(error);
                }
            });

            epub.on('error', (err) => {
                reject(err);
            });

            epub.parse();
        });
    }
}
