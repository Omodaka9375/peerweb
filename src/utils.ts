import { PEERWEB_CONFIG } from './config';

const MEDIA_EXTENSIONS = [
    '.mp4',
    '.webm',
    '.avi',
    '.mov',
    '.wmv',
    '.flv',
    '.mkv',
    '.mp3',
    '.wav',
    '.ogg',
    '.aac',
    '.flac',
    '.m4a',
    '.gif'
] as const;

const TEXT_EXTENSIONS = ['.html', '.htm', '.css', '.js', '.mjs', '.json', '.txt', '.md', '.xml', '.svg'];

const MIME_TYPES: Record<string, string> = {
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    json: 'application/json',
    xml: 'application/xml',
    txt: 'text/plain',
    md: 'text/markdown',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    eot: 'application/vnd.ms-fontobject',
    mp4: 'video/mp4',
    webm: 'video/webm',
    avi: 'video/x-msvideo',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    aac: 'audio/aac',
    flac: 'audio/flac',
    m4a: 'audio/mp4'
};

export function sanitizeHash(hash: string): string {
    return hash.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
}

export function isValidTorrentHash(hash: string): boolean {
    return /^[a-f0-9]{40}$/i.test(hash.trim());
}

export function torrentHashFromLocation(url: URL): string {
    const queryHash = url.searchParams.get('orc') ?? '';
    if (isValidTorrentHash(queryHash)) return queryHash.toLowerCase();
    const pathHash = url.pathname.split('/').filter(Boolean).at(-1) ?? '';
    return isValidTorrentHash(pathHash) ? pathHash.toLowerCase() : '';
}

export function hashFromUserInput(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (isValidTorrentHash(trimmed)) return trimmed.toLowerCase();
    try {
        const fromUrl = torrentHashFromLocation(new URL(trimmed));
        if (fromUrl) return fromUrl;
    } catch {
        // Not an absolute URL. Fall through to the pattern checks.
    }
    const queryMatch = /[?&]orc=([a-f0-9]{40})/i.exec(trimmed);
    if (queryMatch?.[1]) return queryMatch[1].toLowerCase();
    const embedded = /(?:^|[^a-z0-9])([a-f0-9]{40})(?:$|[^a-z0-9])/i.exec(trimmed);
    if (embedded?.[1]) return embedded[1].toLowerCase();
    const stripped = sanitizeHash(trimmed);
    return isValidTorrentHash(stripped) ? stripped : '';
}

export function getContentType(filename: string): string {
    const extension = filename.split('.').pop()?.toLowerCase() ?? '';
    return MIME_TYPES[extension] ?? 'application/octet-stream';
}

export function isMediaFile(filename: string): boolean {
    const lower = filename.toLowerCase();
    return MEDIA_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function isTextFile(filename: string): boolean {
    const lower = filename.toLowerCase();
    return TEXT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

export function normalizeRequestedPath(path: string): string {
    const segments: string[] = [];
    for (const segment of path.replaceAll('\\', '/').split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') segments.pop();
        else segments.push(segment);
    }
    return segments.join('/');
}

export function resolveParentPath(basePath: string, relativePath: string): string {
    const baseParts = basePath.split('/').filter(Boolean);
    for (const part of relativePath.split('/')) {
        if (part === '..') baseParts.pop();
        else if (part !== '.') baseParts.push(part);
    }
    return baseParts.join('/');
}

export function virtualResourceUrl(
    originalUrl: string,
    basePath: string,
    hash: string,
    indexBasePath = ''
): string | null {
    let cleanUrl = (originalUrl.split('?')[0] ?? '').split('#')[0] ?? '';
    if (cleanUrl.startsWith('./')) cleanUrl = cleanUrl.slice(2);
    let path: string;
    if (cleanUrl.startsWith('../')) path = resolveParentPath(basePath || indexBasePath, cleanUrl);
    else if (!cleanUrl.startsWith('/')) path = `${basePath}${cleanUrl}`;
    else path = cleanUrl.slice(1);
    path = normalizeRequestedPath(path);
    if (!path) return null;
    return `/peerweb-site/${hash}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export function parseByteRange(
    rangeHeader: string | null,
    fileSize: number
): { start: number; end: number } | null | 'invalid' {
    if (!rangeHeader) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || fileSize <= 0 || (!match[1] && !match[2])) return 'invalid';
    let start: number;
    let end: number;
    if (!match[1]) {
        const suffixLength = Number(match[2]);
        if (suffixLength <= 0) return 'invalid';
        start = Math.max(fileSize - suffixLength, 0);
        end = fileSize - 1;
    } else {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : fileSize - 1;
        if (start >= fileSize || end < start) return 'invalid';
        end = Math.min(end, fileSize - 1);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return 'invalid';
    return { start, end };
}

export function calculateProcessingTimeout(torrent: { length: number; files: unknown[] }): number {
    const sizeMB = torrent.length / (1024 * 1024);
    const timeout =
        PEERWEB_CONFIG.processingTimeoutBase +
        sizeMB * PEERWEB_CONFIG.processingTimeoutPerMB +
        torrent.files.length * PEERWEB_CONFIG.processingTimeoutPerFile;
    return Math.floor(
        Math.min(PEERWEB_CONFIG.processingTimeoutMax, Math.max(PEERWEB_CONFIG.processingTimeoutMin, timeout))
    );
}

export function calculateOptimalPieceLength(totalSize: number): number {
    if (totalSize < PEERWEB_CONFIG.pieceSize16MB) return PEERWEB_CONFIG.pieceSize16KB;
    if (totalSize < PEERWEB_CONFIG.pieceSize256MB) return PEERWEB_CONFIG.pieceSize32KB;
    if (totalSize < PEERWEB_CONFIG.pieceSize1GB) return PEERWEB_CONFIG.pieceSize256KB;
    return PEERWEB_CONFIG.pieceSize1MB;
}

export interface RangeResponsePlan {
    start: number;
    end: number;
    partial: boolean;
}

export function planRangeResponse(
    totalSize: number,
    rangeHeader: string | null,
    maxBytes: number
): RangeResponsePlan | 'invalid' {
    const parsed = parseByteRange(rangeHeader, totalSize);
    if (parsed === 'invalid') return 'invalid';
    if (!parsed) return { start: 0, end: totalSize - 1, partial: false };
    const cappedEnd = Math.min(parsed.end, parsed.start + maxBytes - 1);
    return { start: parsed.start, end: Math.min(cappedEnd, totalSize - 1), partial: true };
}

export function siteDocumentCsp(origin: string, allowScripts: boolean): string {
    if (allowScripts) {
        return [
            "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'",
            "script-src * 'unsafe-inline' 'unsafe-eval' data: blob:",
            "style-src * 'unsafe-inline' data: blob:",
            'img-src * data: blob:',
            'media-src * data: blob:',
            'font-src * data:',
            'connect-src * data: blob: ws: wss:',
            "object-src 'none'",
            "frame-src 'none'",
            "form-action 'none'",
            "base-uri 'none'"
        ].join('; ');
    }
    return [
        `default-src ${origin} data: blob:`,
        "script-src 'none'",
        `style-src ${origin} 'unsafe-inline'`,
        `img-src ${origin} data: blob:`,
        `media-src ${origin} blob:`,
        `font-src ${origin} data:`,
        `connect-src ${origin}`,
        "object-src 'none'",
        "frame-src 'none'",
        "base-uri 'self'"
    ].join('; ');
}

export function siteFrameSandbox(userAgent?: string): string {
    const agent = userAgent ?? (typeof navigator === 'undefined' ? '' : (navigator.userAgent ?? ''));
    // Chromium routes requests from an opaque-origin (sandboxed) frame through the
    // service worker, so the site keeps its own sandboxed origin there. Firefox and
    // WebKit follow the spec instead and never intercept opaque-origin requests, so a
    // sandboxed site cannot load any of its files. Those browsers keep the sandbox
    // but add allow-same-origin so the site can still load from the worker.
    const chromium = /\b(?:Chrome|Chromium|CriOS)\//.test(agent);
    return chromium
        ? 'allow-forms allow-popups allow-scripts'
        : 'allow-forms allow-popups allow-scripts allow-same-origin';
}

export function shouldStreamFile(filename: string, size: number): boolean {
    if (isMediaFile(filename)) return true;
    const base = filename.toLowerCase().split('/').pop() ?? '';
    if (base === 'index.html' || base === 'index.htm') return false;
    return size > PEERWEB_CONFIG.inlineFileLimitBytes;
}

export function publishSizeIssue(totalBytes: number): 'ok' | 'warn' | 'too-large' {
    if (totalBytes > PEERWEB_CONFIG.publishMaxBytes) return 'too-large';
    if (totalBytes > PEERWEB_CONFIG.publishWarnBytes) return 'warn';
    return 'ok';
}

export function isLowMemoryDevice(
    environment: { deviceMemory?: number | undefined; userAgent?: string | undefined } = {}
): boolean {
    const userAgent = environment.userAgent ?? (typeof navigator === 'undefined' ? '' : (navigator.userAgent ?? ''));
    if (/iP(hone|ad|od)/i.test(userAgent)) return true;
    const deviceMemory =
        environment.deviceMemory ??
        (typeof navigator === 'undefined'
            ? undefined
            : (navigator as Navigator & { deviceMemory?: number }).deviceMemory);
    return typeof deviceMemory === 'number' && deviceMemory <= 4;
}
