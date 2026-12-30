import { LOG_LEVELS } from './config';

export class PeerWebLogger {
    debugEnabled = false;
    private readonly production = location.hostname !== 'localhost' && !location.hostname.startsWith('127.');

    constructor(private readonly panel: HTMLElement | null) {}

    setDebug(enabled: boolean): void {
        this.debugEnabled = enabled;
        if (enabled) this.panel?.classList.remove('hidden');
        else this.panel?.classList.add('hidden');
    }

    log(message: unknown, level: keyof typeof LOG_LEVELS = 'debug'): void {
        const numericLevel = LOG_LEVELS[level];
        const minimum = this.production ? LOG_LEVELS.warn : LOG_LEVELS.debug;
        if (numericLevel < minimum) return;
        const prefix = `[PeerWeb:${level.toUpperCase()}]`;
        const text = String(message);
        if (level === 'error') console.error(prefix, text);
        else if (level === 'warn') console.warn(prefix, text);
        else if (level === 'info') console.info(prefix, text);
        else console.log(prefix, text);

        if (!this.debugEnabled || !this.panel) return;
        const row = document.createElement('div');
        row.className = numericLevel >= LOG_LEVELS.error ? 'error' : numericLevel >= LOG_LEVELS.warn ? 'warn' : '';
        row.textContent = `[${new Date().toLocaleTimeString()}] [${level.toUpperCase()}] ${text}`;
        this.panel.append(row);
        while (this.panel.childElementCount > 200) this.panel.firstElementChild?.remove();
        this.panel.scrollTop = this.panel.scrollHeight;
    }
}
