import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_STYLE, STYLES, isValidStyle, styleInstruct } from './styles';
import { TtsClient } from './tts';

describe('styles', () => {
    it('has unique ids', () => {
        const ids = STYLES.map(s => s.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('has a neutral default without an instruct', () => {
        expect(DEFAULT_STYLE).toBe('neutral');
        expect(styleInstruct('neutral')).toBeUndefined();
    });

    it('validates ids', () => {
        expect(isValidStyle('calm')).toBe(true);
        expect(isValidStyle('nope')).toBe(false);
        expect(isValidStyle(null)).toBe(false);
        expect(isValidStyle('')).toBe(false);
    });

    it('returns the instruct text for a styled id', () => {
        expect(styleInstruct('dramatic')).toContain('dramatically');
        expect(styleInstruct('unknown')).toBeUndefined();
    });
});

describe('TtsClient instruct', () => {
    let server: http.Server;

    afterEach(() => {
        server.close();
    });

    const capture = async () => {
        const bodies: Record<string, unknown>[] = [];
        server = http.createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on('data', c => chunks.push(c));
            req.on('end', () => {
                bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
                res.end(Buffer.from('audio'));
            });
        });
        await new Promise<void>(resolve => server.listen(0, resolve));
        const port = (server.address() as AddressInfo).port;
        return { bodies, client: new TtsClient(`http://127.0.0.1:${port}`, 'm') };
    };

    it('omits instruct when not provided', async () => {
        const { bodies, client } = await capture();
        await client.generateAudio('hi', 'aiden');
        expect(bodies[0]).not.toHaveProperty('instruct');
    });

    it('sends instruct when provided', async () => {
        const { bodies, client } = await capture();
        await client.generateAudio('hi', 'aiden', undefined, 'Speak softly.');
        expect(bodies[0].instruct).toBe('Speak softly.');
    });
});
