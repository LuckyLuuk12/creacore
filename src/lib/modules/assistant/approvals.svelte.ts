import type { Application } from '#lib/app/application.svelte.ts';
import { Refused, type Request } from './tools/tool';

/** Something that waits for the person. */
export interface Waiting extends Request {
	id: number;
	/** The chat, or the program outside. */
	source: string;
	/** Name of the program outside; undefined for the chat. */
	from?: string;
	answer(yes: boolean, reason?: string): void;
}

/** The one place where a person says yes or no to what an AI wants to do. */
export class Approvals {
	waiting = $state.raw<readonly Waiting[]>([]);
	/** Sources whose edits are accepted by themselves until the app closes. */
	trusted = $state.raw<ReadonlySet<string>>(new Set());
	#next = 0;

	constructor(
		private readonly app: Application,
		/** Something new waits. */
		private readonly onAsk: (waiting: Waiting) => void
	) {}

	ask(source: string, from: string | undefined, request: Request, signal: AbortSignal): Promise<void> {
		if (signal.aborted) return Promise.reject(new Refused());
		// The setting is about the chat: programs outside are only trusted one by one.
		const freely = this.trusted.has(source) || (!from && this.app.settings.get('assistant.acceptEdits'));
		if (freely && !request.always && request.proposal.kind !== 'command') return Promise.resolve();
		return new Promise((resolve, reject) => {
			const done = (act: () => void) => () => {
				signal.removeEventListener('abort', gone);
				this.waiting = this.waiting.filter((w) => w !== waiting);
				act();
			};
			const gone = done(() => reject(new Refused()));
			const waiting: Waiting = { ...request, id: ++this.#next, source, from, answer: (yes, reason) => done(() => (yes ? resolve() : reject(new Refused(reason?.trim() || undefined))))() };
			signal.addEventListener('abort', gone, { once: true });
			this.waiting = [...this.waiting, waiting];
			this.onAsk(waiting);
		});
	}

	/** Accepts the edits of this source from now on, also those that wait. */
	trust(source: string): void {
		this.trusted = new Set([...this.trusted, source]);
		for (const w of this.waiting) if (w.source === source && !w.always && w.proposal.kind !== 'command') w.answer(true);
	}

	distrust(source: string): void {
		this.trusted = new Set([...this.trusted].filter((s) => s !== source));
	}

	/** Everything that waits is refused. */
	clear(): void {
		for (const w of this.waiting) w.answer(false);
		this.trusted = new Set();
	}
}
