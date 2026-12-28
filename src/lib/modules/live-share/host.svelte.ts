import type { Application } from '#lib/app/application.svelte.ts';
import { createPath, nativeErrorMessage } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename, dirname, relative, samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { HostTexts } from './host-texts';
import { identity } from './identity';
import { formatLink, newLink } from './link';
import { DirectWire, type Lane, type Wire } from './peer';
import type { People } from './people.svelte';
import { Presence } from './presence.svelte';
import { canRun, cleanPlace, HOST, type Access, type Person, type Profile, type ShareInfo, type ToGuest } from './protocol';
import { parsePatterns, SharedFolder } from './shared-folder';
import { HostSignal, meet, type Line, type Met } from './signal';

export interface JoinRequest {
	n: number;
	profile: Profile;
	code: string;
	/** Seen before with the same key; a known name with another key; or neither. */
	seen: 'known' | 'other' | 'new';
	connecting: boolean;
}

export interface GuestChange {
	doc: string;
	by: string;
	kind: 'edited' | 'created' | 'renamed' | 'deleted';
	/** Can run something here, or make a tool run it. */
	runs: boolean;
}

interface Guest {
	id: string;
	profile: Profile;
	access: Access;
	wire: Wire;
	/** File requests that are not answered yet. */
	busy: number;
}

const MOST_BUSY = 64;

export interface HostOptions {
	root: string;
	only?: string;
}

/** A Live Share session of which this window is the host. */
export class HostSession {
	readonly kind = 'host';
	share = $state.raw<ShareInfo>({ id: 0, name: '' });
	/** Another folder is open here now: guests see nothing until it is shared too. */
	paused = $state(false);
	link = $state.raw<{ url: string; until: number } | undefined>(undefined);
	requests = $state.raw<JoinRequest[]>([]);
	guests = $state.raw<Person[]>([]);
	changes = $state.raw<GuestChange[]>([]);
	readonly presence: Presence;

	#folder: SharedFolder;
	#texts: HostTexts;
	#signal: HostSignal | undefined;
	#met = new Map<number, { line: Line; met: Met }>();
	#guests = new Map<string, Guest>();
	#count = 0;
	#subs: { dispose(): void }[] = [];
	#asked: { close(): void } | undefined;
	#over = false;

	constructor(
		private readonly app: Application,
		private readonly people: People,
		options: HostOptions,
		private readonly ended: () => void
	) {
		this.presence = new Presence(app, HOST, {
			tell: (place) => this.#all({ t: 'at', by: HOST, ...(this.paused ? {} : place) }),
			docOf: (path) => this.#docOf(path),
			pathOf: (doc) => (this.#folder.shows(doc) ? this.#folder.path(doc) : undefined)
		});
		this.#folder = this.#set(options);
		this.#texts = this.#makeTexts();
		this.presence.setPeople([this.#self()]);
		this.#subs.push(
			app.project.onDidChange((root) => this.#moved(root)),
			app.project.onDidChangeFiles((folders) => {
				if (this.paused) return;
				const rels = folders.map((f) => (samePath(f, this.#folder.options.root) ? '' : this.#docOf(f))).filter((f): f is string => f !== undefined);
				if (rels.length) this.#all({ t: 'changed', folders: rels.slice(0, 200) });
			}),
			app.settings.onDidChange(({ keys }) => {
				// What is hidden from now on is hidden at once.
				if (keys.includes('liveShare.hidden')) this.#folder.options.hidden = this.#hidden();
			})
		);
	}

	#hidden(): string[] {
		return parsePatterns(this.app.settings.get('liveShare.hidden') ?? '');
	}

	#set({ root, only }: HostOptions): SharedFolder {
		if (isRemotePath(root)) throw new Error(t('Only files of this device can be shared'));
		const name = (only ?? basename(root)).replace(/[\\/:]/g, '') || 'Folder';
		this.share = { id: this.share.id + 1, name, only };
		return new SharedFolder({ root, only, hidden: this.#hidden() });
	}

	#makeTexts(): HostTexts {
		return new HostTexts(this.app, this.#folder, this.presence, { send: (id, message) => this.#send(id, message), changed: (doc, id) => this.#note(doc, id, 'edited') });
	}

	#docOf(path: string): string | undefined {
		if (this.paused) return undefined;
		const rel = relative(this.#folder.options.root, path)?.replace(/\\/g, '/');
		return rel && this.#folder.shows(rel) ? rel : undefined;
	}

	#self(): Person {
		return { id: HOST, ...this.people.profile, access: 'edit' };
	}

	// ---- the link and who comes with it ----

	async makeLink(): Promise<void> {
		this.endLink();
		const link = newLink();
		const signal = new HostSignal(link, this.app.settings.get('liveShare.minutes') ?? 5, {
			guest: (n, line) => void this.#comes(n, line),
			gone: (n) => this.#forget(n),
			ended: () => {
				if (this.#signal === signal) this.endLink();
			}
		});
		this.#signal = signal;
		const until = await signal.start();
		if (this.#over || this.#signal !== signal) return signal.end();
		this.link = { url: formatLink(link), until };
	}

	endLink(): void {
		this.#signal?.end();
		this.#signal = undefined;
		this.link = undefined;
		this.#met.clear();
		this.requests = [];
	}

	async #comes(n: number, line: Line): Promise<void> {
		const signal = this.#signal;
		try {
			if (this.#guests.size >= (this.app.settings.get('liveShare.guests') ?? 8)) throw new Error('Full');
			const link = this.link && (await import('./link')).parseLink(this.link.url);
			if (!link) throw new Error('No link');
			const met = await meet('host', line, link, await identity(), this.people.profile);
			if (this.#signal !== signal) return;
			this.#met.set(n, { line, met });
			this.requests = [...this.requests, { n, profile: met.profile, code: met.code, seen: this.people.seen(met.id, met.profile.name), connecting: false }];
			this.people.asks(met.profile.name);
		} catch (error) {
			this.app.log.info(`Live Share: somebody could not join: ${String(error)}`);
			signal?.drop(n);
		}
	}

	#forget(n: number): void {
		const request = this.requests.find((r) => r.n === n);
		if (request?.connecting) return;
		this.#met.delete(n);
		this.requests = this.requests.filter((r) => r.n !== n);
	}

	async refuse(n: number): Promise<void> {
		const known = this.#met.get(n);
		await known?.line.send({ t: 'denied' });
		this.#signal?.drop(n);
		this.#forget(n);
	}

	/** Only now this device's addresses are told, to this guest alone. */
	async admit(n: number, access: Access): Promise<void> {
		const known = this.#met.get(n);
		const signal = this.#signal;
		if (!known) return;
		this.requests = this.requests.map((r) => (r.n === n ? { ...r, connecting: true } : r));
		const wire = new DirectWire(this.people.iceServers());
		try {
			await known.line.send({ t: 'offer', sdp: await wire.offer() });
			const answer = await known.line.receive(60_000);
			if (typeof answer.sdp !== 'string') throw new Error(t('The other side does not answer'));
			await wire.accept(answer.sdp);
			await wire.connected();
			if (this.#over) return wire.close();
			this.people.remember(known.met.id, known.met.profile.name);
			this.add(known.met.profile, access, wire);
		} catch (error) {
			wire.close();
			this.app.notifications.error(t('"{0}" could not join', known.met.profile.name), nativeErrorMessage(error));
		}
		this.#met.delete(n);
		this.requests = this.requests.filter((r) => r.n !== n);
		signal?.drop(n);
	}

	// ---- guests ----

	/** Somebody who was let in, over a connection that works. */
	add(profile: Profile, access: Access, wire: Wire): string {
		const id = `g${++this.#count}`;
		const guest: Guest = { id, profile, access, wire, busy: 0 };
		this.#guests.set(id, guest);
		wire.onclose = () => this.#left(id);
		wire.listen((lane, message) => this.#hear(guest, lane, message));
		this.#tellPeople();
		this.#send(id, { t: 'welcome', you: id, people: this.presence.people });
		this.#send(id, this.paused ? { t: 'paused' } : { t: 'share', share: this.share });
		this.#send(id, { t: 'at', by: HOST, ...(this.paused ? {} : this.presence.own) });
		return id;
	}

	setAccess(id: string, access: Access): void {
		const guest = this.#guests.get(id);
		if (!guest) return;
		guest.access = access;
		this.#tellPeople();
	}

	remove(id: string): void {
		this.#send(id, { t: 'bye', reason: 'removed' });
		this.#guests.get(id)?.wire.close();
		this.#left(id);
	}

	#left(id: string): void {
		const guest = this.#guests.get(id);
		if (!guest) return;
		this.#guests.delete(id);
		this.#texts.left(id);
		this.#tellPeople();
		if (!this.#over) this.app.notifications.info(t('"{0}" left', guest.profile.name));
	}

	#tellPeople(): void {
		this.guests = [...this.#guests.values()].map(({ id, profile, access }) => ({ id, ...profile, access }));
		this.presence.setPeople([this.#self(), ...this.guests]);
		this.#all({ t: 'people', people: this.presence.people });
	}

	#send(id: string, message: ToGuest): void {
		this.#guests.get(id)?.wire.send('live', message);
	}

	#all(message: ToGuest, except?: string): void {
		for (const id of this.#guests.keys()) if (id !== except) this.#send(id, message);
	}

	#hear(guest: Guest, lane: Lane, m: Record<string, unknown>): void {
		if (!this.#guests.has(guest.id)) return;
		if (lane === 'files') return void this.#files(guest, m);
		const here = !this.paused && m.share === this.share.id;
		const texts = this.#texts;
		if (m.t === 'at') {
			const place = this.paused ? {} : cleanPlace(m);
			if (place.doc && !this.#folder.shows(place.doc)) return;
			this.presence.at(guest.id, place);
			this.#all({ t: 'at', by: guest.id, ...place }, guest.id);
		} else if (m.t === 'open' || m.t === 'save') {
			const n = Number(m.n);
			const fail = (error: unknown) => this.#send(guest.id, { t: 'failed', n, error: this.#why(error) });
			if (!here) return fail(new Error(t('Sharing is paused')));
			if (guest.busy >= MOST_BUSY) return fail(new Error(t('Too many requests')));
			guest.busy++;
			const work =
				m.t === 'open'
					? texts.open(guest.id, String(m.doc)).then((opened) => this.#send(guest.id, { t: 'opened', n, ...opened }))
					: guest.access === 'edit'
						? texts.save(guest.id, String(m.doc)).then(() => this.#send(guest.id, { t: 'saved', n }))
						: Promise.reject(new Error(t('You can only view this')));
			void work.catch(fail).finally(() => {
				guest.busy--;
				// Left while the file was read.
				if (!this.#guests.has(guest.id)) texts.left(guest.id);
			});
		} else if (m.t === 'close' && here) texts.close(guest.id, String(m.doc));
		else if (m.t === 'push' && here && Array.isArray(m.changes)) texts.push(guest.id, String(m.doc), Number(m.version), m.changes, guest.access === 'edit');
	}

	/** Answers a request for files. The folder checks every path; here is checked who may change something. */
	async #files(guest: Guest, m: Record<string, unknown>): Promise<void> {
		const answer = (value: object) => guest.wire.send('files', { n: m.n, ...value });
		if (guest.busy >= MOST_BUSY) return answer({ error: t('Too many requests') });
		guest.busy++;
		try {
			if (this.paused || m.share !== this.share.id) throw new Error(t('Sharing is paused'));
			answer({ value: (await this.#request(guest, String(m.method), (m.params ?? {}) as Record<string, unknown>)) ?? null });
		} catch (error) {
			answer({ error: this.#why(error) });
		} finally {
			guest.busy--;
		}
	}

	async #request(guest: Guest, method: string, p: Record<string, unknown>): Promise<unknown> {
		const folder = this.#folder;
		const rel = (key: string) => {
			if (typeof p[key] !== 'string') throw new Error(`Missing ${key}`);
			return p[key];
		};
		if (method === 'fs.shares') return [this.share.name];
		if (p.share !== this.share.name) throw new Error(t('The host does not share this'));
		if (method === 'fs.list') return folder.list(rel('path'), p.showHidden === true);
		if (method === 'fs.stat') return folder.stat(rel('path'));
		if (method === 'fs.read') return folder.read(rel('path'), Number(p.offset) || 0, Number(p.length) || 0);
		if (guest.access !== 'edit') throw new Error(t('You can only view this'));
		const changed = (...rels: string[]) => this.app.project.notifyChanged([...new Set(rels.map((r) => dirname(folder.path(r))))]);
		if (method === 'fs.write') {
			const path = rel('path');
			await folder.write(path, rel('data'), p.first !== false, p.last !== false);
			if (p.last === false) return null;
			this.#note(path, guest.id, 'created');
			changed(path);
			return null;
		}
		if (folder.options.only) throw new Error(t('The host shares only this file'));
		if (method === 'fs.mkdir') {
			const path = rel('path');
			if (await folder.check(path)) throw new Error(t('This name is taken'));
			await createPath(folder.path(path), true);
			this.#note(path, guest.id, 'created');
			changed(path);
		} else if (method === 'fs.rename') {
			const [from, to] = [rel('from'), rel('to')];
			const real = await folder.check(from);
			const target = await folder.check(to);
			if (!real) throw new Error(t('This file is not there any more'));
			if (target && target !== real) throw new Error(t('This name is taken'));
			await this.#texts.settle(folder.path(from));
			// Without what plugins do on a rename (such as converting): nobody here asked for that.
			await this.app.files.rename(folder.path(from), folder.path(to), { participants: false });
			this.#note(to, guest.id, 'renamed');
		} else if (method === 'fs.delete') {
			const paths = Array.isArray(p.paths) ? p.paths.map(String).slice(0, 1000) : [];
			for (const path of paths) if (!(await folder.check(path))) throw new Error(t('This file is not there any more'));
			for (const path of paths) await this.#texts.settle(folder.path(path));
			// To the trash, where the host can get it back.
			await this.app.files.delete(paths.map((r) => folder.path(r)));
			for (const path of paths) this.#note(path, guest.id, 'deleted');
		} else throw new Error(t('This cannot be done in a Live Share session'));
		return null;
	}

	/** What went wrong, without where the folder is on this device. */
	#why(error: unknown): string {
		return nativeErrorMessage(error).replaceAll(this.#folder.options.root, this.share.name).slice(0, 500);
	}

	#note(doc: string, id: string, kind: GuestChange['kind']): void {
		const by = this.#guests.get(id)?.profile.name ?? '';
		if (this.changes.some((c) => c.doc === doc && c.by === by && (c.kind === kind || (kind === 'edited' && c.kind === 'created')))) return;
		this.changes = [{ doc, by, kind, runs: canRun(doc) }, ...this.changes].slice(0, 300);
	}

	pathOf(doc: string): string {
		return this.#folder.path(doc);
	}

	// ---- another folder ----

	/** The host never waits for guests: it opens what it wants, and they see nothing of that. */
	#moved(root: string | undefined): void {
		if (this.#folder.options.only) return;
		const back = !!root && samePath(root, this.#folder.options.root);
		this.#asked?.close();
		if (back === !this.paused) return;
		if (back) return this.#resume();
		this.paused = true;
		void this.#texts.dispose();
		this.#all({ t: 'paused' });
		this.presence.places.clear();
		if (!root) return;
		this.#asked = this.app.notifications.notify({
			severity: 'info',
			title: t('Live Share is paused'),
			message: t('You opened "{0}". Your guests do not see it unless you share it too.', basename(root)),
			timeout: 0,
			actions: [{ label: t('Share This One Too'), primary: true, run: () => this.shareOpen() }]
		});
	}

	#resume(): void {
		this.paused = false;
		this.#texts = this.#makeTexts();
		this.#all({ t: 'share', share: this.share });
	}

	/** Shares the folder that is open now. Guests are asked again whether they trust it. */
	shareOpen(): void {
		const { root } = this.app.project;
		if (!root || !this.paused) return;
		this.#asked?.close();
		try {
			this.#folder = this.#set({ root });
		} catch (error) {
			return void this.app.notifications.warn(nativeErrorMessage(error));
		}
		this.changes = [];
		this.#resume();
	}

	stop(): void {
		if (this.#over) return;
		this.#over = true;
		this.#asked?.close();
		this.endLink();
		this.#all({ t: 'bye', reason: 'ended' });
		for (const guest of [...this.#guests.values()]) guest.wire.close();
		this.#guests.clear();
		for (const sub of this.#subs) sub.dispose();
		void this.#texts.dispose();
		this.presence.dispose();
		this.ended();
	}
}
