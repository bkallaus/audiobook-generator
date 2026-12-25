import { NextRequest, NextResponse } from 'next/server';
import { VoiceInputError, createVoice, listVoices } from '@/lib/customVoices';

export const dynamic = 'force-dynamic';

export async function GET() {
    return NextResponse.json({ voices: listVoices() });
}

export async function POST(req: NextRequest) {
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });
    }
    const { name, description } = (body ?? {}) as { name?: unknown; description?: unknown };
    if (typeof name !== 'string' || typeof description !== 'string') {
        return NextResponse.json({ error: 'Name and description are required' }, { status: 400 });
    }

    try {
        const voice = await createVoice(name, description, req.signal);
        return NextResponse.json(voice, { status: 201 });
    } catch (error) {
        if (error instanceof VoiceInputError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        console.error('Could not create voice:', error);
        return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal Server Error' }, { status: 500 });
    }
}
