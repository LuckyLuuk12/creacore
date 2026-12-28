import { collab, getSyncedVersion, receiveUpdates, sendableUpdates } from '@codemirror/collab';
import { ChangeSet, EditorState, type Extension, type Transaction } from '@codemirror/state';
import { difference } from '#lib/modules/text-files/edits.ts';
import type { LiveText, LiveView } from '#lib/modules/text-files/model.svelte.ts';
import { lines, type WireUpdate } from './text-room';

export interface TextPeerOptions {
	me: string;
	version: number;
	text: string;
	/** Sends edits to the host. They come back through `receive`, among those of others. */
	push(version: number, changes: unknown[]): void;
	/** The text here is another one now. */
	changed(text: string, own: boolean): void;
	/** Edits that an editor other than the code editor made, or holds back. */
	pull?(): string | undefined;
	/** Everything that was typed here is with the host now. */
	settled?(): void;
	extension?: Extension;
	save?(): Promise<void>;
}

/**
 * One participant's copy of a shared text. Edits show at once and are sent
 * one batch at a time; edits of others are moved over those still on their
 * way. The code editors that show the text follow it, and each keeps its own
 * undo history, in which the edits of others are not steps.
 */
export class TextPeer implements LiveText {
	#state: EditorState;
	#views = new Set<LiveView>();
	#sending = false;

	readonly extension: Extension | undefined;
	readonly save: (() => Promise<void>) | undefined;

	constructor(private readonly options: TextPeerOptions) {
		this.extension = options.extension;
		this.save = options.save;
		this.#state = this.#create(options.version, options.text);
	}

	#create(version: number, text: string): EditorState {
		return EditorState.create({ doc: lines(text), extensions: collab({ startVersion: version, clientID: this.options.me }) });
	}

	get text(): string {
		return this.#state.doc.toString();
	}

	/** Whether edits from here have not reached the host yet. */
	get waiting(): boolean {
		return sendableUpdates(this.#state).length > 0;
	}

	show(view: LiveView): () => void {
		this.#views.add(view);
		return () => this.#views.delete(view);
	}

	edit(changes: ChangeSet, from: LiveView): void {
		if (changes.length !== this.#state.doc.length) return queueMicrotask(() => this.take(from.text()));
		this.#apply(this.#state.update({ changes }), true, from);
		this.#send();
	}

	/** Takes over a text that was changed without telling how. */
	take(text: string): void {
		const change = difference(this.text, lines(text).toString());
		if (!change) return;
		this.#apply(this.#state.update({ changes: change }), true);
		this.#send();
	}

	receive(updates: readonly WireUpdate[]): void {
		const own = this.options.pull?.();
		if (own !== undefined) this.take(own);
		if (updates.some((u) => u.by === this.options.me)) this.#sending = false;
		for (const { by, changes } of updates) this.#apply(receiveUpdates(this.#state, [{ clientID: by, changes: ChangeSet.fromJSON(changes) }]), false);
		this.#send();
		if (!this.waiting) this.options.settled?.();
	}

	/** Starts again from what the host has. */
	reset(version: number, text: string): void {
		const change = difference(this.text, lines(text).toString());
		const changes = change && ChangeSet.of(change, this.#state.doc.length);
		this.#state = this.#create(version, text);
		this.#sending = false;
		if (changes) this.#tell(changes, false);
	}

	#apply(transaction: Transaction, own: boolean, from?: LiveView): void {
		this.#state = transaction.state;
		if (!transaction.changes.empty) this.#tell(transaction.changes, own, from);
	}

	#tell(changes: ChangeSet, own: boolean, from?: LiveView): void {
		for (const view of this.#views) if (view !== from) view.apply(changes);
		this.options.changed(this.text, own);
	}

	#send(): void {
		if (this.#sending) return;
		const updates = sendableUpdates(this.#state);
		if (!updates.length) return;
		this.#sending = true;
		// One change for all that was typed meanwhile; the next batch waits for this one.
		this.options.push(
			getSyncedVersion(this.#state),
			updates.map((u) => u.changes.toJSON() as unknown)
		);
	}
}
