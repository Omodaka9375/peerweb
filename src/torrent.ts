import WebTorrent, { type Torrent, type TorrentFile, type TorrentOptions } from 'webtorrent';
import MemoryChunkStore from 'memory-chunk-store';
import { PeerWebCache } from './cache';
import { fileFromBuffer, sanitizeSite } from './html';
import type { ActiveLoad, SeededTorrent, SiteData } from './types';
import { calculateOptimalPieceLength, isValidTorrentHash, sanitizeHash } from './utils';
import { TRACKERS } from './config';

function filePath(file: TorrentFile): string {
    return (file.path || file.name).replaceAll('\\', '/');
}

function isIndexFile(file: TorrentFile): boolean {
    return filePath(file).toLowerCase().split('/').pop() === 'index.html';
}

export class TorrentManager {
    readonly client = new WebTorrent({ dht: false });
    private activeLoad: ActiveLoad | null = null;
    private generation = 0;

    constructor(
        private readonly cache: PeerWebCache,
        private readonly onProgress: (torrent: Torrent) => void,
        private readonly onDisplay: (siteData: SiteData, hash: string, fromCache: boolean) => void,
        private readonly onError: (message: string) => void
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

    private async processTorrent(load: ActiveLoad): Promise<void> {
        if (load.processing || this.activeLoad !== load || !load.torrent) return;
        const torrent = load.torrent;
        if (!torrent.files.some(isIndexFile)) {
            this.onError('This torrent does not contain an index.html file.');
            return;
        }
        load.processing = true;
        const files: SiteData = {};
        const failedFiles: string[] = [];
        for (const file of torrent.files) {
            if (this.activeLoad !== load) return;
            try {
                const buffer = await file.arrayBuffer();
                if (this.activeLoad !== load) return;
                const path = filePath(file);
                const segments = path.split('/');
                const relativePath =
                    segments.length > 1 && segments[0] === torrent.name
                        ? segments.slice(1).join('/') || segments.at(-1)!
                        : path;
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
            Object.values(safeFiles).every((file) => !file.isMedia) &&
            Object.values(safeFiles).reduce((sum, file) => sum + file.size, 0) <= 5 * 1024 * 1024;
        if (cacheable && this.activeLoad === load) await this.cache.set(load.hash, safeFiles);
        if (this.activeLoad !== load) return;
        load.displayed = true;
        this.onDisplay(safeFiles, load.hash, false);
        this.onProgress(torrent);
    }

    private async registerTorrent(hash: string): Promise<void> {
        const response = await fetch('/tracker/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hash })
        });
        if (!response.ok) throw new Error(`Could not register the torrent on the PeerWeb tracker (${response.status})`);
    }

    async seed(files: File[]): Promise<Torrent> {
        if (!files.length) throw new Error('Select website files first.');
        if (
            !files.some(
                (file) => file.name.toLowerCase().endsWith('/index.html') || file.name.toLowerCase() === 'index.html'
            )
        ) {
            throw new Error('The selected files must contain index.html.');
        }
        const input = await Promise.all(
            files.map(async (file) => {
                const data = new Uint8Array(await file.arrayBuffer()) as Uint8Array & { name: string };
                data.name = file.webkitRelativePath || file.name;
                return data;
            })
        );
        try {
            const payload = await Promise.all(
                files.map(async (file) => ({
                    name: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
                    data: Buffer.from(await file.arrayBuffer()).toString('base64')
                }))
            );
            const response = await fetch('/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ files: payload })
            });
            if (response.ok) {
                const result = (await response.json()) as SeededTorrent;
                return { infoHash: result.hash } as Torrent;
            }
        } catch {
            // Browser seeding below is the fallback when the VPS upload API is unavailable.
        }
        const totalSize = files.reduce((sum, file) => sum + file.size, 0);
        const options: TorrentOptions & { pieceLength: number } = {
            announce: [...TRACKERS],
            createdBy: 'PeerWeb',
            pieceLength: calculateOptimalPieceLength(totalSize)
        };
        return new Promise((resolve, reject) => {
            try {
                const torrent = this.client.seed(input, options, (ready) => {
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
