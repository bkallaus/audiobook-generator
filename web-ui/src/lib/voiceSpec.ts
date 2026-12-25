import type { VoiceSpec } from '@/lib/speech';
import { DEFAULT_STYLE } from '@/lib/styles';

export type VoiceEngine = VoiceSpec['engine'];

const PHONON_PREFIX = 'phonon:';
const CUSTOM_PREFIX = 'custom:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const voiceEngine = (voice: string): VoiceEngine => {
    if (voice.startsWith(PHONON_PREFIX)) return 'phonon';
    if (voice.startsWith(CUSTOM_PREFIX)) return 'breeze';
    return 'qwen';
};

export const customVoiceUuid = (voice: string): string | null => {
    if (!voice.startsWith(CUSTOM_PREFIX)) return null;
    const uuid = voice.slice(CUSTOM_PREFIX.length);
    return UUID.test(uuid) ? uuid : null;
};

export const customVoiceId = (uuid: string) => `${CUSTOM_PREFIX}${uuid}`;

export interface SpecOptions { instruct?: string; refAudio?: string; refText?: string }

export function toVoiceSpec(voice: string, options: SpecOptions = {}): VoiceSpec {
    switch (voiceEngine(voice)) {
        case 'phonon':
            return { engine: 'phonon', voice };
        case 'breeze':
            if (!options.refAudio || !options.refText) throw new Error(`Missing reference clip for voice ${voice}`);
            return { engine: 'breeze', refAudio: options.refAudio, refText: options.refText };
        default:
            return { engine: 'qwen', voice, instruct: options.instruct };
    }
}

export const decodeVoiceId = (raw: string) => {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
};

export const styleAllowed = (voice: string, style: string) =>
    style === DEFAULT_STYLE || voiceEngine(voice) === 'qwen';
