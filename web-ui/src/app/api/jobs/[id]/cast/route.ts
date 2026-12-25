import { NextRequest, NextResponse } from 'next/server';
import { approveCast, CastInputError, JobBusyError, JobStateError } from '@/lib/jobs';

type Context = { params: Promise<{ id: string }> };

const isVoiceMap = (value: unknown): value is Record<string, string> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.values(value).every(voice => typeof voice === 'string');

export async function POST(req: NextRequest, { params }: Context) {
    const { id } = await params;
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });
    }
    const { voices = {} } = (body ?? {}) as { voices?: unknown };
    if (!isVoiceMap(voices)) {
        return NextResponse.json({ error: 'voices must map character names to voice ids' }, { status: 400 });
    }

    try {
        const job = approveCast(id, voices);
        if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
        return NextResponse.json(job);
    } catch (error) {
        if (error instanceof CastInputError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        if (error instanceof JobStateError || error instanceof JobBusyError) {
            return NextResponse.json({ error: error.message }, { status: 409 });
        }
        console.error('Could not approve the cast:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
