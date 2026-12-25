import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSetting, saveSetting } from './settings';

const isString = (value: unknown): value is string => typeof value === 'string';

const fakeStorage = (initial: Record<string, string> = {}) => {
    const data = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        data,
    };
};

describe('settings', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('saves and loads a value', () => {
        vi.stubGlobal('localStorage', fakeStorage());
        saveSetting('voice', 'phonon:Zoey');
        expect(loadSetting('voice', null, isString)).toBe('phonon:Zoey');
    });

    it('returns the fallback when nothing is stored', () => {
        vi.stubGlobal('localStorage', fakeStorage());
        expect(loadSetting('voice', 'none', isString)).toBe('none');
    });

    it('returns the fallback for stored text that is not JSON', () => {
        vi.stubGlobal('localStorage', fakeStorage({ voice: '{oops' }));
        expect(loadSetting('voice', 'none', isString)).toBe('none');
    });

    it('returns the fallback when the value fails validation', () => {
        vi.stubGlobal('localStorage', fakeStorage({ voice: '42' }));
        expect(loadSetting('voice', 'none', isString)).toBe('none');
    });

    it('never throws when storage is unavailable', () => {
        expect(loadSetting('voice', 'none', isString)).toBe('none');
        expect(() => saveSetting('voice', 'x')).not.toThrow();
    });

    it('never throws when storage rejects reads and writes', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('full');
            },
        });
        expect(loadSetting('voice', 'none', isString)).toBe('none');
        expect(() => saveSetting('voice', 'x')).not.toThrow();
    });
});
