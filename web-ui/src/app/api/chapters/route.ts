import { NextRequest, NextResponse } from 'next/server';
import { summarizeChapters } from '@/lib/chapterSelection';
import { parseInput } from '@/lib/input';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
    const form = await req.formData();
    if (!form.get('file')) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    try {
        const { chapters } = await parseInput(form);
        return NextResponse.json({ chapters: summarizeChapters(chapters) });
    } catch (error) {
        console.error('Could not read chapters:', error);
        return NextResponse.json({ error: 'Could not read the uploaded file' }, { status: 400 });
    }
}
