import { NextRequest, NextResponse } from 'next/server';
import { selectChapters } from '@/lib/chapterSelection';
import { isKnownVoice } from '@/lib/customVoices';
import { parseInput } from '@/lib/input';
import { JobBusyError, latestJob, startJob } from '@/lib/jobs';
import { DEFAULT_STYLE, isValidStyle } from '@/lib/styles';
import { styleAllowed } from '@/lib/voiceSpec';
import { DEFAULT_VOICE } from '@/lib/voices';

export const dynamic = 'force-dynamic';

export async function GET() {
    return NextResponse.json({ job: latestJob() });
}

export async function POST(req: NextRequest) {
    const form = await req.formData();
    const voice = (form.get('voice') as string | null) || DEFAULT_VOICE;
    const style = (form.get('style') as string | null) || DEFAULT_STYLE;
    const speed = Number((form.get('speed') as string | null) || '1.0');
    const format = (form.get('format') as string | null) || 'm4b';
    const fullCast = form.get('fullCast') === 'true';

    if (!isKnownVoice(voice)) {
        return NextResponse.json({ error: `Unknown voice: ${voice}` }, { status: 400 });
    }
    if (!isValidStyle(style)) {
        return NextResponse.json({ error: `Unknown style: ${style}` }, { status: 400 });
    }
    if (!styleAllowed(voice, style)) {
        return NextResponse.json({ error: 'Narration styles are only available for the built-in voices' }, { status: 400 });
    }
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
        return NextResponse.json({ error: 'Speed must be between 0.5 and 2' }, { status: 400 });
    }
    if (format !== 'm4b' && format !== 'mp3') {
        return NextResponse.json({ error: `Unknown format: ${format}` }, { status: 400 });
    }
    if (!form.get('file') && !form.get('text')) {
        return NextResponse.json({ error: 'No file or text provided' }, { status: 400 });
    }

    let parsed: Awaited<ReturnType<typeof parseInput>>;
    try {
        parsed = await parseInput(form);
    } catch (error) {
        console.error('Could not read input:', error);
        return NextResponse.json({ error: 'Could not read the uploaded file' }, { status: 400 });
    }

    let chapters: typeof parsed.chapters;
    try {
        chapters = selectChapters(parsed.chapters, form.get('chapters') as string | null);
    } catch {
        return NextResponse.json({ error: 'Invalid chapter selection' }, { status: 400 });
    }

    try {
        const job = startJob({ voice, style, speed, format, filename: parsed.filename, title: parsed.title, author: parsed.author, cover: parsed.cover, chapters, ...(fullCast ? { fullCast } : {}) });
        return NextResponse.json(job, { status: 201 });
    } catch (error) {
        if (error instanceof JobBusyError) {
            return NextResponse.json({ error: 'A job is already running' }, { status: 409 });
        }
        if (error instanceof Error && (error.message === 'No readable text found' || error.message === 'Unknown voice')) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        console.error('Could not start job:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
