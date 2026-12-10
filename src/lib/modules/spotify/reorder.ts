/**
 * Puts a playlist in a new order on Spotify, safely:
 *
 * - Only Spotify's "move a range of items" request is used. A move cannot
 *   remove an item, so however a reorder ends (finished, cancelled, a lost
 *   connection, the app closed) every song is still there, with its "date
 *   added". Replacing all items would be faster but would reset those dates
 *   and could lose songs if it stopped halfway.
 * - The order to reach is computed from what Spotify has right now, and
 *   checked against it afterwards: moves that went missing or were applied
 *   twice (a retry after a lost answer) are corrected in another pass.
 * - Songs added or removed elsewhere meanwhile are respected: removed ones
 *   are not brought back, added ones go to the end.
 */
import { canonical, missing, planMoves, rebase, type PlaylistItem } from './arrange';
import { listItems, spotifyBackend } from './api';

export interface ReorderProgress {
	done: number;
	total: number;
	message: string;
}

export interface ReorderResult {
	/** Moves sent to Spotify. */
	moves: number;
	/** URIs that were in the playlist at the start and are not at the end (removed elsewhere). */
	missing: string[];
	items: PlaylistItem[];
	snapshot: string;
}

export class ReorderCancelled extends Error {
	constructor() {
		super('Reordering was stopped. Every song is still in the playlist; continue or undo it from the playlist.');
	}
}

const PASSES = 3;

export async function reorder(options: {
	account: string;
	playlist: string;
	/** Item keys in the wanted order. */
	desired: string[];
	signal?: AbortSignal;
	onProgress?: (progress: ReorderProgress) => void;
}): Promise<ReorderResult> {
	const { account, playlist, desired, signal, onProgress } = options;
	const backend = spotifyBackend();
	let original: (string | null)[] | undefined;
	let sent = 0;
	for (let pass = 1; pass <= PASSES; pass++) {
		onProgress?.({ done: 0, total: 0, message: pass === 1 ? 'Reading the playlist…' : 'Checking the result…' });
		const { items, snapshot } = await listItems(account, playlist);
		original ??= items.map((i) => i.uri);
		const current = items.map((i) => i.key);
		const moves = planMoves(current, canonical(rebase(current, desired)));
		if (!moves.length) return { moves: sent, missing: missing(original, items.map((i) => i.uri)), items, snapshot };
		let snap = snapshot;
		for (let i = 0; i < moves.length; i++) {
			if (signal?.aborted) throw new ReorderCancelled();
			const move = moves[i]!;
			snap = (await backend.move(account, playlist, move.start, move.before, move.length, snap)) || snap;
			sent++;
			onProgress?.({ done: i + 1, total: moves.length, message: `Moving songs: ${i + 1} of ${moves.length}` });
		}
	}
	throw new Error('The playlist kept changing while it was being reordered. Every song is still in it; try again.');
}
