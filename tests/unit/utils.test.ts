import { describe, expect, it } from 'vitest';
import {
    isLowMemoryDevice,
    isValidTorrentHash,
    normalizeRequestedPath,
    parseByteRange,
    planRangeResponse,
    publishSizeIssue,
    sanitizeHash,
    shouldStreamFile,
    siteFrameSandbox,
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

    it('plans capped range responses and full reads', () => {
        expect(planRangeResponse(10, null, 4)).toEqual({ start: 0, end: 9, partial: false });
        expect(planRangeResponse(10_000_000, 'bytes=0-', 4_000_000)).toEqual({
            start: 0,
            end: 3_999_999,
            partial: true
        });
        expect(planRangeResponse(10, 'bytes=20-30', 4)).toBe('invalid');
    });
});

describe('streaming and size limits', () => {
    it('streams media, large assets, and leaves small text inline', () => {
        expect(shouldStreamFile('index.html', 500_000)).toBe(false);
        expect(shouldStreamFile('css/site.css', 40_000)).toBe(false);
        expect(shouldStreamFile('video/open.mp4', 1_000)).toBe(true);
        expect(shouldStreamFile('images/hero.png', 3_000_000)).toBe(true);
    });

    it('classifies publish size issues', () => {
        expect(publishSizeIssue(10 * 1024 * 1024)).toBe('ok');
        expect(publishSizeIssue(80 * 1024 * 1024)).toBe('warn');
        expect(publishSizeIssue(600 * 1024 * 1024)).toBe('too-large');
    });

    it('detects low memory devices', () => {
        expect(isLowMemoryDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })).toBe(true);
        expect(isLowMemoryDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 2 })).toBe(true);
        expect(isLowMemoryDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 8 })).toBe(false);
    });
});

describe('site frame sandbox', () => {
    it('never grants same-origin access to untrusted content', () => {
        expect(siteFrameSandbox()).toBe('allow-forms allow-popups allow-scripts');
    });
});
