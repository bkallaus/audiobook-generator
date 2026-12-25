import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import { isKnownVoice, voiceReferencePath } from '@/lib/customVoices';
import { synthesize } from '@/lib/speech';
import { DEFAULT_STYLE, isValidStyle, styleInstruct } from '@/lib/styles';
import { styleAllowed, toVoiceSpec, voiceEngine } from '@/lib/voiceSpec';

export async function GET(req: NextRequest) {
    const searchParams = req.nextUrl.searchParams;
    const voice = searchParams.get('voice');

    if (!voice || !isKnownVoice(voice)) {
        return NextResponse.json({ error: 'Invalid or missing voice parameter' }, { status: 400 });
    }

    const style = searchParams.get('style') ?? DEFAULT_STYLE;
    if (!isValidStyle(style)) {
        return NextResponse.json({ error: 'Invalid style parameter' }, { status: 400 });
    }
    if (!styleAllowed(voice, style)) {
        return NextResponse.json({ error: 'Narration styles are only available for the built-in voices' }, { status: 400 });
    }

    try {
        let audioBuffer: Buffer;
        if (voiceEngine(voice) === 'breeze') {
            audioBuffer = fs.readFileSync(voiceReferencePath(voice)!);
        } else {
            // Short sample text
            const text = "Hello, this is a sample of my voice.";
            audioBuffer = await synthesize(text, toVoiceSpec(voice, { instruct: styleInstruct(style) }));
        }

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
