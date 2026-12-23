import { readBytes, statPath, writeBytes } from '#lib/app/native-project.ts';
import { Digits, type Action, type Plain } from '#lib/modules/data-tree/node.ts';
import { clone, make, readAs, readNbt, setNumbers, TYPES, writeNbt, type NbtFile, type NbtNode, type Type } from './nbt';

interface Step {
	undo(): void;
	redo(): void;
}

/** An NBT file that is being changed. Steps change the nodes themselves: these files can be large. */
export class NbtModel {
	file = $state.raw<NbtFile>();
	/** Another object after each change, with the same values in it. */
	root = $state.raw<NbtNode>();
	error = $state<string>();
	readOnly = $state(false);
	version = $state(0);
	#undo: Step[] = [];
	#redo: Step[] = [];
	#saved: Step | undefined;
	#loading: Promise<void> | undefined;
	/** Which version of the file is shown. */
	#stamp: string | undefined;
	path: string;
	/** Told of each change. */
	onchange: (() => void) | undefined;

	constructor(path: string) {
		this.path = path;
	}
	get dirty(): boolean {
		void this.version;
		return this.#undo.at(-1) !== this.#saved;
	}
	async #look(): Promise<string | undefined> {
		const entry = await statPath(this.path).catch(() => null);
		return entry ? `${entry.size} ${entry.modified}` : undefined;
	}
	/** Reads the file again when another program changed it. */
	async refresh(): Promise<void> {
		const stamp = await this.#look();
		if (stamp && stamp !== this.#stamp && this.#stamp && !this.dirty) await this.load(true);
	}
	load(again = false): Promise<void> {
		if (again) this.#loading = undefined;
		return (this.#loading ??= (async () => {
			try {
				const stamp = await this.#look();
				const file = await readNbt(new Uint8Array(await readBytes(this.path)));
				this.#stamp = stamp;
				this.file = file;
				this.root = file.root;
				[this.#undo, this.#redo, this.#saved] = [[], [], undefined];
				this.error = undefined;
				this.version++;
			} catch (error) {
				this.error = error instanceof Error ? error.message : typeof error === 'string' ? error : ((error as { message?: string } | undefined)?.message ?? 'The file cannot be read');
			}
		})());
	}
	async save(): Promise<void> {
		if (!this.file || !this.root) throw new Error('The file is not read yet');
		if (this.readOnly) throw new Error('This file can only be looked at');
		const at = this.#undo.at(-1);
		await writeBytes(this.path, await writeNbt({ ...this.file, root: this.root }));
		this.#stamp = await this.#look();
		this.#saved = at;
		this.version++;
	}
	#changed(): void {
		const root = { ...this.root! };
		for (const c of root.children!) c.parent = root;
		this.root = root;
		this.version++;
		this.onchange?.();
	}
	#do(step: Step): void {
		step.redo();
		this.#undo.push(step);
		this.#redo = [];
		this.#changed();
	}
	step(back: boolean): boolean {
		const step = (back ? this.#undo : this.#redo).pop();
		if (!step) return false;
		if (back) step.undo();
		else step.redo();
		(back ? this.#redo : this.#undo).push(step);
		this.#changed();
		return true;
	}

	/** Makes a change that something else than the tree worked out, as one step. */
	change(step: Step): void {
		if (this.readOnly) throw new Error('This file can only be looked at');
		this.#do(step);
	}
	/** Makes a change that the tree asks for. Throws in words when it cannot. */
	act(action: Action): void {
		if (this.readOnly) throw new Error('This file can only be looked at');
		const place = (parent: NbtNode, node: NbtNode, at: number): Step => {
			const number = () => parent.type === 'list' && parent.children!.forEach((c, i) => (c.key = i));
			return {
				redo: () => {
					node.parent = parent;
					parent.children!.splice(at, 0, node);
					number();
				},
				undo: () => {
					parent.children!.splice(at, 1);
					number();
				}
			};
		};
		if (action.do === 'add') {
			const parent = action.parent as NbtNode;
			const type = (TYPES as readonly string[]).includes(action.type ?? '') ? (action.type as Type) : 'string';
			const held = parent.type === 'list' ? parent.children![0]?.type : undefined;
			if (held && held !== type) throw new Error('A list holds values of one kind');
			const node = make(type, type === 'list' || type === 'compound' ? undefined : type === 'string' ? '' : readAs(type, /Array$/.test(type) ? '' : '0'));
			node.key = action.key ?? parent.children!.length;
			// A list of objects goes on with the names of the one before.
			if (type === 'compound' && held) for (const c of parent.children!.at(-1)!.children!) if (!c.children) node.children!.push({ ...clone(c), parent: node });
			return this.#do(place(parent, node, parent.children!.length));
		}
		const node = action.node as NbtNode;
		const parent = node.parent as NbtNode | undefined;
		if (action.do === 'set') {
			const text = action.value instanceof Digits ? action.value.text : String((action.value as Plain) ?? '');
			const next = readAs(node.type, text);
			const before = { value: node.value, data: node.data };
			return this.#do({
				redo: () => (typeof next === 'string' ? void (node.value = next) : setNumbers(node, next)),
				undo: () => (before.data ? setNumbers(node, before.data) : void (node.value = before.value))
			});
		}
		if (!parent) throw new Error('The outermost value stays');
		if (action.do === 'rename') {
			const before = node.key;
			return this.#do({ redo: () => (node.key = action.key), undo: () => (node.key = before) });
		}
		const at = parent.children!.indexOf(node);
		if (action.do === 'remove') {
			const { redo, undo } = place(parent, node, at);
			return this.#do({ redo: undo, undo: redo });
		}
		const copy = clone(node);
		if (parent.type === 'compound') {
			const taken = new Set(parent.children!.map((c) => c.key));
			for (let n = 2; taken.has(copy.key); n++) copy.key = `${node.key}${n}`;
		}
		this.#do(place(parent, copy, at + 1));
	}
}
