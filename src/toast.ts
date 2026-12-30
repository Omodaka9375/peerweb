export type ToastType = 'success' | 'error' | 'warning' | 'info';

export class ToastNotification {
    private readonly container: HTMLElement;
    private readonly toasts = new Map<number, HTMLElement>();
    private nextId = 0;

    constructor(container: HTMLElement) {
        this.container = container;
    }

    show(message: string, type: ToastType = 'info', title = '', duration = 5000): number {
        const id = ++this.nextId;
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

        const icon = document.createElement('span');
        icon.className = 'toast-icon';
        icon.textContent = ({ success: '✓', error: '×', warning: '!', info: 'i' } as Record<ToastType, string>)[type];
        icon.setAttribute('aria-hidden', 'true');

        const content = document.createElement('div');
        content.className = 'toast-content';
        const heading = document.createElement('div');
        heading.className = 'toast-title';
        heading.textContent = title || `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
        const body = document.createElement('div');
        body.className = 'toast-message';
        body.textContent = message;
        content.append(heading, body);

        const close = document.createElement('button');
        close.className = 'toast-close';
        close.type = 'button';
        close.setAttribute('aria-label', 'Close notification');
        close.textContent = '×';
        close.addEventListener('click', () => this.dismiss(id));
        toast.append(icon, content, close);
        this.container.append(toast);
        this.toasts.set(id, toast);

        if (duration > 0) window.setTimeout(() => this.dismiss(id), duration);
        return id;
    }

    dismiss(id: number): void {
        const toast = this.toasts.get(id);
        if (!toast) return;
        this.toasts.delete(id);
        toast.remove();
    }

    dismissAll(): void {
        for (const id of this.toasts.keys()) this.dismiss(id);
    }

    success(message: string, title = ''): number {
        return this.show(message, 'success', title);
    }
    error(message: string, title = ''): number {
        return this.show(message, 'error', title, 7000);
    }
    warning(message: string, title = ''): number {
        return this.show(message, 'warning', title, 6000);
    }
    info(message: string, title = ''): number {
        return this.show(message, 'info', title);
    }
}
