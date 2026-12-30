export const LOG_LEVELS = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
    none: 4
} as const;

export const PEERWEB_CONFIG = {
    earlyProcessThreshold: 0.95,
    essentialFilesThreshold: 0.8,
    fileProgressThresholdRegular: 0.8,
    fileProgressThresholdEssential: 0.9,
    fileProgressThresholdMedia: 0.7,
    processingTimeoutBase: 15_000,
    processingTimeoutPerMB: 2_000,
    processingTimeoutPerFile: 500,
    processingTimeoutMin: 15_000,
    processingTimeoutMax: 300_000,
    scriptLoadTimeout: 10_000,
    readyCheckInterval: 250,
    initDelay: 0,
    fileRetryDelay: 2_000,
    fileRetryTimeout: 15_000,
    cacheMaxAge: 7 * 24 * 60 * 60 * 1000,
    cacheMedia: false,
    pieceSize16MB: 16 * 1024 * 1024,
    pieceSize256MB: 256 * 1024 * 1024,
    pieceSize1GB: 1024 * 1024 * 1024,
    pieceSize16KB: 16 * 1024,
    pieceSize32KB: 32 * 1024,
    pieceSize256KB: 256 * 1024,
    pieceSize1MB: 1024 * 1024,
    maxRangeResponseBytes: 4 * 1024 * 1024,
    inlineFileLimitBytes: 2 * 1024 * 1024,
    publishWarnBytes: 50 * 1024 * 1024,
    publishMaxBytes: 512 * 1024 * 1024,
    viewWarnBytesLowMemory: 25 * 1024 * 1024,
    viewWarnBytesDefault: 200 * 1024 * 1024
} as const;

export const TRACKERS = ['wss://peerweb.network/tracker'] as const;

export const SITE_PATH_PREFIX = '/peerweb-site/';
