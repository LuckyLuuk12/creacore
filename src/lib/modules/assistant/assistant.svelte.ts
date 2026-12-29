import type { Application } from '#lib/app/application.svelte.ts';
import { getAppInfo } from '#lib/app/native.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { runAgent } from './agents';
import { Approvals } from './approvals.svelte';
import { askModel } from './ask';
import { startServer, type Server } from './mcp';
import { contextOf, SYSTEM } from './prompt';
import { templateOf, type Connection } from './providers';
import { runTool } from './run-tool';
import { GO_ON, LAST_STEP } from './told';
import { infoOf, toolsFor } from './tools/index';
import { asText, whole, type Call, type Message, type Result } from './wire';

export const ASSISTANT_PANEL = 'assistant.panel';

interface ChatInfo {
	id: string;
	title: string;
	/** The folder it is about. */
	root?: string;
	/** When it was last used. */
	at: number;
}

interface StoredChat {
	messages: Message[];
	/** The conversation a program keeps itself, and how many messages of this one it knows. */
	session?: { connection: string; id: string; upTo: number };
}

interface Stored {
	connections: Connection[];
	selected?: string;
	chats: ChatInfo[];
}

/** What is going on in a chat that waits for an answer. */
export interface Live {
	text: string;
	doing?: string;
	/** Calls that run or are done, before they are part of the conversation. */
	calls: { call: Call; result?: Result }[];
}

const chatKey = (id: string) => `assistant-chat-${id}`;

/** Pictures would make the file large. Without them an answer that builds on them cannot be sent back as it came. */
export function withoutPictures(messages: readonly Message[]): Message[] {
	let gone = false;
	return messages.map((m) => {
		if (m.role === 'results' && m.results.some((r) => r.picture)) {
			gone = true;
			return { ...m, results: m.results.map(({ picture, ...r }) => (picture ? { ...r, text: `${r.text}\n[The picture is not kept. View it again if you need it.]` } : r)) };
		}
		return gone && m.role === 'assistant' && m.raw ? { ...m, raw: undefined } : m;
	});
}

/** One conversation. */
export class Chat {
	messages = $state.raw<readonly Message[]>([]);
	live = $state.raw<Live>();
	error = $state<string>();
	/** It did as many steps as it may at once. */
	paused = $state(false);
	title = $state('');
	session: StoredChat['session'];
	#abort: AbortController | undefined;

	constructor(
		private readonly owner: Assistant,
		readonly id: string = crypto.randomUUID(),
		readonly root: string | undefined = owner.app.project.root
	) {}

	get busy(): boolean {
		return !!this.live;
	}

	get tokens(): { in: number; out: number } {
		return this.messages.reduce((sum, m) => (m.role === 'assistant' && m.tokens ? { in: sum.in + m.tokens.in, out: sum.out + m.tokens.out } : sum), { in: 0, out: 0 });
	}

	stop(): void {
		this.#abort?.abort();
	}

	async say(text: string, withFile: boolean): Promise<void> {
		if (this.busy || !text.trim()) return;
		this.title ||= text.trim().split('\n')[0]!.slice(0, 80);
		this.messages = [...this.messages, { role: 'user', text: text.trim(), ...contextOf(this.owner.app, withFile) }];
		await this.go();
	}

	/** Answers what was said last, or goes on. */
	async go(): Promise<void> {
		const connection = this.owner.connection;
		if (this.busy || !connection) return;
		const abort = new AbortController();
		this.#abort = abort;
		this.error = undefined;
		this.paused = false;
		this.live = { text: '', calls: [] };
		this.owner.keep(this);
		try {
			if (templateOf(connection.template).agent) await this.#agent(connection, abort.signal);
			else await this.#model(connection, abort.signal);
		} catch (error) {
			if (!abort.signal.aborted) this.error = nativeErrorMessage(error);
		} finally {
			this.live = undefined;
			this.owner.keep(this);
		}
	}

	#push(...messages: Message[]): void {
		this.messages = [...this.messages, ...messages];
	}

	async #model(connection: Connection, signal: AbortSignal): Promise<void> {
		const { app } = this.owner;
		const most = app.settings.get('assistant.steps');
		for (let step = 0; step < most; step++) {
			this.live = { text: '', calls: [] };
			let shown = 0;
			const answer = await askModel(
				connection,
				{ system: SYSTEM, messages: whole(this.messages), tools: toolsFor(app).map(infoOf) },
				(reader) => {
					// Drawing each word of a fast model would be all the app does.
					if (performance.now() - shown < 60) return;
					shown = performance.now();
					this.live = { text: reader.text, doing: reader.doing, calls: [] };
				},
				signal
			);
			if (answer.text || answer.calls.length || answer.note) this.#push(answer);
			else throw new Error(t('The answer was empty'));
			if (!answer.calls.length || answer.note) return;

			const results: Result[] = [];
			this.live = { text: '', calls: answer.calls.map((call) => ({ call })) };
			for (const call of answer.calls) {
				const result = await runTool(app, this.owner.approvals, { id: this.id, root: this.root }, call, signal);
				results.push(result);
				this.live = { text: '', calls: answer.calls.map((c, i) => ({ call: c, result: results[i] })) };
			}
			this.#push({ role: 'results', results });
			this.owner.keep(this);
			if (signal.aborted) return;
		}
		this.paused = true;
	}

	/** A program does the steps itself, and reaches the tools through a server that is there only for this answer. */
	async #agent(connection: Connection, signal: AbortSignal): Promise<void> {
		const { app, approvals } = this.owner;
		let text = '';
		let tokens: { in: number; out: number } | undefined;
		let steps = 0;
		const most = app.settings.get('assistant.steps');
		const running = new Map<string, Call>();
		const show = (doing?: string) => (this.live = { text, doing, calls: [...running.values()].map((call) => ({ call })) });
		const flush = () => {
			if (text.trim() || tokens) this.#push({ role: 'assistant', text: text.trim(), calls: [], tokens });
			text = '';
			tokens = undefined;
		};
		const server = await startServer(
			{
				version: await this.owner.version(),
				tools: () => toolsFor(app),
				call: async (call, gone) => {
					// Ids start again with each server.
					call = { ...call, id: `${crypto.randomUUID().slice(0, 8)}-${call.id}` };
					flush();
					running.set(call.id, call);
					show();
					const result = ++steps > most ? { id: call.id, name: call.name, text: LAST_STEP, failed: true } : await runTool(app, approvals, { id: this.id, root: this.root }, call, AbortSignal.any([signal, gone]));
					running.delete(call.id);
					flush();
					this.#push({ role: 'assistant', text: '', calls: [call] }, { role: 'results', results: [result] });
					show();
					return result;
				}
			},
			0,
			false
		);
		const known = this.session?.connection === connection.id ? this.session : undefined;
		// What was said to another model since, or all of it for a program that is new here.
		const before = this.messages.slice(known?.upTo ?? 0, -1);
		const last = this.messages.at(-1);
		const question = last?.role === 'user' ? `${last.context ? `${last.context}\n\n` : ''}${last.text}` : GO_ON;
		const prompt = [known ? '' : `${SYSTEM}\n\nYour tools are those of the server "creacore".`, before.length ? `[What was said before:]\n${asText(before).slice(-60_000)}\n[End]` : '', question].filter(Boolean).join('\n\n');
		let shown = 0;
		try {
			await runAgent(
				server.id,
				{ agent: templateOf(connection.template).agent!, path: connection.path ?? '', model: connection.model, session: known?.id, prompt },
				(event) => {
					if ('session' in event) this.session = { connection: connection.id, id: event.session, upTo: this.messages.length };
					if ('tokens' in event) tokens = event.tokens;
					if ('text' in event) text += event.text;
					if (performance.now() - shown < 60) return;
					shown = performance.now();
					show('thinking' in event ? 'thinking' : undefined);
				},
				signal
			);
		} catch (error) {
			// It may not know the conversation any more; the next try starts a new one with all that was said.
			if (known && !text && !steps) this.session = undefined;
			throw error;
		} finally {
			flush();
			await server.stop().catch(() => undefined);
			if (this.session) this.session = { ...this.session, upTo: this.messages.length };
		}
		if (steps > most) this.paused = true;
	}
}

/** The AI module while it is on: its connections, chats, what waits for the person, and the server for programs outside. */
export class Assistant {
	connections = $state.raw<readonly Connection[]>([]);
	selected = $state<string>();
	chats = $state.raw<readonly ChatInfo[]>([]);
	chat = $state.raw<Chat>(undefined as unknown as Chat);
	/** Shown in the panel in place of the chat. */
	page = $state<'chat' | 'setup' | 'server'>('chat');
	/** Text for the box, from a command. */
	draft = $state('');
	/** Whether the file in front goes along; undefined: as the setting says. */
	withFile = $state<boolean>();
	server = $state.raw<Server>();
	serverError = $state<string>();
	/** Name of the program that used the server last. */
	program = $state<string>();
	readonly approvals: Approvals;
	readonly connection = $derived(this.connections.find((c) => c.id === this.selected) ?? this.connections[0]);

	#store: PersistedDocument<Stored>;
	/** Chats that still answer after another one was opened. */
	#busy = new Map<string, Chat>();
	#version: Promise<string> | undefined;
	#switching: Promise<void> = Promise.resolve();
	#closed = false;

	constructor(readonly app: Application) {
		this.approvals = new Approvals(app, (waiting) => {
			if (app.workbench.isPanelShown(ASSISTANT_PANEL)) return;
			app.notifications.notify({
				severity: 'info',
				title: waiting.from ? t('{0} wants to do something', waiting.from) : t('The AI waits for your answer'),
				actions: [{ label: t('Look at it'), primary: true, run: () => app.workbench.showPanel(ASSISTANT_PANEL) }]
			});
		});
		this.#store = new PersistedDocument<Stored>(app.storage, {
			key: 'assistant',
			version: 1,
			defaults: () => ({ connections: [], chats: [] }),
			validate: (data) => {
				const d = data as Partial<Stored>;
				return { connections: Array.isArray(d.connections) ? d.connections : [], selected: d.selected, chats: Array.isArray(d.chats) ? d.chats : [] };
			},
			onError: (error, phase) => app.log.error(`AI chats ${phase} failed`, error)
		});
		this.chat = new Chat(this);
	}

	async load(): Promise<this> {
		await this.#store.load();
		const { connections, selected, chats } = this.#store.value;
		this.connections = connections;
		this.selected = selected;
		this.chats = chats;
		return this;
	}

	version(): Promise<string> {
		return (this.#version ??= getAppInfo().then((i) => i.version, () => ''));
	}

	#save(): void {
		this.#store.set({ connections: [...this.connections], selected: this.selected, chats: [...this.chats] });
	}

	// ---- connections --------------------------------------------------------------------

	select(id: string): void {
		this.selected = id;
		this.#save();
	}

	setConnection(connection: Connection): void {
		const known = this.connections.some((c) => c.id === connection.id);
		this.connections = known ? this.connections.map((c) => (c.id === connection.id ? connection : c)) : [...this.connections, connection];
		this.selected = connection.id;
		this.#save();
	}

	async removeConnection(id: string): Promise<void> {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		await invoke('ai_key_delete', { connection: id });
		this.connections = this.connections.filter((c) => c.id !== id);
		if (this.selected === id) this.selected = this.connections[0]?.id;
		this.#save();
	}

	// ---- chats --------------------------------------------------------------------------

	/** Chats about the folder that is open. */
	readonly own = $derived.by(() => {
		const { root } = this.app.project;
		return this.chats.filter((c) => (c.root && root ? samePath(c.root, root) : !c.root && !root));
	});

	newChat(): void {
		this.page = 'chat';
		if (!this.chat.messages.length && this.chat.root === this.app.project.root) return;
		this.chat = new Chat(this);
	}

	async open(info: ChatInfo): Promise<void> {
		this.page = 'chat';
		if (this.chat.id === info.id) return;
		const running = this.#busy.get(info.id);
		if (running) return void (this.chat = running);
		const chat = new Chat(this, info.id, info.root);
		chat.title = info.title;
		const stored = JSON.parse((await this.app.storage.read(chatKey(info.id)).catch(() => null)) ?? '{}') as Partial<StoredChat>;
		chat.messages = whole(Array.isArray(stored.messages) ? stored.messages : []);
		chat.session = stored.session;
		this.chat = chat;
	}

	/** Another folder has its own chats. One that still works there goes on, but its tools stop: they check the folder. */
	folderChanged(): void {
		if (this.chat.root !== this.app.project.root) this.chat = new Chat(this);
	}

	/** Writes a chat down, when chats are kept. */
	keep(chat: Chat): void {
		if (chat.busy) this.#busy.set(chat.id, chat);
		else this.#busy.delete(chat.id);
		if (this.#closed || !chat.messages.length || !this.app.settings.get('assistant.keep')) return;
		const others = this.chats.filter((c) => c.id !== chat.id);
		const most = 50;
		for (const old of others.slice(most - 1)) void this.app.storage.delete(chatKey(old.id)).catch(() => undefined);
		this.chats = [{ id: chat.id, title: chat.title, root: chat.root, at: Date.now() }, ...others.slice(0, most - 1)];
		this.#save();
		const stored: StoredChat = { messages: withoutPictures(chat.messages), session: chat.session };
		void this.app.storage.write(chatKey(chat.id), JSON.stringify(stored)).catch((error: unknown) => this.app.log.warn(`An AI chat was not kept: ${nativeErrorMessage(error)}`));
	}

	async remove(ids: readonly string[]): Promise<void> {
		for (const id of ids) {
			this.#busy.get(id)?.stop();
			this.#busy.delete(id);
			await this.app.storage.delete(chatKey(id)).catch(() => undefined);
		}
		this.chats = this.chats.filter((c) => !ids.includes(c.id));
		this.#save();
		if (ids.includes(this.chat.id)) {
			this.chat.messages = [];
			this.chat = new Chat(this);
		}
	}

	// ---- the server for programs outside --------------------------------------------------

	/** Turns it on or off as the settings say. */
	updateServer(restart = false): Promise<void> {
		return (this.#switching = this.#switching.then(async () => {
			const { settings } = this.app;
			const on = !this.#closed && settings.get('assistant.server');
			const port = on ? settings.get('assistant.serverPort') : 0;
			if (this.server && (!on || restart || this.server.port !== port)) {
				const { server } = this;
				this.server = undefined;
				await server.stop().catch(() => undefined);
				this.approvals.distrust('outside');
			}
			if (!on || this.server) return void (on || (this.serverError = undefined));
			this.serverError = undefined;
			try {
				this.server = await startServer(
					{
						version: await this.version(),
						tools: () => toolsFor(this.app, true),
						call: (call, signal) => runTool(this.app, this.approvals, { id: 'outside', from: this.program || t('A program on this computer') }, call, signal),
						named: (name) => (this.program = name || undefined)
					},
					port,
					true
				);
			} catch (error) {
				this.serverError = nativeErrorMessage(error);
			}
		}));
	}

	dispose(): void {
		this.#closed = true;
		this.chat.stop();
		for (const chat of this.#busy.values()) chat.stop();
		this.approvals.clear();
		void this.updateServer();
		void this.#store.flush();
	}
}
