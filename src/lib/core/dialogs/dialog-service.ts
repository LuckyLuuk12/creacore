import { ChangeTracker } from '../events/reactive';

export interface DialogButton<T extends string = string> {
	id: T;
	label: string;
	kind?: 'primary' | 'secondary' | 'danger';
}

export interface ConfirmOptions<T extends string> {
	title: string;
	message?: string;
	buttons: DialogButton<T>[];
	/** Returned when the dialog is dismissed (Escape / outside click). */
	cancelId: T;
}

export interface PromptOptions {
	title: string;
	message?: string;
	placeholder?: string;
	value?: string;
	okLabel?: string;
	/** Mask the input, for secrets such as access tokens. */
	password?: boolean;
	/** Returns an error message for invalid input. */
	validate?: (value: string) => string | undefined;
}

export type DialogRequest =
	| ({ kind: 'confirm'; resolve: (id: string) => void } & ConfirmOptions<string>)
	| ({ kind: 'prompt'; resolve: (value: string | undefined) => void } & PromptOptions);

/**
 * Modal dialogs as promises. Services ask for a decision without knowing how
 * it is rendered; the shell renders the current request. Requests are queued
 * so concurrent callers never overwrite each other.
 */
export class DialogService {
	#queue: DialogRequest[] = [];
	#tracker = new ChangeTracker();

	/** The dialog currently shown, if any. */
	get current(): DialogRequest | undefined {
		this.#tracker.track();
		return this.#queue[0];
	}

	confirm<T extends string>(options: ConfirmOptions<T>): Promise<T> {
		return new Promise<T>((resolve) => {
			this.#enqueue({ ...options, kind: 'confirm', resolve: resolve as (id: string) => void });
		});
	}

	prompt(options: PromptOptions): Promise<string | undefined> {
		return new Promise((resolve) => {
			this.#enqueue({ ...options, kind: 'prompt', resolve });
		});
	}

	/** Called by the renderer once the user has decided. */
	complete(request: DialogRequest, result: string | undefined): void {
		if (this.#queue[0] !== request) return;
		this.#queue = this.#queue.slice(1);
		this.#tracker.notify();
		if (request.kind === 'confirm') request.resolve(result ?? request.cancelId);
		else request.resolve(result);
	}

	#enqueue(request: DialogRequest): void {
		this.#queue = [...this.#queue, request];
		this.#tracker.notify();
	}
}
