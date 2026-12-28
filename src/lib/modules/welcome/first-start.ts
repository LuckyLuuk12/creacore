import { mount, unmount } from 'svelte';
import type { Application } from '#lib/app/application.svelte.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { cameForCommand } from '#lib/site/bridge.ts';

export interface FirstStartState {
	/** Finished or skipped: it does not come back by itself. */
	done: boolean;
	uses: string[];
}

/** New here, or not through with it. Whoever used CreaCore before this screen existed has a session. */
export const isFirstStart = (outcome: 'missing' | 'found', state: FirstStartState, session: string | null): boolean => (outcome === 'missing' ? session === null : !state.done);

/** The screen that asks a new person what they use CreaCore for (docs/decisions/0072). */
export class FirstStart {
	readonly state: PersistedDocument<FirstStartState>;
	#close: (() => void) | undefined;

	constructor(private readonly app: Application) {
		this.state = new PersistedDocument<FirstStartState>(app.storage, {
			key: 'first-start',
			version: 1,
			defaults: () => ({ done: false, uses: [] }),
			validate: (raw) => {
				const d = (raw ?? {}) as Partial<FirstStartState>;
				return { done: d.done === true, uses: Array.isArray(d.uses) ? d.uses.filter((u) => typeof u === 'string') : [] };
			}
		});
	}

	/** Looks whether to show it, before the window appears, so that the workbench does not flash first. */
	async prepare(): Promise<void> {
		const { app } = this;
		if (app.secondary) return;
		const [outcome, session] = await Promise.all([this.state.load(), app.storage.read('session').catch(() => '')]);
		if (!this.state.writable || !isFirstStart(outcome === 'missing' ? 'missing' : 'found', this.state.value, session)) return;
		// Somebody new also next time, when the session exists by then.
		this.state.update((d) => void (d.done = false));
		const { default: Screen } = await import('./FirstStart.svelte');
		app.events.on('app:ready', () => {
			// Opened with a file, or from "Try it" on the website: that goes first, this waits for the next start.
			if (cameForCommand()) return;
			this.#show(Screen, true);
			const opened = app.events.on('document:opened', () => {
				opened.dispose();
				this.#close?.();
			});
		});
	}

	/** From the Help menu. */
	async open(): Promise<void> {
		const [{ default: Screen }] = await Promise.all([import('./FirstStart.svelte'), this.state.load()]);
		this.#show(Screen, false);
	}

	#show(Screen: typeof import('./FirstStart.svelte').default, first: boolean): void {
		if (this.#close) return;
		const screen = mount(Screen, {
			// Goes away with the app while the website is shown.
			target: document.querySelector('.app-host') ?? document.body,
			context: this.app.svelteContext,
			props: { setup: this, first, close: () => this.#close?.() }
		});
		this.#close = () => {
			this.#close = undefined;
			void unmount(screen, { outro: true });
		};
	}

	/** Remembers the answers and turns on the plugins. */
	async finish(uses: string[], modules: string[]): Promise<void> {
		this.state.update((d) => {
			d.done = true;
			d.uses = uses;
		});
		for (const id of modules) {
			try {
				await this.app.modules.enable(id);
			} catch (error) {
				this.app.reportError(error, `The plugin "${this.app.modules.list().find((m) => m.id === id)?.name ?? id}" could not be turned on`);
			}
		}
		await this.state.flush();
	}

	dispose(): void {
		this.#close?.();
	}
}
