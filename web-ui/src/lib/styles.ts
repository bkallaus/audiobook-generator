export interface NarrationStyle {
    id: string;
    name: string;
    instruct?: string;
}

export const STYLES: NarrationStyle[] = [
    { id: 'neutral', name: 'Neutral' },
    {
        id: 'storyteller',
        name: 'Storyteller',
        instruct: 'Narrate like a warm, engaging audiobook storyteller, with natural pacing and gentle expression.',
    },
    {
        id: 'dramatic',
        name: 'Dramatic',
        instruct: 'Narrate dramatically, with strong emotion, tension and varied intonation.',
    },
    {
        id: 'calm',
        name: 'Calm',
        instruct: 'Speak slowly and softly in a calm, soothing bedtime-story voice.',
    },
    {
        id: 'clear',
        name: 'Clear',
        instruct: 'Speak clearly and evenly in a confident, professional documentary tone.',
    },
];

export const DEFAULT_STYLE = 'neutral';

export const isValidStyle = (id: string | null): id is string =>
    !!id && STYLES.some(s => s.id === id);

export const styleInstruct = (id: string): string | undefined =>
    STYLES.find(s => s.id === id)?.instruct;
