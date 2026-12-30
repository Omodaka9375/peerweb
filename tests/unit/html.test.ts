// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sanitize } = vi.hoisted(() => ({ sanitize: vi.fn((html: string) => html) }));
vi.mock('dompurify', () => ({ default: { sanitize } }));

import { processHtmlForPeerWeb, sanitizeSite } from '../../src/html';
import type { SiteData } from '../../src/types';

const hash = 'a'.repeat(40);

describe('HTML processing', () => {
    beforeEach(() => sanitize.mockClear());

    it('rewrites internal resources and navigations', () => {
        const result = processHtmlForPeerWeb('<a href="about.html">About</a><img src="logo.png">', 'index.html', hash);
        expect(result).toContain(`/peerweb-site/${hash}/about.html`);
        expect(result).toContain(`/peerweb-site/${hash}/logo.png`);
    });

    it('sanitizes script and event content through DOMPurify', () => {
        processHtmlForPeerWeb('<script>alert(1)</script><img src="x" onerror="alert(1)">', 'index.html', hash);
        expect(sanitize).toHaveBeenCalledOnce();
        const call = sanitize.mock.calls[0] as unknown as [string, { FORBID_TAGS: string[]; USE_PROFILES: unknown }];
        const options = call[1] as Record<string, unknown> & { FORBID_TAGS: string[] };
        expect(options.FORBID_TAGS).toEqual(expect.arrayContaining(['iframe', 'object', 'embed']));
        expect(options.WHOLE_DOCUMENT).toBe(true);
    });

    it('serves sanitized HTML bytes to the worker', () => {
        const buffer = new TextEncoder().encode('<h1>Hello</h1>').buffer;
        const site: SiteData = {
            'index.html': { content: buffer, type: 'text/html', isText: true, isMedia: false, size: buffer.byteLength }
        };
        const result = sanitizeSite(site, hash);
        const content = result['index.html']?.content;
        expect(content).not.toBeNull();
        expect(new TextDecoder().decode(content ?? new ArrayBuffer(0))).toContain('<h1>Hello</h1>');
    });
});
