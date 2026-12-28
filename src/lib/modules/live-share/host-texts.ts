import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage, readText, writeText } from '#lib/app/native-project.ts';
import { dirname, isUnder, samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { cursorExtension } from './cursors';
import type { Presence } from './presence.svelte';
import { HOST, type ToGuest } from './protocol';
import type { SharedFolder } from './shared-folder';
import { TextPeer } from './text-peer';
import { MAX_TEXT, TextRoom, type WireUpdate } from './text-room';

/** Files that are not open here are written this long after a guest changed them. */
const WRITE_AFTER = 2000;
/** One guest cannot make the host hold everything in memory. */
const MOST_OPEN = 60;

interface Shared {
	doc: string;
	path: string;
	room: TextRoom;
	eol: string;
	users: Set<string>;
	/** Open in an editor here: that has the text, and saves it. */
	open?: { document: EditorDocument; model: TextFileModel; peer: TextPeer };
	/** Has edits that are not in the file, and is not open here. */
	unwritten: boolean;
	kept: boolean;
	timer?: ReturnType<typeof setTimeout>;
	writing: Promise<void>;
	/** Takes over what another editor than the code editor changed. */
	look?: ReturnType<typeof setTimeout>;
}

/** The texts that guests have open, on the host's side. */
export class HostTexts {
	#texts = new Map<string, Shared>();
	#opening = new Map<string, Promise<Shared>>();
	#subs: { dispose(): void }[];
	#over = false;

	constructor(
		private readonly app: Application,
		private readonly folder: SharedFolder,
		private readonly presence: Presence,
		private readonly on: { send(guest: string, message: ToGuest): void; changed(doc: string, guest: string): void }
	) {
		this.#subs = [
			app.events.on('document:opened', ({ documentId }) => {
				const document = app.documents.get(documentId);
				for (const s of this.#texts.values()) if (document?.resource && samePath(document.resource, s.path)) void this.#bind(s);
			}),
			app.events.on('document:closed', ({ documentId }) => {
				for (const s of this.#texts.values()) if (s.open?.document.id === documentId) void this.#closedHere(s);
			}),
			app.documents.onDidChangeContent((document) => {
				for (const s of this.#texts.values()) {
					if (s.open?.document !== document) continue;
					s.look ??= setTimeout(() => {
						s.look = undefined;
						this.#take(s);
					}, 60);
				}
			}),
			app.files.onDidRename(({ from }) => this.#gone(from)),
			app.files.onDidDelete((paths) => paths.forEach((p) => this.#gone(p))),
			app.project.onDidChangeFiles((folders) => {
				for (const s of this.#texts.values()) if (!s.open && folders.some((f) => samePath(f, dirname(s.path)))) void this.#reread(s);
			})
		];
	}

	async open(guest: string, asked: string): Promise<{ doc: string; version: number; text: string }> {
		const doc = await this.folder.check(asked);
		if (!doc) throw new Error(t('This file is not there any more'));
		let s = this.#texts.get(doc);
		if (!s) {
			if ([...this.#texts.values()].filter((x) => x.users.has(guest)).length >= MOST_OPEN) throw new Error(t('Too many files are open. Close some first.'));
			let opening = this.#opening.get(doc);
			if (!opening) {
				opening = this.#read(doc).finally(() => this.#opening.delete(doc));
				this.#opening.set(doc, opening);
			}
			s = await opening;
		}
		if (this.#over) throw new Error(t('Sharing is paused'));
		this.#take(s);
		// From here on this guest gets every change: nothing may wait in between.
		s.users.add(guest);
		return { doc, version: s.room.version, text: s.room.doc.toString() };
	}

	async #read(doc: string): Promise<Shared> {
		const path = this.folder.path(doc);
		const text = await readText(path);
		if (text.length > MAX_TEXT) throw new Error(t('This file is too large to edit together'));
		const s: Shared = { doc, path, room: new TextRoom(text), eol: text.includes('\r\n') ? '\r\n' : '\n', users: new Set(), unwritten: false, kept: false, writing: Promise.resolve() };
		await this.#bind(s);
		if (!this.#over) this.#texts.set(doc, s);
		return s;
	}

	/** Follows the document of a text that is open here. */
	async #bind(s: Shared): Promise<void> {
		if (s.open || this.#over) return;
		const document = this.app.documents.all().find((d) => d.resource && samePath(d.resource, s.path) && d.model instanceof TextFileModel);
		const model = document?.model as TextFileModel | undefined;
		if (!document || !model || model.readOnly) return;
		for (let i = 0; !model.loaded && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
		if (s.open || this.#over || !model.loaded || !this.app.documents.get(document.id)) return;
		model.flush?.();
		const peer = new TextPeer({
			me: HOST,
			version: s.room.version,
			text: s.room.doc.toString(),
			push: (version, changes) => this.#spread(s, s.room.push(HOST, version, changes)),
			changed: (text, own) => {
				if (own) return;
				model.text = s.eol === '\n' ? text : text.replaceAll('\n', s.eol);
				document.dirty = true;
				this.app.documents.notifyContentChanged(document);
			},
			extension: cursorExtension(this.presence, () => s.doc, () => this.app.settings.get('liveShare.cursors') !== false)
		});
		if (s.unwritten) {
			// The editor read the file before what guests changed was written.
			clearTimeout(s.timer);
			s.unwritten = false;
			model.text = s.room.doc.toString().replaceAll('\n', s.eol);
			document.dirty = true;
			this.app.documents.notifyContentChanged(document);
		}
		s.open = { document, model, peer };
		peer.take(model.text);
		model.live = peer;
	}

	#unbind(s: Shared): void {
		clearTimeout(s.look);
		s.look = undefined;
		if (s.open) s.open.model.live = undefined;
		s.open = undefined;
	}

	async #closedHere(s: Shared): Promise<void> {
		const dirty = s.open?.document.dirty;
		this.#unbind(s);
		// Another editor may show it now.
		await this.#bind(s);
		if (s.open || !dirty) return;
		// Closed without saving: the file is what counts, for the guests too.
		await this.#reread(s);
	}

	async #reread(s: Shared): Promise<void> {
		if (s.unwritten || s.open) return;
		await s.writing;
		const version = s.room.version;
		const text = await readText(s.path).catch(() => undefined);
		if (text === undefined || s.unwritten || s.open || version !== s.room.version || this.#over) return;
		this.#spread(s, s.room.replace(HOST, text));
	}

	#take(s: Shared): void {
		if (!s.open) return;
		s.open.model.flush?.();
		s.open.peer.take(s.open.model.text);
	}

	#spread(s: Shared, updates: WireUpdate[]): void {
		if (!updates.length) return;
		for (const guest of s.users) this.on.send(guest, { t: 'updates', doc: s.doc, updates });
		s.open?.peer.receive(updates);
	}

	push(guest: string, doc: string, version: number, changes: unknown[], allowed: boolean): void {
		const s = this.#texts.get(doc);
		if (!s?.users.has(guest)) return;
		this.#take(s);
		let updates: WireUpdate[];
		try {
			if (!allowed) throw new Error('Not allowed');
			updates = s.room.push(guest, version, changes);
		} catch {
			return this.on.send(guest, { t: 'reset', doc, version: s.room.version, text: s.room.doc.toString() });
		}
		this.#spread(s, updates);
		if (!updates.length) return;
		this.on.changed(doc, guest);
		if (s.open) return;
		s.unwritten = true;
		clearTimeout(s.timer);
		s.timer = setTimeout(() => void this.#write(s), WRITE_AFTER);
	}

	#write(s: Shared): Promise<void> {
		clearTimeout(s.timer);
		return (s.writing = s.writing.then(async () => {
			if (!s.unwritten) return;
			const { version } = s.room;
			const text = s.room.doc.toString().replaceAll('\n', s.eol);
			try {
				if (!s.kept) await this.app.files.beforeWrite(s.path, 'save');
				s.kept = true;
				await writeText(s.path, text);
				if (s.room.version === version) s.unwritten = false;
				this.app.project.notifyChanged([dirname(s.path)]);
			} catch (error) {
				this.app.notifications.error(t('Changes of a guest could not be saved in "{0}"', s.doc), nativeErrorMessage(error));
			}
		}));
	}

	/** A guest saves: the file is written here. */
	async save(guest: string, doc: string): Promise<void> {
		const s = this.#texts.get(doc);
		if (!s?.users.has(guest)) throw new Error(t('This file is not there any more'));
		if (s.open) await this.app.documents.save(s.open.document.id);
		else await this.#write(s);
	}

	close(guest: string, doc: string): void {
		const s = this.#texts.get(doc);
		if (s?.users.delete(guest) && !s.users.size) this.#drop(s);
	}

	left(guest: string): void {
		for (const s of [...this.#texts.values()]) this.close(guest, s.doc);
	}

	#drop(s: Shared): void {
		this.#texts.delete(s.doc);
		if (s.unwritten) void this.#write(s);
		this.#take(s);
		this.#unbind(s);
	}

	#gone(path: string): void {
		for (const s of [...this.#texts.values()]) {
			if (!isUnder(s.path, path)) continue;
			clearTimeout(s.timer);
			s.unwritten = false;
			this.#texts.delete(s.doc);
			this.#unbind(s);
			for (const guest of s.users) this.on.send(guest, { t: 'closed', doc: s.doc });
		}
	}

	/** Writes what guests changed in files under a path, before those are moved. */
	async settle(path: string): Promise<void> {
		await Promise.all([...this.#texts.values()].filter((s) => isUnder(s.path, path)).map((s) => this.#write(s)));
	}

	/** Lets go of all texts. What guests changed is written. */
	async dispose(): Promise<void> {
		this.#over = true;
		for (const sub of this.#subs) sub.dispose();
		const all = [...this.#texts.values()];
		for (const s of all) this.#drop(s);
		await Promise.all(all.map((s) => s.writing));
	}
}
