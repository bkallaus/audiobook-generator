import { describe, expect, it } from 'vitest';
import { estimateRemaining } from './eta';

describe('estimateRemaining', () => {
    it('returns null when elapsed time is 5 seconds or less', () => {
        expect(estimateRemaining(10, 100, 5)).toBeNull();
        expect(estimateRemaining(10, 100, 0)).toBeNull();
    });

    it('returns null when nothing has been processed', () => {
        expect(estimateRemaining(0, 100, 30)).toBeNull();
    });

    it('returns null when everything has been processed', () => {
        expect(estimateRemaining(100, 100, 30)).toBeNull();
        expect(estimateRemaining(120, 100, 30)).toBeNull();
    });

    it('reports seconds under a minute', () => {
        expect(estimateRemaining(50, 100, 30)).toBe('30 seconds remaining');
    });

    it('rounds seconds up', () => {
        expect(estimateRemaining(30, 100, 10)).toBe('24 seconds remaining');
        expect(estimateRemaining(99, 100, 99.5)).toBe('2 seconds remaining');
    });

    it('reports minutes from 60 seconds and rounds up', () => {
        expect(estimateRemaining(50, 100, 60)).toBe('1 minute remaining');
        expect(estimateRemaining(10, 100, 100)).toBe('15 minutes remaining');
    });

    it('uses singular wording', () => {
        expect(estimateRemaining(99, 100, 99)).toBe('1 second remaining');
        expect(estimateRemaining(50, 100, 60)).toBe('1 minute remaining');
    });
});
