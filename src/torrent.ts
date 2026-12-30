import WebTorrent, { type Torrent, type TorrentFile, type TorrentOptions } from 'webtorrent';
import { PeerWebCache } from './cache';
import { fileFromBuffer, sanitizeSite } from './html';
import type { ActiveLoad, SiteData } from './types';
import {
    calculateOptimalPieceLength,
    formatBytes,
    getContentType,
    isLowMemoryDevice,
    isMediaFile,
    isTextFile,
    isValidTorrentHash,
    publishSizeIssue,
    sanitizeHash,
    shouldStreamFile
} from './utils';
import { PEERWEB_CONFIG, TRACKERS } from './config';

function filePath(file: TorrentFile): string {
    return (file.path || file.name).replaceAll('\\', '/');
}

function isIndexFile(file: TorrentFile): boolean {
    return filePath(file).toLowerCase().split('/').pop() === 'index.html';
}

export interface SeedProgress {
    phase: 'reading' | 'creating' | 'publishing';
    done: number;
    total: number;
}

export class TorrentManager {
    readonly client = new WebTorrent({ dht: false });
    private activeLoad: ActiveLoad | null = null;
    private generation = 0;
    private torrentFiles: Map<string, TorrentFile> | null = null;

    constructor(
        private readonly cache: PeerWebCache,
        private readonly onProgress: (torrent: Torrent) => void,
        private readonly onDisplay: (siteData: SiteData, hash: string, fromCache: boolean) => void,
        private readonly onError: (message: string) => void,
        private readonly onWarning: (message: string) => void
    ) {
        this.client.on('error', (error) => {
            if (error instanceof Error) this.onError(error.message);
        });
    }

    async loadSite(rawHash: string): Promise<void> {
        const hash = sanitizeHash(rawHash.trim());
        if (!isValidTorrentHash(rawHash.trim())) {
            this.onError('Invalid torrent hash. Use a 40-character hexadecimal info hash.');
            return;
        }
        const generation = ++this.generation;
        if (this.activeLoad?.torrent) await this.client.remove(this.activeLoad.torrent.infoHash).catch(() => undefined);
        this.torrentFiles = null;
        const cached = await this.cache.get(hash);
        if (generation !== this.generation) return;
        if (cached) {
            this.activeLoad = { generation, hash, torrent: null, processing: false, displayed: true };
            this.onDisplay(sanitizeSite(cached, hash), hash, true);
            return;
        }
        const magnetURI = `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(TRACKERS[0])}`;
        const torrent = this.client.add(magnetURI, { announce: [...TRACKERS] });
        const load: ActiveLoad = { generation, hash, torrent, processing: false, displayed: false };
        this.activeLoad = load;
        torrent.on('download', () => this.onProgress(torrent));
        torrent.on('upload', () => this.onProgress(torrent));
        torrent.on('metadata', () => {
            if (this.activeLoad !== load) return;
            if (!torrent.files.some(isIndexFile)) {
                this.onError('This torrent does not contain an index.html file.');
                return;
            }
            const limit = isLowMemoryDevice()
                ? PEERWEB_CONFIG.viewWarnBytesLowMemory
                : PEERWEB_CONFIG.viewWarnBytesDefault;
            if (torrent.length > limit) {
                this.onWarning(
                    `This site is ${formatBytes(torrent.length)}. It may run out of memory on this device; close other tabs if loading fails.`
                );
            }
            torrent.files.forEach((file: TorrentFile) => file.select());
            this.onProgress(torrent);
        });
        torrent.on('error', (error) => {
            if (this.activeLoad === load) this.onError(error instanceof Error ? error.message : String(error));
        });
        torrent.on('done', () => {
            if (this.activeLoad === load) void this.processTorrent(load);
        });
        this.onProgress(torrent);
    }

    async readRange(path: string, start: number, end: number): Promise<ArrayBuffer | null> {
        const file = this.torrentFiles?.get(path);
        if (!file) return null;
        const clampedStart = Math.max(0, start);
        const clampedEnd = Math.min(end, file.length - 1);
        if (clampedEnd < clampedStart) return null;
        try {
            return await file.arrayBuffer({ start: clampedStart, end: clampedEnd });
        } catch (error) {
            console.warn(`[PeerWeb] Could not read ${path}:`, error);
            return null;
        }
    }

    private async processTorrent(load: ActiveLoad): Promise<void> {
        if (load.processing || this.activeLoad !== load || !load.torrent) return;
        const torrent = load.torrent;
        if (!torrent.files.some(isIndexFile)) {
            this.onError('This torrent does not contain an index.html file.');
            return;
        }
        load.processing = true;
        const files: SiteData = {};
        const fileMap = new Map<string, TorrentFile>();
        const failedFiles: string[] = [];
        for (const file of torrent.files) {
            if (this.activeLoad !== load) return;
            const path = filePath(file);
            const segments = path.split('/');
            const relativePath =
                segments.length > 1 && segments[0] === torrent.name
                    ? segments.slice(1).join('/') || segments.at(-1)!
                    : path;
            if (shouldStreamFile(relativePath, file.length)) {
                files[relativePath] = {
                    content: null,
                    type: getContentType(relativePath),
                    isText: isTextFile(relativePath),
                    isMedia: isMediaFile(relativePath),
                    size: file.length
                };
                fileMap.set(relativePath, file);
                continue;
            }
            try {
                const buffer = await file.arrayBuffer();
                if (this.activeLoad !== load) return;
                files[relativePath] = fileFromBuffer(relativePath, buffer);
            } catch (error) {
                failedFiles.push(filePath(file));
                console.warn(`[PeerWeb] Could not process ${filePath(file)}:`, error);
            }
        }
        const indexWasRead = Object.keys(files).some((path) => path.toLowerCase().split('/').pop() === 'index.html');
        if (!indexWasRead) {
            load.processing = false;
            const detail = failedFiles.length ? ` Could not read ${failedFiles.join(', ')}.` : '';
            this.onError(`The site is incomplete. Try again while a seeding peer is online.${detail}`);
            return;
        }
        const safeFiles = sanitizeSite(files, load.hash);
        const cacheable =
            Object.values(safeFiles).every((file) => file.content !== null && !file.isMedia) &&
            Object.values(safeFiles).reduce((sum, file) => sum + file.size, 0) <= 5 * 1024 * 1024;
        if (cacheable && this.activeLoad === load) await this.cache.set(load.hash, safeFiles);
        if (this.activeLoad !== load) return;
        this.torrentFiles = fileMap.size > 0 ? fileMap : null;
        load.displayed = true;
        this.onDisplay(safeFiles, load.hash, false);
        this.onProgress(torrent);
        if (fileMap.size === 0) {
            load.torrent = null;
            void this.client.remove(torrent.infoHash).catch(() => undefined);
        }
    }

    private async registerTorrent(hash: string): Promise<void> {
        const response = await fetch('/tracker/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hash })
        });
        if (!response.ok) throw new Error(`Could not register the torrent on the PeerWeb tracker (${response.status})`);
    }

    async seed(files: File[], onProgress?: (progress: SeedProgress) => void): Promise<Torrent> {
        if (!files.length) throw new Error('Select website files first.');
        if (
            !files.some(
                (file) => file.name.toLowerCase().endsWith('/index.html') || file.name.toLowerCase() === 'index.html'
            )
        ) {
            throw new Error('The selected files must contain index.html.');
        }
        const totalSize = files.reduce((sum, file) => sum + file.size, 0);
        if (publishSizeIssue(totalSize) === 'too-large') {
            throw new Error(
                `This site is ${formatBytes(totalSize)}. PeerWeb can publish up to ${formatBytes(PEERWEB_CONFIG.publishMaxBytes)} in one site.`
            );
        }
        let read = 0;
        onProgress?.({ phase: 'reading', done: 0, total: files.length });
        const input = await Promise.all(
            files.map(async (file) => {
                const data = new Uint8Array(await file.arrayBuffer()) as Uint8Array & { name: string };
                data.name = file.webkitRelativePath || file.name;
                read += 1;
                onProgress?.({ phase: 'reading', done: read, total: files.length });
                return data;
            })
        );
        onProgress?.({ phase: 'creating', done: files.length, total: files.length });
        const options: TorrentOptions & { pieceLength: number } = {
            announce: [...TRACKERS],
            createdBy: 'PeerWeb',
            pieceLength: calculateOptimalPieceLength(totalSize)
        };
        return new Promise((resolve, reject) => {
            try {
                const torrent = this.client.seed(input, options, (ready) => {
                    onProgress?.({ phase: 'publishing', done: files.length, total: files.length });
                    void this.registerTorrent(ready.infoHash)
                        .then(() => resolve(ready))
                        .catch(reject);
                });
                torrent.on('error', (error) => reject(error instanceof Error ? error : new Error(String(error))));
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
}
