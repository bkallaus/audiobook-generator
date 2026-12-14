// Preset speakers shipped with the Qwen3-TTS CustomVoice models.
// All of them can read English; `accent` is the speaker's native language/accent.
// The Beijing/Sichuan dialect speakers (dylan, eric) are omitted since they are
// tuned for Chinese dialect speech rather than English narration.

export interface Voice {
    id: string;
    name: string;
    gender: 'Male' | 'Female';
    accent: string;
}

export const VOICES: Voice[] = [
    { id: 'aiden', name: 'Aiden', gender: 'Male', accent: 'American' },
    { id: 'ryan', name: 'Ryan', gender: 'Male', accent: 'English' },
    { id: 'uncle_fu', name: 'Uncle Fu', gender: 'Male', accent: 'Chinese' },
    { id: 'serena', name: 'Serena', gender: 'Female', accent: 'Chinese' },
    { id: 'vivian', name: 'Vivian', gender: 'Female', accent: 'Chinese' },
    { id: 'ono_anna', name: 'Ono Anna', gender: 'Female', accent: 'Japanese' },
    { id: 'sohee', name: 'Sohee', gender: 'Female', accent: 'Korean' },
];

export const DEFAULT_VOICE = 'aiden';

export const isValidVoice = (id: string | null): id is string =>
    !!id && VOICES.some(v => v.id === id);
