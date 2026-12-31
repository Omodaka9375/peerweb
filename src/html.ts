import DOMPurify from 'dompurify';
import { PEERWEB_COMPAT_SCRIPT } from './compat';
import type { SiteData, SiteFile } from './types';
import { getContentType, isMediaFile, isTextFile, virtualResourceUrl } from './utils';

const decoder = new TextDecoder();

function isExternalUrl(url: string): boolean {
    return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url);
}

function rewriteCss(css: string, basePath: string, hash: string): string {
    return css
        .replace(/@import\s+(['"])([^'"]+)\1/gi, (match, quote: string, url: string) => {
            if (isExternalUrl(url) || url.startsWith('#') || url.startsWith('/peerweb-site/')) return match;
            const rewritten = virtualResourceUrl(url, basePath, hash);
            return rewritten ? `@import ${quote}${rewritten}${quote}` : match;
        })
        .replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi, (match, quote: string, url: string) => {
            if (
                isExternalUrl(url) ||
                url.startsWith('data:') ||
                url.startsWith('#') ||
                url.startsWith('/peerweb-site/')
            ) {
                return match;
            }
            const rewritten = virtualResourceUrl(url, basePath, hash);
            return rewritten ? `url("${rewritten}")` : match;
        });
}

export interface ProcessHtmlOptions {
    allowScripts?: boolean;
}

function sanitizeWithScripts(html: string): string {
    const clean = new DOMParser().parseFromString(html, 'text/html');
    clean.querySelectorAll('iframe, object, embed, frame, frameset').forEach((element) => element.remove());
    clean.querySelectorAll('*').forEach((element) => {
        if (element.hasAttribute('srcdoc')) element.removeAttribute('srcdoc');
    });
    return `<!doctype html>${clean.documentElement.outerHTML}`;
}

function sanitizeHtml(html: string, allowScripts = false): string {
    if (allowScripts) return sanitizeWithScripts(html);
    const resources = new Map<string, { rel: string; href: string }>();
    const temporary = new DOMParser().parseFromString(html, 'text/html');
    temporary.querySelectorAll('link').forEach((link) => {
        const href = link.getAttribute('href') ?? '';
        if (
            link.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet') &&
            href.startsWith('/peerweb-site/')
        ) {
            resources.set(href, { rel: 'stylesheet', href });
        }
    });
    const clean = new DOMParser().parseFromString(
        DOMPurify.sanitize(html, {
            WHOLE_DOCUMENT: true,
            FORBID_TAGS: ['iframe', 'object', 'embed', 'frame', 'frameset', 'script'],
            FORBID_ATTR: ['srcdoc'],
            ALLOW_DATA_ATTR: true
        }),
        'text/html'
    );
    clean.querySelectorAll('script').forEach((script) => script.remove());
    clean.querySelectorAll('link').forEach((link) => {
        const href = link.getAttribute('href') ?? '';
        if (!href.startsWith('/peerweb-site/')) link.remove();
    });
    clean.querySelectorAll('head').forEach((head) => {
        for (const { rel, href } of resources.values()) {
            const link = document.createElement('link');
            link.setAttribute('rel', rel);
            link.setAttribute('href', href);
            head.append(link);
        }
    });
    clean.querySelectorAll('*').forEach((element) => {
        for (const attribute of Array.from(element.attributes)) {
            const name = attribute.name.toLowerCase();
            const value = attribute.value.trim();
            if (name.startsWith('on') || name === 'srcdoc' || /^(?:javascript|vbscript):/i.test(value)) {
                element.removeAttribute(attribute.name);
            }
        }
    });
    return `<!doctype html>${clean.documentElement.outerHTML}`;
}

export function processHtmlForPeerWeb(
    html: string,
    indexFileName: string,
    hash: string,
    options: ProcessHtmlOptions = {}
): string {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const indexSegments = indexFileName.split('/').filter(Boolean);
    const basePath = indexSegments.length > 1 ? `${indexSegments.slice(0, -1).join('/')}/` : '';
    const resourceAttributes: Array<[string, string]> = [
        ['link', 'href'],
        ['img', 'src'],
        ['source', 'src'],
        ['video', 'src'],
        ['audio', 'src'],
        ['script', 'src']
    ];

    for (const [tag, attribute] of resourceAttributes) {
        for (const element of document.querySelectorAll(tag)) {
            const original = element.getAttribute(attribute);
            if (!original || isExternalUrl(original) || original.startsWith('/peerweb-site/')) continue;
            const rewritten = virtualResourceUrl(original, basePath, hash);
            if (rewritten) element.setAttribute(attribute, rewritten);
        }
    }

    for (const [tag, attribute] of [
        ['source', 'srcset'],
        ['img', 'srcset']
    ] as const) {
        for (const element of document.querySelectorAll(tag)) {
            const original = element.getAttribute(attribute);
            if (!original) continue;
            const rewritten = original
                .split(',')
                .map((candidate) => {
                    const [url, ...descriptor] = candidate.trim().split(/\s+/);
                    if (!url || isExternalUrl(url) || url.startsWith('/peerweb-site/')) return candidate.trim();
                    const resolved = virtualResourceUrl(url, basePath, hash);
                    return resolved ? [resolved, ...descriptor].join(' ') : candidate.trim();
                })
                .join(', ');
            element.setAttribute(attribute, rewritten);
        }
    }

    for (const link of document.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href');
        if (
            !href ||
            href.startsWith('#') ||
            isExternalUrl(href) ||
            href.startsWith('/peerweb-site/') ||
            href.startsWith('mailto:') ||
            href.startsWith('tel:')
        )
            continue;
        const rewritten = virtualResourceUrl(href, basePath, hash);
        if (rewritten) link.setAttribute('href', rewritten);
    }

    for (const style of document.querySelectorAll('style')) {
        style.textContent = rewriteCss(style.textContent ?? '', basePath, hash);
    }

    if (options.allowScripts === true) {
        const compat = document.createElement('script');
        compat.setAttribute('data-peerweb-compat', '');
        compat.textContent = PEERWEB_COMPAT_SCRIPT;
        (document.head ?? document.documentElement).prepend(compat);
    }

    return sanitizeHtml(`<!doctype html>${document.documentElement.outerHTML}`, options.allowScripts === true);
}

export function sanitizeSite(siteData: SiteData, _hash: string): SiteData {
    return Object.fromEntries(
        Object.entries(siteData).map(([name, file]) => [
            name,
            { ...file, isText: isTextFile(name), isMedia: isMediaFile(name) }
        ])
    );
}

export function fileFromBuffer(name: string, buffer: ArrayBuffer): SiteFile {
    return {
        content: buffer,
        type: getContentType(name),
        isText: isTextFile(name),
        isMedia: isMediaFile(name),
        size: buffer.byteLength
    };
}
