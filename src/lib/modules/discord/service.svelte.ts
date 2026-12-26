import type { Application } from '#lib/app/application.svelte.ts';
import { git } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { samePath } from '#lib/core/paths/paths.ts';
import { describeActivity, repositoryWebUrl, type Presence } from './presence';

export type DiscordStatus = 'off' | 'connected' | 'unavailable' | 'noClientId' | 'paused';

/** Discord's rate limit is 5 updates per 20 seconds; changes are batched. */
const SEND_DELAY = 1500;
const RETRY_DELAY = 30_000;

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

/**
 * Keeps the Discord activity in step with the active document, the open
 * project and whether the user is idle. Only the focused window updates
 * the activity, so with several windows Discord shows the one in use.
 */
export class DiscordService implements Disposable {
	status = $state<DiscordStatus>('off');
	/** Turned off for this session from the status bar. */
	paused = $state(false);

	#disposables: Disposable[] = [];
	#timer: ReturnType<typeof setTimeout> | undefined;
	#retry: ReturnType<typeof setTimeout> | undefined;
	#idleTimer: ReturnType<typeof setTimeout> | undefined;
	#idle = false;
	#projectStart = Date.now();
	#repository: { root: string; url: string | undefined } | undefined;

	constructor(private readonly app: Application) {
		const on = (target: EventTarget, type: string, listener: () => void, options?: AddEventListenerOptions) => {
			target.addEventListener(type, listener, options);
			this.#disposables.push({ dispose: () => target.removeEventListener(type, listener) });
		};
		this.#disposables.push(app.events.on('editor:activeChanged', () => this.schedule()));
		this.#disposables.push(app.events.on('document:saved', () => this.schedule()));
		this.#disposables.push(
			app.project.onDidChange(() => {
				this.#projectStart = Date.now();
				this.#repository = undefined;
				this.schedule();
			})
		);
		for (const key of ['discord.enabled', 'discord.applicationId', 'discord.showFileName', 'discord.showProjectName', 'discord.showRepositoryButton', 'discord.hiddenProjects', 'discord.largeImage', 'discord.idleMinutes'] as const) {
			this.#disposables.push(app.settings.watch(key, () => this.schedule(0)));
		}
		on(window, 'focus', () => this.schedule(0));
		const active = () => this.#markActive();
		for (const type of ['keydown', 'pointerdown', 'wheel']) on(window, type, active, { passive: true, capture: true });
		this.#markActive();
		this.schedule(0);
	}

	get enabled(): boolean {
		return isTauri() && !!this.app.settings.get('discord.enabled') && !this.paused;
	}

	/** Whether the open project is on the hidden list. */
	get projectHidden(): boolean {
		const root = this.app.project.root;
		return !!root && (this.app.settings.get('discord.hiddenProjects') ?? []).some((p) => samePath(p, root));
	}

	toggleProjectHidden(): void {
		const root = this.app.project.root;
		if (!root) return;
		const list = this.app.settings.get('discord.hiddenProjects') ?? [];
		this.app.settings.set('discord.hiddenProjects', this.projectHidden ? list.filter((p) => !samePath(p, root)) : [...list, root]);
	}

	setPaused(paused: boolean): void {
		this.paused = paused;
		this.schedule(0);
	}

	/** Sends the activity after a short delay, so bursts of changes make one update. */
	schedule(delay = SEND_DELAY): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.#send();
		}, delay);
	}

	#markActive(): void {
		if (this.#idleTimer) clearTimeout(this.#idleTimer);
		if (this.#idle) {
			this.#idle = false;
			this.schedule();
		}
		const minutes = this.app.settings.get('discord.idleMinutes') ?? 5;
		if (minutes > 0)
			this.#idleTimer = setTimeout(() => {
				this.#idle = true;
				this.schedule(0);
			}, minutes * 60_000);
	}

	async #repositoryUrl(): Promise<string | undefined> {
		const root = this.app.project.root;
		if (!root || !this.app.settings.get('discord.showRepositoryButton')) return undefined;
		if (this.#repository?.root !== root) {
			const remotes = await git.remotes(root).catch(() => []);
			const origin = remotes.find((r) => r.name === 'origin') ?? remotes[0];
			this.#repository = { root, url: origin ? repositoryWebUrl(origin.url) : undefined };
		}
		return this.#repository.url;
	}

	async #presence(): Promise<Presence> {
		const { app } = this;
		const doc = app.editorArea.activeDocument;
		return describeActivity({
			document: doc ? { typeId: doc.typeId, title: doc.title, hasFile: !!doc.resource } : undefined,
			project: app.project.name,
			hidden: this.projectHidden,
			idle: this.#idle,
			showFileName: !!app.settings.get('discord.showFileName'),
			showProjectName: !!app.settings.get('discord.showProjectName'),
			repositoryUrl: await this.#repositoryUrl(),
			start: this.#projectStart,
			largeImage: app.settings.get('discord.largeImage') ?? ''
		});
	}

	async #send(): Promise<void> {
		if (this.#retry) clearTimeout(this.#retry);
		this.#retry = undefined;
		this.app.context.set('discordEnabled', !!this.app.settings.get('discord.enabled'));
		if (!isTauri()) return;
		if (!this.enabled) {
			if (this.status === 'connected') await invoke('discord_disconnect').catch(() => {});
			this.status = this.paused ? 'paused' : 'off';
			return;
		}
		// Another window is in front: it owns the activity.
		if (!document.hasFocus() && this.status === 'connected') return;
		try {
			const presence = await this.#presence();
			this.status = await invoke<DiscordStatus>('discord_update', { clientId: this.app.settings.get('discord.applicationId') ?? '', presence });
		} catch (error) {
			this.app.logs.scoped('discord').warn(`Discord update failed: ${String(error)}`);
			this.status = 'unavailable';
		}
		// Discord may start later.
		if (this.status === 'unavailable') this.#retry = setTimeout(() => void this.#send(), RETRY_DELAY);
	}

	dispose(): void {
		for (const d of this.#disposables) d.dispose();
		for (const t of [this.#timer, this.#retry, this.#idleTimer]) if (t) clearTimeout(t);
		// A secondary window closing leaves the activity to the main window.
		if (isTauri() && this.status === 'connected' && !this.app.secondary) void invoke('discord_disconnect').catch(() => {});
	}
}
