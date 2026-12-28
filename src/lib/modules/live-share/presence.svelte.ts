import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { Application } from '#lib/app/application.svelte.ts';
import { colourOf, type Person, type Place } from './protocol';

/** Cursors are told at most this often. */
const PACE = 80;

/** Who takes part, where they are, and whom this person follows. */
export class Presence {
	people = $state.raw<Person[]>([]);
	places = new SvelteMap<string, Place>();
	following = $state<string | undefined>(undefined);
	#listeners = new Set<() => void>();
	#own: Place = {};
	#timer: ReturnType<typeof setTimeout> | undefined;
	#stop: () => void;
	/** The file that following opened, which is not a step of one's own. */
	#led: string | undefined;

	constructor(
		private readonly app: Application,
		readonly me: string,
		private readonly to: {
			/** Tells the others. */
			tell(place: Place): void;
			/** The shared file with this path, if it is one. */
			docOf(path: string): string | undefined;
			pathOf(doc: string): string | undefined;
		}
	) {
		this.#stop = $effect.root(() => {
			$effect(() => {
				const path = this.app.editorArea.activeDocument?.resource;
				const doc = path ? this.to.docOf(path) : undefined;
				// Going to another file oneself ends following; starting to follow does not.
				untrack(() => {
					if (this.following && path && doc !== this.#led) this.following = undefined;
					if (doc !== this.#own.doc) this.mine({ doc });
				});
			});
		});
	}

	person(id: string): Person | undefined {
		return this.people.find((p) => p.id === id);
	}

	get others(): Person[] {
		return this.people.filter((p) => p.id !== this.me);
	}

	setPeople(people: Person[]): void {
		this.people = people;
		for (const id of this.places.keys()) if (!this.person(id)) this.places.delete(id);
		if (this.following && !this.person(this.following)) this.following = undefined;
		this.#changed();
	}

	/** Where this person is now. */
	mine(place: Place): void {
		this.#own = place;
		this.#timer ??= setTimeout(() => {
			this.#timer = undefined;
			this.to.tell(this.#own);
		}, PACE);
	}

	get own(): Place {
		return this.#own;
	}

	at(id: string, place: Place): void {
		if (id === this.me || !this.person(id)) return;
		this.places.set(id, place);
		this.#changed();
		if (id === this.following) void this.#go();
	}

	follow(id: string | undefined): void {
		this.following = id === this.following ? undefined : id;
		if (this.following) void this.#go();
		this.#changed();
	}

	async #go(): Promise<void> {
		const doc = this.places.get(this.following!)?.doc;
		const path = doc && this.to.pathOf(doc);
		if (!path || doc === this.#own.doc) return;
		this.#led = doc;
		await this.app.run('file.openPath', path);
	}

	/** Cursors of others in a file. */
	cursors(doc: string): { id: string; name: string; colour: string; anchor: number; head: number }[] {
		const list = [];
		for (const [id, place] of this.places) {
			const person = this.person(id);
			if (person && place.doc === doc && place.head !== undefined) list.push({ id, name: person.name, colour: colourOf(id), anchor: place.anchor ?? place.head, head: place.head });
		}
		return list;
	}

	listen(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#changed(): void {
		for (const listener of this.#listeners) listener();
	}

	dispose(): void {
		clearTimeout(this.#timer);
		this.#stop();
		this.places.clear();
		this.people = [];
		this.#changed();
	}
}
