import { NextResponse } from 'next/server';
import { deleteVoice } from '@/lib/customVoices';
import { decodeVoiceId } from '@/lib/voiceSpec';

type Context = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Context) {
    const { id } = await params;
    if (!deleteVoice(decodeVoiceId(id))) return NextResponse.json({ error: 'Voice not found' }, { status: 404 });
    return new NextResponse(null, { status: 204 });
}
