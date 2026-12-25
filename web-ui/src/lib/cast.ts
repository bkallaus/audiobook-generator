import { chunkText } from '@/lib/chunks';
import type { StoredChunk } from '@/lib/jobs';
import { PHONON_VOICES } from '@/lib/phonon';
import type { Character, Segment } from '@/lib/speakers';

export interface CastMember { name: string; description: string; gender: Character['gender']; lines: number; voice: string }

export const MIN_LINES_FOR_VOICE = 4;

const NARRATOR_SPEAKER = 'Narrator';
const SUGGESTED_GENDERS = ['Female', 'Male'] as const;

export function suggestCast(characters: Character[], narrator: string): CastMember[] {
    const pool = PHONON_VOICES.filter(voice => voice.id !== narrator && voice.gender !== 'Character');
    const used = new Map<string, number>();
    const usedByGender = { Female: 0, Male: 0, Character: 0 };

    const pick = (gender: Character['gender']): string => {
        const wanted: readonly string[] = gender === 'female' ? ['Female'] : gender === 'male' ? ['Male'] : SUGGESTED_GENDERS;
        const candidates = pool.filter(voice => wanted.includes(voice.gender));
        const least = Math.min(...candidates.map(voice => used.get(voice.id) ?? 0));
        const open = candidates.filter(voice => (used.get(voice.id) ?? 0) === least);
        const chosen = open.reduce((best, voice) => (usedByGender[voice.gender] < usedByGender[best.gender] ? voice : best));
        used.set(chosen.id, least + 1);
        usedByGender[chosen.gender]++;
        return chosen.id;
    };

    return [...characters]
        .sort((a, b) => b.lines - a.lines)
        .map(character => ({
            ...character,
            voice: character.lines < MIN_LINES_FOR_VOICE ? narrator : pick(character.gender),
        }));
}

export function castChunks(
    segments: Segment[],
    voices: Record<string, string>,
    narrator: string,
    titles: string[]
): StoredChunk[] {
    const runs: { chapter: number; voice: string; text: string }[] = [];
    for (const segment of segments) {
        const text = segment.text.trim();
        if (!text) continue;
        const voice = segment.speaker !== NARRATOR_SPEAKER && Object.hasOwn(voices, segment.speaker) ? voices[segment.speaker] : narrator;
        const last = runs[runs.length - 1];
        if (last && last.chapter === segment.chapter && last.voice === voice) last.text += ` ${text}`;
        else runs.push({ chapter: segment.chapter, voice, text });
    }
    return runs.flatMap(run =>
        chunkText(run.text).map(text => ({ chapter: run.chapter, title: titles[run.chapter] ?? '', text, voice: run.voice }))
    );
}
