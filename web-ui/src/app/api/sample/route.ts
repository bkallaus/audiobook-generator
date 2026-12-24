import { NextRequest, NextResponse } from 'next/server';
import { TtsClient } from '@/lib/tts';
import { isValidVoice } from '@/lib/voices';
import { DEFAULT_STYLE, isValidStyle, styleInstruct } from '@/lib/styles';

export async function GET(req: NextRequest) {
    const searchParams = req.nextUrl.searchParams;
    const voice = searchParams.get('voice');

    if (!isValidVoice(voice)) {
        return NextResponse.json({ error: 'Invalid or missing voice parameter' }, { status: 400 });
    }

    const style = searchParams.get('style') ?? DEFAULT_STYLE;
    if (!isValidStyle(style)) {
        return NextResponse.json({ error: 'Invalid style parameter' }, { status: 400 });
    }

    try {
        const tts = new TtsClient();
        // Short sample text
        const text = "Hello, this is a sample of my voice.";
        const audioBuffer = await tts.generateAudio(text, voice, undefined, styleInstruct(style));

        return new NextResponse(new Blob([new Uint8Array(audioBuffer)]), {
            headers: {
                'Content-Type': 'audio/mpeg',
                'Content-Length': audioBuffer.length.toString(),
            },
        });
    } catch (error: unknown) {
        console.error('Error generating sample:', error);
        return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal Server Error' }, { status: 500 });
    }
}
