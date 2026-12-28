import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { deviceRoot, isLivePath, parseRemotePath, setLiveCall } from '#lib/app/remote-fs.ts';
import { isUnder, samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { cursorExtension } from './cursors';
import { identity } from './identity';
import type { ShareLink } from './link';
import { DirectWire, type Lane, type Wire } from './peer';
import type { People } from './people.svelte';
import { Presence } from './presence.svelte';
import { cleanName, cleanPlace, cleanProfile, HOST, type Access, type Person, type Place, type Profile, type ShareInfo, type ToHost } from './protocol';
import { guestLine, meet } from './signal';
import { TextPeer } from './text-peer';
import type { WireUpdate } from './text-room';

const ANSWER = 60_000;
/** The host is a person who has to look and compare. */
const DECIDE = 15 * 60_000;

interface Open {
	document: EditorDocument;
	model: TextFileModel;
	doc: string;
	peer?: TextPeer;
}

/** A Live Share session of somebody else, in which this window takes part. */
export class GuestSession {
	readonly kind = 'guest';
	/**
	 * connecting: finding the host. waiting: the host compares the code.
	 * joining: let in, connecting directly. question: trust this folder?
	 * declined: not trusted. open. paused: the host has another folder open.
	 */
	phase = $state<'connecting' | 'waiting' | 'joining' | 'question' | 'declined' | 'open' | 'paused'>('connecting');
	host = $state.raw<Profile>({ name: '' });
	code = $state('');
	seen = $state<'known' | 'other' | 'new'>('new');
	share = $state.raw<ShareInfo | undefined>(undefined);
	access = $state<Access>('view');
	presence = $state.raw<Presence | undefined>(undefined);

	#wire: Wire | undefined;
	#close: (() => void) | undefined;
	#over = false;
	#n = 0;
	#answers = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
	#open = new Map<string, Open>();
	#trusted = new Set<number>();
	#subs: { dispose(): void }[] = [];
	/** What was open here before. */
	#before: string | undefined;
	#key = crypto.randomUUID().slice(0, 8);

	constructor(
		private readonly app: Application,
		private readonly people: People,
		private readonly ended: (why?: string) => void
	) {
		this.#before = app.project.root;
	}

	async join(link: ShareLink): Promise<void> {
		let wire: DirectWire | undefined;
		try {
			const { line, close } = await guestLine(link);
			this.#close = close;
			if (this.#over) return close();
			const met = await meet('guest', line, link, await identity(), this.people.profile);
			this.host = met.profile;
			this.code = met.code;
			this.seen = this.people.seen(met.id, met.profile.name);
			this.phase = 'waiting';
			const offer = await line.receive(DECIDE);
			if (this.#over) return;
			if (offer.t !== 'offer' || typeof offer.sdp !== 'string') return this.leave(t('{0} did not let you in', met.profile.name));
			this.phase = 'joining';
			wire = new DirectWire(this.people.iceServers());
			await line.send({ t: 'answer', sdp: await wire.answer(offer.sdp) });
			await wire.connected();
			if (this.#over) return wire.close();
			this.people.remember(met.id, met.profile.name);
			close();
			this.start(wire);
		} catch (error) {
			wire?.close();
			if (!this.#over) this.leave(nativeErrorMessage(error));
		}
	}

	/** Connected and let in. */
	start(wire: Wire): void {
		this.#wire = wire;
		wire.onclose = () => this.leave(t('The connection with {0} was lost', this.host.name));
		setLiveCall((device, method, params) => this.#call(device, method, params));
		this.#subs.push(
			this.app.events.on('document:opened', ({ documentId }) => {
				const document = this.app.documents.get(documentId);
				if (document) void this.#attach(document);
			}),
			this.app.events.on('document:closed', ({ documentId }) => {
				for (const open of [...this.#open.values()]) {
					if (open.document.id !== documentId) continue;
					this.#detach(open);
					this.#say({ t: 'close', share: this.share!.id, doc: open.doc });
					// Another editor may show it now.
					const other = this.app.documents.all().find((d) => d.resource && open.document.resource && samePath(d.resource, open.document.resource));
					if (other) void this.#attach(other);
				}
			}),
			this.app.documents.onDidChangeContent((document) => {
				for (const open of this.#open.values()) {
					if (open.document !== document || !open.peer) continue;
					open.peer.take(open.model.text);
					if (!open.peer.waiting && document.dirty) document.dirty = false;
				}
			})
		);
		wire.listen((lane, message) => this.#hear(lane, message));
	}

	get root(): string | undefined {
		return this.share && `${deviceRoot(this.#device(this.share.id))}/${this.share.name}`;
	}

	#device(share: number): string {
		return `live-${this.#key}-${share}`;
	}

	#docOf(path: string): string | undefined {
		const parsed = isLivePath(path) ? parseRemotePath(path) : undefined;
		return parsed && this.share && parsed.device === this.#device(this.share.id) ? parsed.rel || undefined : undefined;
	}

	// ---- messages ----

	#say(message: ToHost): void {
		this.#wire?.send('live', message);
	}

	#ask<T>(lane: Lane, message: object): Promise<T> {
		const n = ++this.#n;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => done(() => reject(new Error(t('The other side does not answer')))), ANSWER);
			const done = (what: () => void) => {
				clearTimeout(timer);
				this.#answers.delete(n);
				what();
			};
			this.#answers.set(n, { resolve: (value) => done(() => resolve(value as T)), reject: (error) => done(() => reject(error)) });
			if (this.#wire) this.#wire.send(lane, { n, ...message });
			else this.#answers.get(n)!.reject(new Error(t('This Live Share session has ended')));
		});
	}

	async #call(device: string, method: string, params: Record<string, unknown>): Promise<unknown> {
		// Files of a folder shared earlier are not those of the one shared now.
		if (!this.share || device !== this.#device(this.share.id)) throw new Error(t('This folder is not shared any more'));
		if (!this.#trusted.has(this.share.id)) throw new Error(t('You did not open this folder'));
		return this.#ask('files', { share: this.share.id, method, params });
	}

	#hear(lane: Lane, m: Record<string, unknown>): void {
		if (this.#over) return;
		if (lane === 'files') {
			const answer = this.#answers.get(Number(m.n));
			if (typeof m.error === 'string') answer?.reject(new Error(m.error.slice(0, 500)));
			else answer?.resolve(m.value);
			return;
		}
		const open = typeof m.doc === 'string' ? this.#open.get(m.doc) : undefined;
		switch (m.t) {
			case 'welcome': {
				const presence = new Presence(this.app, String(m.you), {
					tell: (place: Place) => this.#say({ t: 'at', ...place }),
					docOf: (path) => this.#docOf(path),
					pathOf: (doc) => (this.phase === 'open' && this.root ? `${this.root}/${doc.split('/').filter((p) => p && p !== '..').join('/')}` : undefined)
				});
				this.presence = presence;
				this.#people(m.people);
				break;
			}
			case 'people':
				this.#people(m.people);
				break;
			case 'share':
				void this.#shared(m.share);
				break;
			case 'paused':
				this.#lost();
				this.phase = 'paused';
				break;
			case 'at':
				this.presence?.at(String(m.by), cleanPlace(m));
				break;
			case 'opened':
				this.#answers.get(Number(m.n))?.resolve(m);
				break;
			case 'saved':
				this.#answers.get(Number(m.n))?.resolve(undefined);
				break;
			case 'failed':
				this.#answers.get(Number(m.n))?.reject(new Error(String(m.error).slice(0, 500)));
				break;
			case 'updates':
				try {
					open?.peer?.receive(m.updates as WireUpdate[]);
				} catch (error) {
					// Should not happen; the text as the host has it puts it right.
					this.app.log.warn(`Live Share: "${open!.doc}" is read again: ${String(error)}`);
					const { document } = open!;
					this.#detach(open!);
					void this.#attach(document);
				}
				break;
			case 'reset':
				if (typeof m.text === 'string') open?.peer?.reset(Number(m.version), m.text);
				if (open) open.document.dirty = false;
				break;
			case 'closed':
				if (open) {
					this.#detach(open);
					this.app.notifications.info(t('"{0}" was renamed or deleted', open.document.title));
				}
				break;
			case 'changed':
				if (this.phase === 'open' && Array.isArray(m.folders)) this.app.project.notifyChanged(m.folders.map((f) => (f ? `${this.root}/${String(f)}` : this.root!)));
				break;
			case 'bye':
				this.leave(m.reason === 'removed' ? t('{0} ended your access', this.host.name) : t('{0} stopped sharing', this.host.name));
				break;
		}
	}

	#people(value: unknown): void {
		if (!Array.isArray(value) || !this.presence) return;
		const people = value.slice(0, 50).map((p: Record<string, unknown>): Person => ({ id: p.id === HOST || /^g\d{1,6}$/.test(String(p.id)) ? String(p.id) : 'g0', ...cleanProfile(p), access: p.access === 'edit' ? 'edit' : 'view' }));
		this.presence.setPeople(people);
		const access = this.presence.person(this.presence.me)?.access ?? 'view';
		if (access !== this.access) {
			this.access = access;
			for (const open of this.#open.values()) if (open.peer) open.model.readOnly = access !== 'edit';
			if (this.phase === 'open') this.app.notifications.info(access === 'edit' ? t('You can edit now') : t('You can only view now'));
		}
	}

	// ---- the shared folder ----

	async #shared(value: unknown): Promise<void> {
		const v = (value ?? {}) as Record<string, unknown>;
		const id = Number(v.id);
		if (!Number.isSafeInteger(id)) return;
		const name = cleanName(v.name, 'Folder').replace(/[\\/:]|^\.+$/g, '') || 'Folder';
		if (this.share?.id !== id) this.#lost();
		this.share = { id, name, only: typeof v.only === 'string' && !/[\\/]/.test(v.only) ? v.only : undefined };
		if (!this.#trusted.has(id)) {
			this.phase = 'question';
			await this.trust();
			return;
		}
		this.phase = 'open';
		for (const document of this.app.documents.all()) void this.#attach(document);
	}

	/** Nothing of the folder is read or shown before the answer. */
	async trust(): Promise<void> {
		const { share } = this;
		if (!share) return;
		const owners = new Set(this.app.editors.all().filter((e) => e.files).map((e) => e.owner));
		const plugins = this.app.modules
			.list()
			.filter((m) => owners.has(m.id) && this.app.modules.isEnabled(m.id))
			.map((m) => m.name)
			.sort((a, b) => a.localeCompare(b));
		const what = share.only ? t('the file "{0}"', share.only) : t('the folder "{0}"', share.name);
		const choice = await this.app.dialogs.confirm({
			title: t('Do you trust {0}?', what),
			message: `${t('{0} shares it with you. Only open it if you know and trust them.', this.host.name)}\n\n${t('These plugins can read the files when you open them: {0}.', plugins.join(', '))}\n\n${t('The files stay on the other computer. Terminals, Git, scripts and extensions with Node.js do not work with them here.')}`,
			buttons: [
				{ id: 'trust', label: t('Trust and Open'), kind: 'primary' },
				{ id: 'no', label: t('Do Not Open') }
			],
			cancelId: 'no'
		});
		// Meanwhile the host may have shared something else, which has its own question.
		if (this.#over || this.share !== share || this.phase === 'paused') return;
		if (choice !== 'trust') {
			this.phase = 'declined';
			return;
		}
		this.#trusted.add(share.id);
		this.phase = 'open';
		await this.show();
	}

	/** Opens the shared folder (again) in this window. */
	async show(): Promise<void> {
		if (this.phase !== 'open' || !this.root) return;
		const { root } = this.app.project;
		if (root && !isLivePath(root)) this.#before = root;
		if (root !== this.root) await this.app.project.open(this.root);
		if (this.share?.only) await this.app.run('file.openPath', `${this.root}/${this.share.only}`);
	}

	/** The folder is out of reach: what is open stays readable. */
	#lost(): void {
		for (const open of [...this.#open.values()]) this.#detach(open);
	}

	// ---- texts ----

	async #attach(document: EditorDocument): Promise<void> {
		const { model } = document;
		const doc = document.resource && this.#docOf(document.resource);
		if (!doc || !(model instanceof TextFileModel) || this.phase !== 'open' || [...this.#open.values()].some((o) => o.document === document || o.doc === doc)) return;
		model.readOnly = true;
		const open: Open = { document, model, doc };
		this.#open.set(doc, open);
		let answer: { doc: string; version: number; text: string };
		try {
			answer = await this.#ask('live', { t: 'open', share: this.share!.id, doc });
		} catch (error) {
			if (this.#open.get(doc) === open) this.#open.delete(doc);
			this.app.log.info(`Live Share: "${doc}" can only be viewed: ${nativeErrorMessage(error)}`);
			return;
		}
		if (this.#open.get(doc) !== open) return;
		if (answer.doc !== doc) {
			// Told with other capitals than it has: go on under its own name.
			this.#open.delete(doc);
			open.doc = String(answer.doc);
			if (this.#open.has(open.doc)) return;
			this.#open.set(open.doc, open);
		}
		const eol = model.text.includes('\r\n') ? '\r\n' : '\n';
		const show = (text: string) => {
			model.text = eol === '\n' ? text : text.replaceAll('\n', eol);
			model.loaded = true;
			this.app.documents.notifyContentChanged(document);
		};
		const peer = new TextPeer({
			me: this.presence!.me,
			version: Number(answer.version),
			text: String(answer.text),
			push: (version, changes) => this.#say({ t: 'push', share: this.share!.id, doc: open.doc, version, changes }),
			pull: () => (model.flush?.(), model.text),
			changed: (text, own) => {
				if (!own) show(text);
			},
			// With the host it is as safe as saved: closing the tab loses nothing.
			settled: () => (document.dirty = false),
			extension: cursorExtension(this.presence!, () => open.doc, () => this.app.settings.get('liveShare.cursors') !== false),
			save: async () => {
				peer.take(model.text);
				for (let i = 0; peer.waiting && i < 200; i++) await new Promise((r) => setTimeout(r, 50));
				await this.#ask('live', { t: 'save', share: this.share!.id, doc: open.doc });
			}
		});
		show(peer.text);
		document.dirty = false;
		open.peer = peer;
		model.live = peer;
		model.readOnly = this.access !== 'edit';
	}

	#detach(open: Open): void {
		if (this.#open.get(open.doc) === open) this.#open.delete(open.doc);
		open.model.live = undefined;
		open.model.readOnly = true;
		open.document.dirty = false;
	}

	/** Ends it on this side: closes what belongs to the host, and goes back to what was open before. */
	leave(why?: string): void {
		if (this.#over) return;
		this.#over = true;
		this.#close?.();
		this.#lost();
		for (const sub of this.#subs) sub.dispose();
		if (this.#wire) {
			this.#wire.onclose = undefined;
			this.#wire.close();
			setLiveCall(undefined);
		}
		for (const answer of [...this.#answers.values()]) answer.reject(new Error(t('This Live Share session has ended')));
		this.presence?.dispose();
		void this.#goBack();
		this.ended(why);
	}

	async #goBack(): Promise<void> {
		const { app } = this;
		for (const document of app.documents.all()) {
			if (!document.resource || !isUnder(document.resource, deviceRoot('')) || !isLivePath(document.resource)) continue;
			for (const view of app.editorArea.viewsOfDocument(document.id)) await app.editorArea.closeView(view, { force: true });
		}
		if (!app.project.root || !isLivePath(app.project.root)) return;
		if (this.#before) await app.project.open(this.#before);
		else app.project.close();
	}
}
