import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error';

export interface NotificationAction {
	label: string;
	run: () => void | Promise<void>;
	primary?: boolean;
}

export interface NotificationProgress {
	/** 0..1, or undefined for indeterminate progress. */
	fraction?: number;
	message?: string;
	cancellable: boolean;
}

export interface Notification {
	readonly id: number;
	severity: NotificationSeverity;
	title: string;
	message?: string;
	source?: string;
	actions: NotificationAction[];
	progress?: NotificationProgress;
	readonly createdAt: number;
	/** Visible as a toast (in addition to the notification center). */
	toast: boolean;
	read: boolean;
}

export interface NotifyOptions {
	severity?: NotificationSeverity;
	title: string;
	message?: string;
	source?: string;
	actions?: NotificationAction[];
	/** Toast lifetime in ms; 0 keeps it until dismissed. Defaults by severity. */
	timeout?: number;
	/** Already in the log, so that Output does not tell it twice. */
	logged?: boolean;
	/** Record in the notification center only. */
	silent?: boolean;
	/** Runs once when it is dismissed (also right after one of its actions). */
	onClose?: () => void;
}

export interface NotificationHandle {
	readonly id: number;
	update(patch: Partial<Pick<Notification, 'title' | 'message' | 'severity'>>): void;
	close(): void;
}

export interface ProgressReporter {
	report(update: { fraction?: number; message?: string }): void;
}

export interface ProgressOptions {
	title: string;
	source?: string;
	cancellable?: boolean;
	/** Notification shown after successful completion; omit for none. */
	successMessage?: string;
}

export class OperationCancelledError extends Error {
	constructor() {
		super('Operation cancelled');
		this.name = 'OperationCancelledError';
	}
}

const DEFAULT_TIMEOUTS: Record<NotificationSeverity, number> = {
	info: 5000,
	success: 4000,
	warning: 8000,
	error: 0
};
const MAX_HISTORY = 200;

/**
 * Shared notifications: transient toasts plus a notification center history.
 * `withProgress` wraps long-running work with progress reporting and
 * cooperative cancellation through an AbortSignal.
 */
export class NotificationService {
	#items: Notification[] = [];
	#nextId = 1;
	#timers = new Map<number, ReturnType<typeof setTimeout>>();
	#controllers = new Map<number, AbortController>();
	#closers = new Map<number, () => void>();
	#tracker = new ChangeTracker();
	#onDidAdd = new Emitter<Notification>();

	readonly onDidAdd = this.#onDidAdd.event;
	/** Gets every warning and error that is not in the log yet. */
	log?: (severity: 'warning' | 'error', text: string) => void;

	/** All notifications, newest first. */
	all(): readonly Notification[] {
		this.#tracker.track();
		return this.#items;
	}

	toasts(): Notification[] {
		this.#tracker.track();
		return this.#items.filter((n) => n.toast);
	}

	unreadCount(): number {
		this.#tracker.track();
		return this.#items.filter((n) => !n.read).length;
	}

	notify(options: NotifyOptions): NotificationHandle {
		const severity = options.severity ?? 'info';
		const notification: Notification = {
			id: this.#nextId++,
			severity,
			title: options.title,
			message: options.message,
			source: options.source,
			actions: options.actions ?? [],
			createdAt: Date.now(),
			toast: !options.silent,
			read: false
		};
		this.#items = [notification, ...this.#items].slice(0, MAX_HISTORY);
		if (options.onClose) this.#closers.set(notification.id, options.onClose);
		const timeout = options.timeout ?? DEFAULT_TIMEOUTS[severity];
		if (notification.toast && timeout > 0) this.#scheduleHide(notification.id, timeout);
		this.#changed();
		if ((severity === 'warning' || severity === 'error') && !options.logged) this.log?.(severity, options.message ? `${options.title}: ${options.message}` : options.title);
		this.#onDidAdd.fire(notification);
		return this.#handle(notification.id);
	}

	info(title: string, message?: string): NotificationHandle {
		return this.notify({ severity: 'info', title, message });
	}
	success(title: string, message?: string): NotificationHandle {
		return this.notify({ severity: 'success', title, message });
	}
	warn(title: string, message?: string): NotificationHandle {
		return this.notify({ severity: 'warning', title, message });
	}
	error(title: string, message?: string): NotificationHandle {
		return this.notify({ severity: 'error', title, message });
	}

	/**
	 * Runs a long operation with a progress notification. The task receives an
	 * AbortSignal; when the user cancels, the signal aborts and the promise
	 * rejects with OperationCancelledError (unless the task already finished).
	 */
	async withProgress<T>(
		options: ProgressOptions,
		task: (progress: ProgressReporter, signal: AbortSignal) => Promise<T>
	): Promise<T> {
		const controller = new AbortController();
		const handle = this.notify({ title: options.title, source: options.source, timeout: 0 });
		this.#mutate(handle.id, (n) => {
			n.progress = { cancellable: options.cancellable ?? false };
		});
		this.#controllers.set(handle.id, controller);

		const reporter: ProgressReporter = {
			report: (update) =>
				this.#mutate(handle.id, (n) => {
					if (!n.progress) return;
					n.progress = {
						...n.progress,
						fraction: update.fraction ?? n.progress.fraction,
						message: update.message ?? n.progress.message
					};
				})
		};

		try {
			const result = await Promise.race([
				task(reporter, controller.signal),
				new Promise<never>((_, reject) =>
					controller.signal.addEventListener('abort', () => reject(new OperationCancelledError()), { once: true })
				)
			]);
			handle.close();
			if (options.successMessage) this.success(options.successMessage);
			return result;
		} catch (error) {
			handle.close();
			throw error;
		} finally {
			this.#controllers.delete(handle.id);
		}
	}

	cancel(id: number): void {
		this.#controllers.get(id)?.abort();
	}

	/** Hides the toast but keeps the entry in the notification center. */
	hideToast(id: number): void {
		this.#clearTimer(id);
		this.#mutate(id, (n) => {
			n.toast = false;
		});
	}

	/** Removes the notification entirely. Running progress operations are cancelled. */
	dismiss(id: number): void {
		this.#controllers.get(id)?.abort();
		this.#clearTimer(id);
		const before = this.#items.length;
		this.#items = this.#items.filter((n) => n.id !== id);
		if (this.#items.length !== before) this.#changed();
		this.#closed([id]);
	}

	clearAll(): void {
		for (const n of this.#items) if (!n.progress) this.#clearTimer(n.id);
		const gone = this.#items.filter((n) => !n.progress).map((n) => n.id);
		this.#items = this.#items.filter((n) => n.progress);
		this.#changed();
		this.#closed(gone);
	}

	markAllRead(): void {
		if (!this.#items.some((n) => !n.read)) return;
		this.#items = this.#items.map((n) => (n.read ? n : { ...n, read: true }));
		this.#changed();
	}

	/** Pauses auto-hide while the user hovers a toast. */
	holdToast(id: number): void {
		this.#clearTimer(id);
	}

	releaseToast(id: number, delay = 3000): void {
		const n = this.#items.find((x) => x.id === id);
		if (n?.toast && !n.progress && n.severity !== 'error') this.#scheduleHide(id, delay);
	}

	#closed(ids: number[]): void {
		for (const id of ids) {
			const run = this.#closers.get(id);
			this.#closers.delete(id);
			run?.();
		}
	}

	#handle(id: number): NotificationHandle {
		return {
			id,
			update: (patch) => this.#mutate(id, (n) => Object.assign(n, patch)),
			close: () => this.dismiss(id)
		};
	}

	#mutate(id: number, fn: (n: Notification) => void): void {
		const index = this.#items.findIndex((n) => n.id === id);
		if (index < 0) return;
		const copy = { ...this.#items[index]! };
		fn(copy);
		// Not Array.with: older Android WebViews (before Chrome 110) lack it.
		const items = this.#items.slice();
		items[index] = copy;
		this.#items = items;
		this.#changed();
	}

	#scheduleHide(id: number, timeout: number): void {
		this.#clearTimer(id);
		this.#timers.set(
			id,
			setTimeout(() => this.hideToast(id), timeout)
		);
	}

	#clearTimer(id: number): void {
		const timer = this.#timers.get(id);
		if (timer) clearTimeout(timer);
		this.#timers.delete(id);
	}

	#changed(): void {
		this.#tracker.notify();
	}
}
