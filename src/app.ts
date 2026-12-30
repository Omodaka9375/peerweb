import './browser-globals';
import { PeerWebCache } from './cache';
import { renderSiteDocument } from './html';
import { SITE_PATH_PREFIX } from './config';
import { PeerWebLogger } from './logger';
import { TorrentManager } from './torrent';
import { ToastNotification } from './toast';
import type { ResourceRequestMessage, ResourceResponseMessage, SiteData } from './types';
import { formatBytes, isValidTorrentHash, sanitizeHash, torrentHashFromLocation } from './utils';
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
    private serviceWorkerRegistration: ServiceWorkerRegistration | null = null;

    constructor() {
        this.toast = new ToastNotification(byId('toast-container'));
        this.logger = new PeerWebLogger(optionalById('debug-content'));
        if (!('serviceWorker' in navigator)) {
            this.toast.warning('Service workers are unavailable. Open PeerWeb through localhost or HTTPS.');
        }
        this.torrents = new TorrentManager(
            this.cache,
            (torrent) => this.updateProgress(torrent),
            (siteData, hash, fromCache) => this.displaySite(siteData, hash, fromCache),
            (message) => this.showError(message)
        );
        this.logger.setDebug(new URLSearchParams(location.search).get('debug') === 'true');
        this.bindEvents();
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
        navigator.serviceWorker.addEventListener('message', (event) => {
            if (!event.source || !('url' in event.source) || typeof event.source.url !== 'string') return;
            if (new URL(event.source.url).origin !== location.origin || event.source.url.includes(SITE_PATH_PREFIX))
                return;
            const data = event.data as Partial<ResourceRequestMessage> | null;
            if (!data || data.type !== 'RESOURCE_REQUEST' || !data.requestId || !data.url || !data.filePath) return;
            this.handleResourceRequest(data as ResourceRequestMessage);
        });
    }

    private handleResourceRequest(request: ResourceRequestMessage): void {
        const file = this.currentSiteData?.[request.filePath];
        const responseData = file ? file.content.slice(0) : null;
        const message: ResourceResponseMessage = {
            type: 'RESOURCE_RESPONSE',
            requestId: request.requestId,
            url: request.url,
            data: responseData,
            contentType: file?.type ?? 'application/octet-stream',
            isNavigation: request.isNavigation
        };
        const worker = navigator.serviceWorker.controller ?? this.serviceWorkerRegistration?.active;
        if (!worker) return;
        if (responseData) worker.postMessage(message, [responseData]);
        else worker.postMessage(message);
    }

    private async loadSite(rawHash: string): Promise<void> {
        const hash = sanitizeHash(rawHash.trim());
        if (!isValidTorrentHash(rawHash.trim())) {
            this.toast.error('Enter a valid 40-character torrent info hash.');
            return;
        }
        if (!('serviceWorker' in navigator)) {
            this.toast.error('Service workers are unavailable. Open PeerWeb through localhost or HTTPS.');
            return;
        }
        setHidden('loading-overlay', false);
        await this.torrents.loadSite(hash);
    }

    private displaySite(siteData: SiteData, hash: string, fromCache: boolean): void {
        this.currentSiteData = siteData;
        setHidden('loading-overlay', true);
        setHidden('site-viewer', false);
        setHidden('main-content', true);
        const readyWorker = navigator.serviceWorker.controller ?? this.serviceWorkerRegistration?.active;
        readyWorker?.postMessage({
            type: 'SITE_READY',
            hash,
            fileCount: Object.keys(siteData).length,
            fileList: Object.keys(siteData)
        });
        const frame = byId<HTMLIFrameElement>('site-frame');
        frame.srcdoc = renderSiteDocument(siteData, hash);
        byId('cache-status').textContent = fromCache ? 'Cached site' : 'Downloaded site';
        byId('current-hash').textContent = hash.slice(0, 16);
    }

    private showMainContent(): void {
        setHidden('site-viewer', true);
        setHidden('main-content', false);
        byId<HTMLIFrameElement>('site-frame').src = 'about:blank';
        this.currentSiteData = null;
        const worker = navigator.serviceWorker.controller ?? this.serviceWorkerRegistration?.active;
        worker?.postMessage({ type: 'SITE_UNLOADED' });
        history.replaceState(null, '', location.pathname);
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
        byId('back-to-peerweb').addEventListener('click', () => this.showMainContent());
        byId('clear-cache').addEventListener('click', () => void this.clearCache());
        byId('create-torrent').addEventListener('click', () => setHidden('torrent-modal', false));
        byId('close-modal').addEventListener('click', () => setHidden('torrent-modal', true));
        byId('close-debug').addEventListener('click', () => {
            this.logger.setDebug(false);
            setHidden('debug-panel', true);
        });
        byId<HTMLInputElement>('file-input').addEventListener('change', (event) => {
            const input = event.currentTarget as HTMLInputElement;
            const files = Array.from(input.files ?? []);
            const list = byId('file-list');
            list.replaceChildren();
            for (const file of files) {
                const row = document.createElement('div');
                row.textContent = `${file.webkitRelativePath || file.name} (${formatBytes(file.size)})`;
                list.append(row);
            }
            byId<HTMLButtonElement>('create-torrent-btn').disabled = files.length === 0;
        });
        byId('create-torrent-btn').addEventListener('click', () => void this.createTorrent());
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
        byId('copy-link').addEventListener('click', () => void this.copyText(byId('result-url').textContent ?? ''));
        byId('copy-url').addEventListener('click', () => void this.copyText(byId('created-url').textContent ?? ''));
        byId('open-site').addEventListener('click', () => {
            const hash = byId('result-hash').textContent;
            if (hash) window.open(`${location.origin}/${hash}`, '_blank', 'noopener');
        });
    }

    private async seedFiles(files: File[]): Promise<void> {
        if (!files.length) return;
        setHidden('upload-progress', false);
        byId('upload-progress-text').textContent = 'Creating torrent...';
        try {
            const torrent = await this.torrents.seed(files);
            this.showTorrentResult(torrent, byId('result-hash'), byId('result-url'), byId('upload-result'));
            setHidden('upload-result', false);
        } catch (error) {
            this.toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setHidden('upload-progress', true);
        }
    }

    private async openTorrent(file: File): Promise<void> {
        try {
            const buffer = new Uint8Array(await file.arrayBuffer());
            const torrent = await new Promise<Torrent>((resolve, reject) => {
                this.torrents.client.add(buffer, (ready) => resolve(ready)).on('error', reject);
            });
            this.showTorrentResult(torrent, byId('result-hash'), byId('result-url'), byId('upload-result'));
            setHidden('upload-result', false);
        } catch (error) {
            this.toast.error(`Could not open torrent: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private async createTorrent(): Promise<void> {
        const input = byId<HTMLInputElement>('file-input');
        const files = Array.from(input.files ?? []);
        const button = byId<HTMLButtonElement>('create-torrent-btn');
        button.disabled = true;
        try {
            const torrent = await this.torrents.seed(files);
            this.showTorrentResult(torrent, byId('created-hash'), byId('created-url'), byId('torrent-result'));
            setHidden('torrent-result', false);
        } catch (error) {
            this.toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            button.disabled = false;
        }
    }

    private showTorrentResult(
        torrent: Torrent,
        hashElement: HTMLElement,
        urlElement: HTMLElement,
        result: HTMLElement
    ): void {
        hashElement.textContent = torrent.infoHash;
        urlElement.textContent = `${location.origin}/${torrent.infoHash}`;
        result.classList.remove('hidden');
        this.toast.success('Torrent created and seeding.');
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
        byId('loading-progress-text').textContent = `Downloading: ${progress}%`;
        byId('peer-stats').textContent = `Peers: ${torrent.numPeers} | ${formatBytes(torrent.downloaded)} downloaded`;
    }

    private showError(message: string): void {
        console.error('[PeerWeb]', message);
        this.toast.error(message);
        setHidden('loading-overlay', true);
    }
}

if (document.body) new PeerWeb();
