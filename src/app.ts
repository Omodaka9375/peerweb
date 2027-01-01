import './browser-globals';
import { PeerWebCache } from './cache';
import { PEERWEB_CONFIG, SITE_PATH_PREFIX } from './config';
import { processHtmlForPeerWeb } from './html';
import { PeerWebLogger } from './logger';
import { TorrentManager } from './torrent';
import { ToastNotification } from './toast';
import type { ResourceRequestMessage, ResourceResponseMessage, SiteData } from './types';
import {
    hashFromUserInput,
    formatBytes,
    planRangeResponse,
    publishSizeIssue,
    siteDocumentCsp,
    siteFrameSandbox,
    torrentHashFromLocation
} from './utils';
import { qrSvg } from './qr';
import type { SeedProgress } from './torrent';
import type { Torrent } from 'webtorrent';

function byId<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing required element #${id}`);
    return element as T;
}

function optionalById<T extends HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
}

function setHidden(id: string, hidden: boolean): void {
    byId(id).classList.toggle('hidden', hidden);
}

class PeerWeb {
    private readonly cache = new PeerWebCache();
    private readonly toast: ToastNotification;
    private readonly logger: PeerWebLogger;
    private readonly torrents: TorrentManager;
    private currentSiteData: SiteData | null = null;
    private currentSiteHash = '';
    private currentSiteCsp: string | null = null;
    private serviceWorkerRegistration: ServiceWorkerRegistration | null = null;
    private pendingAck: { hash: string; resolve: () => void } | null = null;

    constructor() {
        this.toast = new ToastNotification(byId('toast-container'));
        this.logger = new PeerWebLogger(optionalById('debug-content'));
        if (!('serviceWorker' in navigator)) {
            this.toast.warning('Service workers are unavailable. Open PeerWeb through localhost or HTTPS.');
        }
        this.torrents = new TorrentManager(
            this.cache,
            (torrent) => this.updateProgress(torrent),
            (siteData, hash) => void this.displaySite(siteData, hash),
            (message) => this.showError(message),
            (message) => this.toast.warning(message)
        );
        this.logger.setDebug(new URLSearchParams(location.search).get('debug') === 'true');
        this.bindEvents();
        this.startPeerOrbit();
        if ('serviceWorker' in navigator) void this.initialize();
        else {
            const hash = torrentHashFromLocation(new URL(location.href));
            if (hash) void this.loadSite(hash);
        }
    }

    private async initialize(): Promise<void> {
        try {
            await this.registerServiceWorker();
            const hash = torrentHashFromLocation(new URL(location.href));
            if (hash) await this.loadSite(hash);
        } catch (error) {
            this.showError(error instanceof Error ? error.message : String(error));
        }
    }

    private async registerServiceWorker(): Promise<void> {
        if (!('serviceWorker' in navigator)) return;
        this.serviceWorkerRegistration = await navigator.serviceWorker.register('./peerweb-sw.js', { scope: './' });
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
            await new Promise<void>((resolve) => {
                const timer = window.setTimeout(resolve, 3000);
                navigator.serviceWorker.addEventListener('controllerchange', () => {
                    window.clearTimeout(timer);
                    resolve();
                });
            });
        }
        navigator.serviceWorker.addEventListener('message', (event) => {
            const data = event.data as {
                type?: string;
                hash?: string;
                requestId?: string;
                url?: string;
                filePath?: string;
                range?: string | null;
                isNavigation?: boolean;
            } | null;
            if (!data || typeof data !== 'object') return;
            if (data.type === 'SITE_READY_ACK') {
                if (data.hash && this.pendingAck?.hash === data.hash) {
                    this.pendingAck.resolve();
                    this.pendingAck = null;
                }
                return;
            }
            if (data.type !== 'RESOURCE_REQUEST' || !data.requestId || !data.url || !data.filePath) return;
            // Ignore anything posted by the sandboxed site frame itself; only the service worker asks for files.
            const source = event.source as { url?: unknown } | null;
            if (source && typeof source.url === 'string' && source.url.includes(SITE_PATH_PREFIX)) return;
            void this.handleResourceRequest({
                type: 'RESOURCE_REQUEST',
                requestId: data.requestId,
                url: data.url,
                filePath: data.filePath,
                range: data.range ?? null,
                isNavigation: data.isNavigation === true,
                hash: data.hash ?? ''
            });
        });
    }

    private async handleResourceRequest(request: ResourceRequestMessage): Promise<void> {
        const worker = navigator.serviceWorker.controller ?? this.serviceWorkerRegistration?.active;
        if (!worker) return;
        if (request.hash !== this.currentSiteHash) return;
        const file = this.currentSiteData?.[request.filePath];
        const base = {
            type: 'RESOURCE_RESPONSE' as const,
            requestId: request.requestId,
            url: request.url,
            contentType: file?.type ?? 'application/octet-stream',
            isNavigation: request.isNavigation,
            csp: this.currentSiteCsp,
            hash: request.hash
        };
        if (!file) {
            worker.postMessage({ ...base, data: null, status: 404, range: null, totalSize: 0 });
            return;
        }
        if (file.type === 'text/html') {
            const raw = file.content ?? (await this.torrents.readRange(request.filePath, 0, file.size - 1));
            if (!raw) {
                worker.postMessage({ ...base, data: null, status: 404, range: null, totalSize: 0 });
                return;
            }
            const processed = processHtmlForPeerWeb(
                new TextDecoder().decode(raw),
                request.filePath,
                this.currentSiteHash,
                { allowScripts: true }
            );
            const data = new TextEncoder().encode(processed).buffer as ArrayBuffer;
            const message: ResourceResponseMessage = {
                ...base,
                data,
                status: 200,
                range: null,
                totalSize: data.byteLength
            };
            worker.postMessage(message, [data]);
            return;
        }
        const totalSize = file.size;
        const plan = planRangeResponse(totalSize, request.range, PEERWEB_CONFIG.maxRangeResponseBytes);
        if (totalSize === 0) {
            const empty: ResourceResponseMessage = {
                ...base,
                data: new ArrayBuffer(0),
                status: 200,
                range: null,
                totalSize
            };
            worker.postMessage(empty);
            return;
        }
        if (plan === 'invalid') {
            worker.postMessage({ ...base, data: null, status: 416, range: null, totalSize });
            return;
        }
        let data: ArrayBuffer | null;
        if (file.content) {
            data = plan.end >= plan.start ? file.content.slice(plan.start, plan.end + 1) : null;
        } else {
            data = await this.torrents.readRange(request.filePath, plan.start, plan.end);
        }
        if (!data) {
            worker.postMessage({ ...base, data: null, status: 404, range: null, totalSize });
            return;
        }
        const message: ResourceResponseMessage = {
            ...base,
            data,
            status: plan.partial ? 206 : 200,
            range: plan.partial ? { start: plan.start, end: plan.end, total: totalSize } : null,
            totalSize
        };
        worker.postMessage(message, [data]);
    }

    private async loadSite(rawInput: string): Promise<void> {
        const hash = hashFromUserInput(rawInput);
        if (!hash) {
            this.toast.error('Enter a valid PeerWeb link or site code.');
            return;
        }
        if (!('serviceWorker' in navigator)) {
            this.toast.error('Service workers are unavailable. Open PeerWeb through localhost or HTTPS.');
            return;
        }
        setHidden('loading-overlay', false);
        await this.torrents.loadSite(hash);
    }

    private async displaySite(siteData: SiteData, hash: string): Promise<void> {
        this.currentSiteData = siteData;
        this.currentSiteHash = hash;
        this.currentSiteCsp = siteDocumentCsp(location.origin, true);
        setHidden('loading-overlay', true);
        setHidden('site-viewer', false);
        setHidden('main-content', true);
        const readyWorker = navigator.serviceWorker.controller ?? this.serviceWorkerRegistration?.active;
        const frame = byId<HTMLIFrameElement>('site-frame');
        if (readyWorker) frame.removeAttribute('sandbox');
        else frame.setAttribute('sandbox', siteFrameSandbox());
        frame.removeAttribute('srcdoc');
        byId('site-viewer').dataset.hash = hash;
        if (!readyWorker) {
            const index = Object.entries(siteData).find(([path]) => /(?:^|\/)index\.html?$/i.test(path));
            if (index?.[1].content) {
                frame.srcdoc = processHtmlForPeerWeb(new TextDecoder().decode(index[1].content), index[0], hash, {
                    allowScripts: true
                });
            }
            return;
        }
        const indexEntry = Object.entries(siteData).find(([path]) => /(?:^|\/)index\.html?$/i.test(path));
        const indexUrl = `${location.origin}${SITE_PATH_PREFIX}${hash}/${indexEntry ? indexEntry[0] : 'index.html'}`;
        const ack = new Promise<void>((resolve) => {
            const timer = window.setTimeout(() => {
                if (this.pendingAck?.hash === hash) this.pendingAck = null;
                resolve();
            }, 1500);
            this.pendingAck = {
                hash,
                resolve: () => {
                    window.clearTimeout(timer);
                    resolve();
                }
            };
        });
        readyWorker.postMessage({
            type: 'SITE_READY',
            hash,
            fileCount: Object.keys(siteData).length,
            fileList: Object.keys(siteData),
            allowScripts: true,
            csp: this.currentSiteCsp
        });
        await ack;
        if (this.currentSiteHash !== hash) return;
        frame.src = indexUrl;
    }

    private startPeerOrbit(): void {
        const visual = document.querySelector<HTMLElement>('.hero-visual');
        const peers = Array.from(document.querySelectorAll<HTMLElement>('.hero-visual .peer-node'));
        if (!visual || peers.length === 0) return;
        visual.classList.add('orbit-active');
        const ringSelectors = ['.orbit-one', '.orbit-two', '.connection-line'];
        const orbits = [
            { periodMs: 22000, phase: 0.85 },
            { periodMs: 26000, phase: 0.32 },
            { periodMs: 30000, phase: 0.58 }
        ];
        const rings = ringSelectors.map((selector) => document.querySelector<HTMLElement>(`.hero-visual ${selector}`));
        const frame = (now: number): void => {
            const bounds = visual.getBoundingClientRect();
            peers.forEach((peer, index) => {
                const orbit = orbits[index];
                if (!orbit) return;
                const ring = rings[index]?.getBoundingClientRect();
                const centerX = ring ? ring.left + ring.width / 2 - bounds.left : bounds.width / 2;
                const centerY = ring ? ring.top + ring.height / 2 - bounds.top : bounds.height / 2;
                const halfWidth = peer.offsetWidth / 2 + 4;
                const halfHeight = peer.offsetHeight / 2 + 4;
                const maxX = Math.max(bounds.width / 2 - halfWidth, 0);
                const maxY = Math.max(bounds.height / 2 - halfHeight, 0);
                const radiusX = Math.min(ring ? ring.width / 2 : bounds.width * 0.38, maxX);
                const radiusY = Math.min(ring ? ring.height / 2 : bounds.height * 0.3, maxY);
                const angle = (now / orbit.periodMs + orbit.phase) * Math.PI * 2;
                const x = centerX + Math.cos(angle) * radiusX - peer.offsetWidth / 2;
                const y = centerY + Math.sin(angle) * radiusY - peer.offsetHeight / 2;
                peer.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
            });
            window.requestAnimationFrame(frame);
        };
        window.requestAnimationFrame(frame);
    }

    private bindEvents(): void {
        byId('load-site').addEventListener('click', () => {
            const input = byId<HTMLInputElement>('hash-input');
            if (input.value.trim()) void this.loadSite(input.value);
        });
        byId<HTMLInputElement>('hash-input').addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && byId<HTMLInputElement>('hash-input').value.trim()) {
                void this.loadSite(byId<HTMLInputElement>('hash-input').value);
            }
        });
        byId('clear-cache').addEventListener('click', () => void this.clearCache());
        byId('close-debug').addEventListener('click', () => {
            this.logger.setDebug(false);
            setHidden('debug-panel', true);
        });
        byId<HTMLInputElement>('folder-input').addEventListener('change', (event) => {
            const input = event.currentTarget as HTMLInputElement;
            void this.seedFiles(Array.from(input.files ?? []));
            input.value = '';
        });
        byId('select-folder').addEventListener('click', () => byId<HTMLInputElement>('folder-input').click());
        byId('drop-zone').addEventListener('dragover', (event) => event.preventDefault());
        byId('drop-zone').addEventListener('drop', (event) => {
            event.preventDefault();
            const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
            const torrentFile = files.find((file) => file.name.toLowerCase().endsWith('.torrent'));
            if (torrentFile) void this.openTorrent(torrentFile);
            else void this.seedFiles(files);
        });
        byId('copy-link').addEventListener(
            'click',
            () => void this.copyText(byId<HTMLInputElement>('result-url').value)
        );
        byId('open-site').addEventListener('click', () => {
            const hash = byId('result-hash').textContent;
            if (hash) window.open(`${location.origin}/${hash}`, '_blank', 'noopener');
        });
    }

    private async seedFiles(files: File[]): Promise<void> {
        if (!files.length) return;
        const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
        if (publishSizeIssue(totalBytes) === 'warn') {
            this.toast.warning(
                `This site is ${formatBytes(totalBytes)}. Visitors on phones may run out of memory loading sites this large.`
            );
        }
        setHidden('upload-result', true);
        setHidden('upload-progress', false);
        this.updateSeedProgress({ phase: 'reading', done: 0, total: files.length });
        try {
            const torrent = await this.torrents.seed(files, (progress) => this.updateSeedProgress(progress));
            this.showTorrentResult(torrent);
            setHidden('upload-result', false);
            byId('upload-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (error) {
            this.toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setHidden('upload-progress', true);
        }
    }

    private updateSeedProgress(progress: SeedProgress): void {
        const bar = byId('upload-progress-bar');
        const text = byId('upload-progress-text');
        bar.classList.toggle('indeterminate', progress.phase !== 'reading');
        if (progress.phase === 'reading') {
            const percent = progress.total ? Math.round((progress.done / progress.total) * 40) : 0;
            bar.style.width = `${percent}%`;
            text.textContent = `Reading files ${progress.done}/${progress.total}...`;
        } else {
            bar.style.width = '';
            text.textContent =
                progress.phase === 'creating' ? 'Building torrent from your files...' : 'Publishing your link...';
        }
    }

    private async openTorrent(file: File): Promise<void> {
        try {
            const buffer = new Uint8Array(await file.arrayBuffer());
            const torrent = await new Promise<Torrent>((resolve, reject) => {
                this.torrents.client.add(buffer, (ready) => resolve(ready)).on('error', reject);
            });
            this.showTorrentResult(torrent);
            setHidden('upload-result', false);
        } catch (error) {
            this.toast.error(`Could not open torrent: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private showTorrentResult(torrent: Torrent): void {
        const shareUrl = `${location.origin}/${torrent.infoHash}`;
        byId('result-hash').textContent = torrent.infoHash;
        byId<HTMLInputElement>('result-url').value = shareUrl;
        this.renderQr(shareUrl);
        this.toast.success('Your site is live. Share the link or QR code.');
    }

    private renderQr(text: string): void {
        const target = byId('qr-code');
        target.replaceChildren();
        const parsed = new DOMParser().parseFromString(qrSvg(text), 'image/svg+xml');
        const svg = parsed.documentElement;
        if (svg.nodeName.toLowerCase() !== 'svg') return;
        target.append(document.importNode(svg, true));
    }

    private async copyText(text: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(text);
            this.toast.success('Link copied.');
        } catch {
            this.toast.error('Clipboard access was denied.');
        }
    }

    private async clearCache(): Promise<void> {
        try {
            await this.cache.clear();
            this.toast.success('Cached sites removed.');
        } catch (error) {
            this.toast.error(error instanceof Error ? error.message : String(error));
        }
    }

    private updateProgress(torrent: Torrent): void {
        const progress = Math.round(torrent.progress * 100);
        byId<HTMLElement>('loading-progress-bar').style.width = `${progress}%`;
    }

    private showError(message: string): void {
        console.error('[PeerWeb]', message);
        this.toast.error(message);
        setHidden('loading-overlay', true);
    }
}

if (document.body) new PeerWeb();
