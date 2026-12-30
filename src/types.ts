import type { Torrent, TorrentFile } from 'webtorrent';

export interface SiteFile {
    content: ArrayBuffer | null;
    type: string;
    isText: boolean;
    isMedia: boolean;
    size: number;
}

export type SiteData = Record<string, SiteFile>;

export interface ActiveLoad {
    readonly generation: number;
    readonly hash: string;
    torrent: Torrent | null;
    processing: boolean;
    displayed: boolean;
}

export interface ResourceRequestMessage {
    type: 'RESOURCE_REQUEST';
    requestId: string;
    url: string;
    filePath: string;
    range: string | null;
    isNavigation: boolean;
}

export interface ResourceResponseRange {
    start: number;
    end: number;
    total: number;
}

export interface ResourceResponseMessage {
    type: 'RESOURCE_RESPONSE';
    requestId: string;
    url: string;
    data: ArrayBuffer | null;
    contentType: string;
    isNavigation: boolean;
    status: 200 | 206 | 404 | 416;
    range: ResourceResponseRange | null;
    totalSize: number;
}

export interface SiteReadyMessage {
    type: 'SITE_READY';
    hash: string;
    fileCount: number;
    fileList: string[];
}

export type WorkerMessage =
    | { type: 'SITE_READY'; hash: string; fileCount: number; fileList: string[] }
    | { type: 'SITE_UNLOADED' }
    | ResourceResponseMessage;

export interface PendingResource {
    resolve: (response: Response) => void;
    timeout: number;
    range: string | null;
    isNavigation: boolean;
}
