// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { processHtmlForPeerWeb } from '../../src/html';
import { siteDocumentCsp } from '../../src/utils';

const hash = 'a'.repeat(40);

describe('processHtmlForPeerWeb with scripts enabled', () => {
    it('keeps inline and external scripts with rewritten sources', () => {
        const result = processHtmlForPeerWeb(
            '<html><head><script src="jquery-1.8.2.min.js"></script><script>$(function () { alert(1); });</script></head><body><div id="board"></div></body></html>',
            'index.html',
            hash,
            { allowScripts: true }
        );
        expect(result).toContain(`/peerweb-site/${hash}/jquery-1.8.2.min.js`);
        expect(result).toContain('$(function () { alert(1); });');
    });

    it('keeps inline event handlers and javascript urls', () => {
        const result = processHtmlForPeerWeb(
            '<body onload="init()"><a href="javascript:UINewGame()">New</a><div onclick="go()">hi</div></body>',
            'index.html',
            hash,
            { allowScripts: true }
        );
        expect(result).toContain('onload="init()"');
        expect(result).toContain('href="javascript:UINewGame()"');
        expect(result).toContain('onclick="go()"');
    });

    it('still removes embedded documents and srcdoc', () => {
        const result = processHtmlForPeerWeb(
            '<body><iframe src="x"></iframe><object data="y"></object><embed src="z"><div srcdoc="hi">a</div></body>',
            'index.html',
            hash,
            { allowScripts: true }
        );
        expect(result).not.toContain('<iframe');
        expect(result).not.toContain('<object');
        expect(result).not.toContain('<embed');
        expect(result).not.toContain('srcdoc');
    });

    it('injects the compatibility shim before page scripts', () => {
        const result = processHtmlForPeerWeb(
            '<html><head><script>run()</script></head><body></body></html>',
            'index.html',
            hash,
            { allowScripts: true }
        );
        expect(result).toContain('data-peerweb-compat');
        expect(result.indexOf('data-peerweb-compat')).toBeLessThan(result.indexOf('run()'));
    });

    it('still strips scripts by default', () => {
        const result = processHtmlForPeerWeb('<script>alert(1)</script><h1>Hi</h1>', 'index.html', hash);
        expect(result).not.toContain('<script');
        expect(result).not.toContain('alert(1)');
    });
});

describe('siteDocumentCsp', () => {
    it('allows scripts and network access when scripts are enabled', () => {
        const csp = siteDocumentCsp('https://peerweb.network', true);
        expect(csp).toContain('sandbox allow-scripts');
        expect(csp).toContain("script-src * 'unsafe-inline' 'unsafe-eval'");
        expect(csp).toContain("object-src 'none'");
    });

    it('locks the document to its own origin when scripts are off', () => {
        const csp = siteDocumentCsp('https://peerweb.network', false);
        expect(csp).toContain("script-src 'none'");
        expect(csp).toContain('default-src https://peerweb.network data: blob:');
    });
});
