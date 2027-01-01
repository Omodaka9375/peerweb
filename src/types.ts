import type { Torrent } from 'webtorrent';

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
    hash: string;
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
    csp: string | null;
    hash: string;
}

export interface SiteReadyMessage {
    type: 'SITE_READY';
    hash: string;
    fileCount: number;
    fileList: string[];
    allowScripts: boolean;
    csp: string;
}

export interface SiteReadyAckMessage {
    type: 'SITE_READY_ACK';
    hash: string;
}

export type WorkerMessage =
    | SiteReadyMessage
    | { type: 'SITE_UNLOADED' }
    | ResourceResponseMessage
    | SiteReadyAckMessage;

export interface PendingResource {
    clientId: string;
    hash: string;
    resolve: (response: Response) => void;
    timeout: number;
    range: string | null;
    isNavigation: boolean;
}

export interface SiteClientState {
    hash: string;
    files: Set<string>;
    csp: string;
}
