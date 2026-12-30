import { PEERWEB_CONFIG } from './config';
import type { SiteData } from './types';

interface CacheRecord {
    hash: string;
    data: SiteData;
    timestamp: number;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    });
}

export class PeerWebCache {
    private readonly dbName = 'PeerWebCache';
    private readonly storeName = 'sites';
    private dbPromise: Promise<IDBDatabase> | null = null;

    private openDB(): Promise<IDBDatabase> {
        this.dbPromise ??= new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(this.storeName)) {
                    const store = db.createObjectStore(this.storeName, { keyPath: 'hash' });
                    store.createIndex('timestamp', 'timestamp');
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
            request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'));
        });
        return this.dbPromise;
    }

    async set(hash: string, data: SiteData): Promise<void> {
        const db = await this.openDB();
        try {
            const transaction = db.transaction(this.storeName, 'readwrite');
            const done = transactionDone(transaction);
            transaction.objectStore(this.storeName).put({ hash, data, timestamp: Date.now() } satisfies CacheRecord);
            await done;
        } catch (error) {
            console.warn('[PeerWeb] Cache write failed:', error);
        }
    }

    async get(hash: string): Promise<SiteData | null> {
        try {
            const db = await this.openDB();
            const transaction = db.transaction(this.storeName, 'readonly');
            const record = await requestResult(
                transaction.objectStore(this.storeName).get(hash) as IDBRequest<CacheRecord | undefined>
            );
            if (!record || Date.now() - record.timestamp >= PEERWEB_CONFIG.cacheMaxAge) {
                if (record) await this.delete(hash);
                return null;
            }
            return record.data;
        } catch (error) {
            console.warn('[PeerWeb] Cache read failed:', error);
            return null;
        }
    }

    async delete(hash: string): Promise<void> {
        const db = await this.openDB();
        const transaction = db.transaction(this.storeName, 'readwrite');
        const done = transactionDone(transaction);
        transaction.objectStore(this.storeName).delete(hash);
        await done;
    }

    async clear(): Promise<void> {
        const db = await this.openDB();
        const transaction = db.transaction(this.storeName, 'readwrite');
        const done = transactionDone(transaction);
        transaction.objectStore(this.storeName).clear();
        await done;
    }
}
