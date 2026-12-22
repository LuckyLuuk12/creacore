import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { basename, dirname, extname, isUnder, join, relative } from '#lib/core/paths/paths.ts';
import { pictureSize, thumbnailKind } from '#lib/app/thumbnails.ts';
import { vaultRoot } from '#lib/modules/markdown/vault.ts';
import { copyInto } from '#lib/app/external-files.ts';
import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { addCards, EMPTY_BOARD, FILE_SIZE, freePlace, newId, parseBoard, writeBoard, type Board, type Card, type Line, type Point } from './canvas';

const MAX_UNDO = 200;

/**
 * A board on top of its file's text, which stays the document (saving,
 * searching and Local History see it). Views of one document share it.
 */
export class BoardModel {
	board = $state.raw<Board>(EMPTY_BOARD);
	/** Why the text is not a board. */
	error = $state<string>();
	/** Ids of selected cards and lines. */
	selection = $state.raw<ReadonlySet<string>>(new Set());
	canUndo = $state(false);
	canRedo = $state(false);

	readonly cards = $derived(new Map(this.board.nodes.map((n) => [n.id, n])));
	readonly selectedCards = $derived(this.board.nodes.filter((n) => this.selection.has(n.id)));

	#written: string | undefined;
	#undo: Board[] = [];
	#redo: Board[] = [];

	constructor(
		private readonly app: Application,
		private readonly document: EditorDocument
	) {}

	get file(): TextFileModel {
		return this.document.model as TextFileModel;
	}
	get path(): string | undefined {
		return this.document.resource;
	}
	get root(): string | undefined {
		return vaultRoot(this.app, this.path);
	}

	/** Reads the text when it is not what this model wrote. */
	sync(): void {
		const { text } = this.file;
		if (text === this.#written) return;
		try {
			this.board = parseBoard(text);
			this.error = undefined;
		} catch (error) {
			this.error = nativeErrorMessage(error);
			return;
		}
		this.#written = text;
		this.#undo = [];
		this.#redo = [];
		this.#flags();
	}

	#flags(): void {
		this.canUndo = this.#undo.length > 0;
		this.canRedo = this.#redo.length > 0;
	}

	#write(board: Board): void {
		this.board = board;
		this.#written = writeBoard(board);
		this.file.text = this.#written;
		const ids = new Set([...board.nodes, ...board.edges].map((n) => n.id));
		if ([...this.selection].some((id) => !ids.has(id))) this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
		this.#flags();
		this.document.dirty = true;
		this.app.documents.notifyContentChanged(this.document);
	}

	apply(board: Board): void {
		if (board === this.board || this.file.readOnly || this.error) return;
		this.#undo.push(this.board);
		if (this.#undo.length > MAX_UNDO) this.#undo.shift();
		this.#redo = [];
		this.#write(board);
	}

	/** Takes back the last change without offering it to Redo (an empty card that was never written in). */
	discard(): void {
		const board = this.#undo.pop();
		if (board) this.#write(board);
	}

	undo(): void {
		const board = this.#undo.pop();
		if (!board) return;
		this.#redo.push(this.board);
		this.#write(board);
	}

	redo(): void {
		const board = this.#redo.pop();
		if (!board) return;
		this.#undo.push(this.board);
		this.#write(board);
	}

	add(cards: Card[], lines: Line[] = []): void {
		this.apply(addCards(this.board, cards, lines));
		this.selection = new Set(cards.map((c) => c.id));
	}

	/** Absolute path of a file card's file. */
	pathOf(card: Card): string | undefined {
		return card.file && this.root ? join(this.root, ...card.file.split('/')) : undefined;
	}

	/** The cards files were last added as: the view goes there when they are out of sight. */
	added = $state.raw<readonly string[]>([]);

	/** File cards for paths. Files outside the open folder are copied next to the board, as a board can only name files inside it. */
	async addFiles(paths: string[], at?: Point): Promise<void> {
		const { root, path: own } = this;
		if (!root || !own) {
			this.app.notifications.warn('Save the board first', 'Files on a board are found from the place of the board.');
			return;
		}
		const files: string[] = [];
		for (const path of paths) {
			if (isUnder(path, root)) files.push(path);
			else files.push(...(await copyInto(this.app, [{ path }], dirname(own))));
		}
		let next = this.board;
		const added: string[] = [];
		const origin = at ?? this.#below();
		for (const path of files) {
			const size = await cardSize(path);
			const card: Card = { id: newId(), type: 'file', file: (relative(root, path) ?? basename(path)).replace(/\\/g, '/'), ...freePlace(next, size, origin), ...size };
			next = addCards(next, [card]);
			added.push(card.id);
		}
		this.apply(next);
		this.selection = new Set(added);
		this.added = added;
	}

	/** Below everything on the board, at its left. */
	#below(): Point {
		const { nodes } = this.board;
		if (!nodes.length) return { x: 0, y: 0 };
		return { x: Math.min(...nodes.map((n) => n.x)), y: Math.max(...nodes.map((n) => n.y + n.height)) + 40 };
	}
}

async function cardSize(path: string): Promise<{ width: number; height: number }> {
	const kind = thumbnailKind(path);
	const size = kind === 'image' ? await pictureSize(path).catch(() => undefined) : undefined;
	if (size && size[0] > 0 && size[1] > 0) {
		const scale = Math.min(1, 400 / Math.max(...size));
		return { width: Math.max(60, Math.round(size[0] * scale)), height: Math.max(60, Math.round(size[1] * scale)) };
	}
	if (kind === 'video') return { width: 400, height: 225 };
	const card = cardKind(path);
	if (card === 'audio') return { width: 320, height: 90 };
	if (card === 'file') return { width: 240, height: 80 };
	return FILE_SIZE;
}

export type CardKind = 'image' | 'video' | 'audio' | 'note' | 'model' | 'file';

const KINDS: [CardKind, string[]][] = [
	['image', ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif']],
	['video', ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv', '3gp']],
	['audio', ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac']],
	['note', ['md', 'markdown', 'mdown', 'mkd']],
	['model', ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf', 'dae']]
];

/** How a file shows on a board; anything else is its icon and name. */
export function cardKind(path: string): CardKind {
	const ext = extname(path);
	return KINDS.find(([, extensions]) => extensions.includes(ext))?.[0] ?? 'file';
}

export function cardTitle(card: Card): string {
	return card.type === 'file' ? basename(card.file ?? '') : card.type === 'link' ? (card.url ?? '') : (card.label ?? card.type);
}

const models = new WeakMap<EditorDocument, BoardModel>();

export function boardOf(app: Application, document: EditorDocument): BoardModel {
	let model = models.get(document);
	if (!model) models.set(document, (model = new BoardModel(app, document)));
	return model;
}
