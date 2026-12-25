import fs from 'fs';
import { NextResponse } from 'next/server';
import { voiceReferencePath } from '@/lib/customVoices';
import { decodeVoiceId } from '@/lib/voiceSpec';

type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
    const { id } = await params;
    const file = voiceReferencePath(decodeVoiceId(id));
    if (!file) return NextResponse.json({ error: 'Voice not found' }, { status: 404 });
    const clip = fs.readFileSync(file);
    return new NextResponse(new Blob([new Uint8Array(clip)]), {
        headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': clip.length.toString(),
        },
    });
}
