import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PHONON_VOICES } from '@/lib/phonon';
import { TtsClient } from '@/lib/tts';
import { voicesDir } from '@/lib/paths';
import { customVoiceId, customVoiceUuid } from '@/lib/voiceSpec';
import { isValidVoice } from '@/lib/voices';

export interface CustomVoice { id: string; name: string; description: string; createdAt: number }

export class VoiceInputError extends Error {}

export const REFERENCE_TEXT =
    'Good evening. I have been asked to read to you tonight, and I would like to begin with a story about the sea. It is not a long story, but it is a true one, or very nearly.';

const NAME_MAX = 40;
const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 300;
const MAX_SEED = 2 ** 32 - 1;
const STYLE_SUFFIX = ' Natural audiobook narration at a steady pace.';
const UUID_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const folderFor = (id: string): string | null => {
    const uuid = customVoiceUuid(id);
    return uuid ? path.join(voicesDir(), uuid) : null;
};

const readVoice = (folder: string): CustomVoice | null => {
    try {
        return JSON.parse(fs.readFileSync(path.join(folder, 'voice.json'), 'utf-8')) as CustomVoice;
    } catch {
        return null;
    }
};

export function listVoices(): CustomVoice[] {
    if (!fs.existsSync(voicesDir())) return [];
    return fs.readdirSync(voicesDir())
        .filter(entry => UUID_DIR.test(entry))
        .map(entry => readVoice(path.join(voicesDir(), entry)))
        .filter((voice): voice is CustomVoice => voice !== null)
        .sort((a, b) => a.createdAt - b.createdAt);
}

export function voiceReferencePath(id: string): string | null {
    const folder = folderFor(id);
    if (!folder) return null;
    const file = path.join(folder, 'reference.mp3');
    return readVoice(folder) && fs.existsSync(file) ? file : null;
}

export function isKnownVoice(id: string): boolean {
    return isValidVoice(id) || PHONON_VOICES.some(voice => voice.id === id) || voiceReferencePath(id) !== null;
}

export function deleteVoice(id: string): boolean {
    const folder = folderFor(id);
    if (!folder || !fs.existsSync(folder)) return false;
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
}

export async function createVoice(name: string, description: string, signal?: AbortSignal): Promise<CustomVoice> {
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    if (trimmedName.length < 1 || trimmedName.length > NAME_MAX) {
        throw new VoiceInputError(`Name must be 1 to ${NAME_MAX} characters`);
    }
    if (trimmedDescription.length < DESCRIPTION_MIN || trimmedDescription.length > DESCRIPTION_MAX) {
        throw new VoiceInputError(`Description must be ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX} characters`);
    }

    const seed = crypto.randomInt(0, MAX_SEED);
    const clip = await new TtsClient().designVoice(REFERENCE_TEXT, `${trimmedDescription}${STYLE_SUFFIX}`, seed, signal);

    const uuid = crypto.randomUUID();
    const voice: CustomVoice = { id: customVoiceId(uuid), name: trimmedName, description: trimmedDescription, createdAt: Date.now() };
    const staging = path.join(voicesDir(), `.tmp-${uuid}`);
    fs.mkdirSync(staging, { recursive: true });
    try {
        fs.writeFileSync(path.join(staging, 'reference.mp3'), clip);
        fs.writeFileSync(path.join(staging, 'voice.json'), JSON.stringify(voice));
        fs.renameSync(staging, path.join(voicesDir(), uuid));
    } catch (error) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw error;
    }
    return voice;
}
