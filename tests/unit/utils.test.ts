import { describe, expect, it } from 'vitest';
import {
    isValidTorrentHash,
    normalizeRequestedPath,
    parseByteRange,
    sanitizeHash,
    torrentHashFromLocation,
    virtualResourceUrl
} from '../../src/utils';

describe('torrent hashes and paths', () => {
    it('accepts only 40-character hexadecimal info hashes', () => {
        expect(isValidTorrentHash('a'.repeat(40))).toBe(true);
        expect(isValidTorrentHash('g'.repeat(40))).toBe(false);
        expect(isValidTorrentHash('a'.repeat(39))).toBe(false);
    });

    it('normalizes hash input safely', () => {
        expect(sanitizeHash('AA-11!')).toBe('aa11');
    });

    it('loads direct hash URLs while preserving orc URLs', () => {
        expect(torrentHashFromLocation(new URL(`https://peerweb.network/${'a'.repeat(40)}`))).toBe('a'.repeat(40));
        expect(torrentHashFromLocation(new URL(`https://peerweb.network/?orc=${'B'.repeat(40)}`))).toBe('b'.repeat(40));
        expect(torrentHashFromLocation(new URL('https://peerweb.network/'))).toBe('');
    });

    it('prevents traversal in requested paths', () => {
        expect(normalizeRequestedPath('../secrets/../../index.html')).toBe('index.html');
    });

    it('creates encoded internal resource URLs', () => {
        expect(virtualResourceUrl('../assets/my image.css', 'docs/', 'a'.repeat(40))).toBe(
            `/peerweb-site/${'a'.repeat(40)}/assets/my%20image.css`
        );
    });
});

describe('HTTP byte ranges', () => {
    it('supports bounded, open-ended, and suffix ranges', () => {
        expect(parseByteRange('bytes=2-5', 10)).toEqual({ start: 2, end: 5 });
        expect(parseByteRange('bytes=2-', 10)).toEqual({ start: 2, end: 9 });
        expect(parseByteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    });

    it('clamps ranges and rejects invalid ranges', () => {
        expect(parseByteRange('bytes=8-99', 10)).toEqual({ start: 8, end: 9 });
        expect(parseByteRange('bytes=10-20', 10)).toBe('invalid');
        expect(parseByteRange('bytes=-0', 10)).toBe('invalid');
    });
});
