/// <reference lib="webworker" />

import type {
    PendingResource,
    ResourceRequestMessage,
    ResourceResponseMessage,
    SiteReadyAckMessage,
    WorkerMessage
} from './types';

declare const self: ServiceWorkerGlobalScope;

const SITE_PATH_PREFIX = '/peerweb-site/';
const pendingRequests = new Map<string, PendingResource>();
let currentSiteHash: string | null = null;
let currentSiteFiles = new Set<string>();
let currentSiteCsp: string | null = null;

function textResponse(message: string, status: number): Response {
    return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function parseRange(rangeHeader: string | null, fileSize: number): { start: number; end: number } | null | 'invalid' {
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

function baseHeaders(contentType: string): Headers {
    return new Headers({
        'Content-Type': contentType || 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff'
    });
}

function responseForMessage(message: ResourceResponseMessage, rangeHeader: string | null): Response {
    const headers = baseHeaders(message.contentType);
    if (message.csp && message.contentType.startsWith('text/html')) {
        headers.set('Content-Security-Policy', message.csp);
    }
    if (message.status === 416) {
        headers.set('Content-Range', `bytes */${message.totalSize}`);
        return new Response(null, { status: 416, headers });
    }
    if (message.status === 404 || !message.data || message.data.byteLength === 0) {
        return textResponse('Not found', 404);
    }
    if (message.status === 206 && message.range) {
        const { start, end, total } = message.range;
        headers.set('Content-Length', String(message.data.byteLength));
        headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
        return new Response(message.data, { status: 206, headers });
    }
    if (rangeHeader) {
        const parsed = parseRange(rangeHeader, message.data.byteLength);
        if (parsed === 'invalid') {
            headers.set('Content-Range', `bytes */${message.data.byteLength}`);
            return new Response(null, { status: 416, headers });
        }
        if (parsed) {
            const chunk = new Uint8Array(message.data, parsed.start, parsed.end - parsed.start + 1);
            headers.set('Content-Length', String(chunk.byteLength));
            headers.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${message.data.byteLength}`);
            return new Response(chunk, { status: 206, headers });
        }
    }
    headers.set('Content-Length', String(message.data.byteLength));
    return new Response(message.data, { status: 200, headers });
}

function normalizeFilePath(filePath: string): string {
    if (!filePath || filePath.endsWith('/')) return `${filePath}index.html`;
    if (currentSiteFiles.has(filePath)) return filePath;
    if (!filePath.includes('.')) {
        if (currentSiteFiles.has(`${filePath}.html`)) return `${filePath}.html`;
        return `${filePath}/index.html`;
    }
    return filePath;
}

async function requestResource(request: Request, filePath: string): Promise<Response> {
    const requestId = crypto.randomUUID();
    const isNavigation = request.mode === 'navigate';
    const range = request.headers.get('Range');
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mainClient = clients.find((client) => !client.url.includes(SITE_PATH_PREFIX));
    if (!mainClient) return isNavigation ? textResponse('PeerWeb is not open', 503) : textResponse('Not found', 404);

    return new Promise<Response>((resolve) => {
        const timeout = self.setTimeout(() => {
            if (!pendingRequests.delete(requestId)) return;
            resolve(isNavigation ? textResponse('Site is still loading', 503) : textResponse('Not found', 404));
        }, 15_000);
        pendingRequests.set(requestId, {
            resolve: (response) => {
                self.clearTimeout(timeout);
                resolve(response);
            },
            timeout,
            range,
            isNavigation
        });
        const message: ResourceRequestMessage = {
            type: 'RESOURCE_REQUEST',
            requestId,
            url: request.url,
            filePath,
            range,
            isNavigation
        };
        mainClient.postMessage(message);
    });
}

async function handlePeerWebRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathParts = url.pathname.split('/').filter(Boolean);
    if (pathParts.length < 2 || pathParts[0] !== 'peerweb-site') return textResponse('Invalid PeerWeb URL', 400);
    const hash = pathParts[1];
    if (hash !== currentSiteHash) return textResponse('Site not loaded', 404);
    let filePath = pathParts.slice(2).join('/');
    try {
        filePath = decodeURIComponent(filePath);
    } catch {
        return textResponse('Invalid path', 400);
    }
    if (filePath.split('/').includes('..')) return textResponse('Invalid path', 400);
    filePath = normalizeFilePath(filePath || 'index.html');
    return requestResource(request, filePath);
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || !url.pathname.startsWith(SITE_PATH_PREFIX)) return;
    event.respondWith(handlePeerWebRequest(event.request));
});

self.addEventListener('message', (event) => {
    if (
        !event.source ||
        !('url' in event.source) ||
        typeof event.source.url !== 'string' ||
        event.source.url.includes(SITE_PATH_PREFIX)
    )
        return;
    const message = event.data as WorkerMessage;
    switch (message.type) {
        case 'SITE_READY':
            currentSiteHash = message.hash;
            currentSiteFiles = new Set(message.fileList);
            currentSiteCsp = message.csp;
            if ('postMessage' in event.source) {
                const ack: SiteReadyAckMessage = { type: 'SITE_READY_ACK', hash: message.hash };
                event.source.postMessage(ack);
            }
            break;
        case 'SITE_UNLOADED':
            currentSiteHash = null;
            currentSiteCsp = null;
            currentSiteFiles.clear();
            for (const [id, pending] of pendingRequests) {
                pending.resolve(textResponse('Site unloaded', 404));
                pendingRequests.delete(id);
            }
            break;
        case 'SITE_READY_ACK':
            break;
        case 'RESOURCE_RESPONSE': {
            const pending = pendingRequests.get(message.requestId);
            if (!pending) break;
            pendingRequests.delete(message.requestId);
            pending.resolve(responseForMessage(message, pending.range));
            break;
        }
    }
});

self.addEventListener('install', (event) => {
    void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
    void self.clients.claim();
});
