// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { processHtmlForPeerWeb } from '../../src/html';

const hash = 'a'.repeat(40);

describe('processHtmlForPeerWeb resources', () => {
    it('keeps local stylesheets and blocks scripts', () => {
        const result = processHtmlForPeerWeb(
            '<link rel="stylesheet" href="./assets/index.css"><script src="./assets/index.js" type="module"></script><script>alert(1)</script><h1>Home</h1>',
            'index.html',
            hash
        );

        expect(result).toContain('<link rel="stylesheet" href="/peerweb-site/');
        expect(result).toContain('/assets/index.css">');
        expect(result).toContain('/assets/index.js" type="module');
        expect(result).toContain('<h1>Home</h1>');
        expect(result).not.toContain('alert(1)</script>');
    });

    it('removes external stylesheets', () => {
        const result = processHtmlForPeerWeb(
            '<link rel="stylesheet" href="https://example.com/style.css"><h1>Home</h1>',
            'index.html',
            hash
        );

        expect(result).not.toContain('<link');
        expect(result).toContain('<h1>Home</h1>');
    });
});
