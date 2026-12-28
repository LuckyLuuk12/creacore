import { rebaseUpdates, type Update } from '@codemirror/collab';
import { ChangeSet, Text } from '@codemirror/state';
import { difference } from '#lib/modules/text-files/edits.ts';

/** An update as it is sent. */
export interface WireUpdate {
	/** Who made it. The host fills this in: nobody can pass for another. */
	by: string;
	changes: unknown;
}

/** Larger text is only viewed. */
export const MAX_TEXT = 8 * 1024 * 1024;
/** So many past updates are kept for who is behind. */
const KEEP = 4000;

export const lines = (text: string): Text => Text.of(text.split(/\r\n?|\n/));

/**
 * One shared text on the host's side, which decides the order of all edits.
 * An edit made without knowing the latest ones is moved over those.
 */
export class TextRoom {
	doc: Text;
	#base = 0;
	#updates: Update[] = [];

	constructor(text: string) {
		this.doc = lines(text);
	}

	get version(): number {
		return this.#base + this.#updates.length;
	}

	/** Takes edits made in `version`. Returns what was added; throws when they do not fit the text. */
	push(by: string, version: number, changes: readonly unknown[]): WireUpdate[] {
		if (!Number.isInteger(version) || version < this.#base || version > this.version) throw new RangeError('Unknown version');
		let fresh: readonly Update[] = changes.map((c) => ({ changes: ChangeSet.fromJSON(c), clientID: by }));
		// One at a time, as the participants do it: moved over several at once, edits in one place can end up in another order.
		for (const update of this.#updates.slice(version - this.#base)) fresh = rebaseUpdates(fresh, [update]);
		// All or nothing.
		let doc = this.doc;
		for (const update of fresh) doc = update.changes.apply(doc);
		if (doc.length > MAX_TEXT) throw new RangeError('The text gets too long');
		this.doc = doc;
		this.#updates.push(...fresh);
		if (this.#updates.length > 2 * KEEP) this.#base += this.#updates.splice(0, this.#updates.length - KEEP).length;
		return fresh.map((u) => ({ by, changes: u.changes.toJSON() as unknown }));
	}

	/** Makes the text this one, with an edit of only what differs. */
	replace(by: string, text: string): WireUpdate[] {
		const change = difference(this.doc.toString(), lines(text).toString());
		return change ? this.push(by, this.version, [ChangeSet.of(change, this.doc.length).toJSON()]) : [];
	}
}
