import { describe, expect, it } from 'vitest';
import { PHONON_VOICES } from './phonon';

describe('PHONON_VOICES', () => {
    it('has unique ids that carry the Ollama name', () => {
        const ids = PHONON_VOICES.map(v => v.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const voice of PHONON_VOICES) {
            expect(voice.id).toBe(`phonon:${voice.name}`);
            expect(voice.accent).not.toBe('');
        }
    });

    it('leaves out the default voice', () => {
        expect(PHONON_VOICES.some(v => v.name.toLowerCase() === 'default')).toBe(false);
    });

    it('classifies a known voice', () => {
        expect(PHONON_VOICES.find(v => v.id === 'phonon:Freya')).toMatchObject({ gender: 'Female', accent: 'British' });
        expect(PHONON_VOICES.find(v => v.id === 'phonon:Fairy Godmother')?.gender).toBe('Character');
    });
});
