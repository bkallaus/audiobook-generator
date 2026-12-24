import AdmZip from 'adm-zip';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface EpubFixture {
    title?: string;
    author?: string;
    cover?: { data: Buffer; mediaType: string };
    coverRef?: string;
    sections: { file: string; body: string }[];
    toc?: { title: string; href: string }[];
}

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function coverExtension(mediaType: string): string {
    return mediaType.split('/')[1]?.replace('jpeg', 'jpg') || 'img';
}

export function makeEpub(fixture: EpubFixture): string {
    const title = fixture.title;
    const author = fixture.author;
    const toc = fixture.toc ?? [];
    const coverFile = fixture.cover ? `cover.${coverExtension(fixture.cover.mediaType)}` : null;

    const manifest = [
        '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
        ...fixture.sections.map(
            (section, i) =>
                `<item id="section-${i}" href="${escapeXml(section.file)}" media-type="application/xhtml+xml"/>`
        ),
        ...(fixture.cover && coverFile
            ? [`<item id="cover-image" href="${coverFile}" media-type="${escapeXml(fixture.cover.mediaType)}"/>`]
            : []),
    ].join('\n    ');
    const spine = fixture.sections.map((_, i) => `<itemref idref="section-${i}"/>`).join('\n    ');
    const coverMeta = fixture.cover
        ? `\n    <meta name="cover" content="${escapeXml(fixture.coverRef ?? 'cover-image')}"/>`
        : '';
    const titleXml = title === undefined ? '' : `<dc:title>${escapeXml(title)}</dc:title>\n    `;
    const authorXml = author === undefined ? '' : `<dc:creator opf:role="aut">${escapeXml(author)}</dc:creator>\n    `;

    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    ${titleXml}${authorXml}<dc:language>en</dc:language>
    <dc:identifier id="BookId">urn:uuid:00000000-0000-0000-0000-000000000000</dc:identifier>${coverMeta}
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine toc="ncx">
    ${spine}
  </spine>
</package>`;

    const navPoints = toc
        .map(
            (entry, i) => `    <navPoint id="nav-${i}" playOrder="${i + 1}">
      <navLabel><text>${escapeXml(entry.title)}</text></navLabel>
      <content src="${escapeXml(entry.href)}"/>
    </navPoint>`
        )
        .join('\n');

    const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:00000000-0000-0000-0000-000000000000"/>
  </head>
  <docTitle><text>${escapeXml(title ?? '')}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`;

    const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const zip = new AdmZip();
    zip.addFile('mimetype', Buffer.from('application/epub+zip'));
    zip.addFile('META-INF/container.xml', Buffer.from(container));
    zip.addFile('OEBPS/content.opf', Buffer.from(opf));
    zip.addFile('OEBPS/toc.ncx', Buffer.from(ncx));
    for (const section of fixture.sections) {
        const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeXml(section.file)}</title></head>
<body>${section.body}</body>
</html>`;
        zip.addFile(`OEBPS/${section.file}`, Buffer.from(xhtml));
    }
    if (fixture.cover && coverFile) {
        zip.addFile(`OEBPS/${coverFile}`, fixture.cover.data);
    }

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epub-fixture-'));
    const filePath = path.join(dir, 'book.epub');
    zip.writeZip(filePath);
    return filePath;
}
