import type { Application } from '#lib/app/application.svelte.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { findPythons, startKernel, type Kernel, type KernelMessage, type Python, type Suggestion } from './kernel';
import { extensionOf, joined, languageName, lined, newCell, readNotebook, writeNotebook, type CellType, type Layout, type Notebook, type Output, type RawCell } from './notebook';

/** More text than this in one output is cut, so that a loop cannot fill the file. */
const MAX_STREAM = 1_000_000;

interface Answer {
	length: number;
	items: Suggestion[];
	text: string;
}

let nextKey = 1;
export class Cell {
	readonly key = nextKey++;
	type = $state<CellType>('code');
	source = $state('');
	outputs = $state.raw<Output[]>([]);
	count = $state<number | null>(null);
	state = $state<'idle' | 'waiting' | 'running'>('idle');
	/** Milliseconds the last run took. */
	took = $state<number>();
	folded = $state(false);
	raw: RawCell;
	/** Outputs go at the next one, as `clear_output(wait=True)` asks. */
	clearNext = false;
	constructor(raw: RawCell) {
		this.raw = raw;
		this.read(raw);
	}
	read(raw: RawCell): void {
		this.raw = raw;
		this.type = raw.cell_type;
		this.source = joined(raw.source);
		this.outputs = raw.outputs ?? [];
		this.count = raw.execution_count ?? null;
		this.folded = raw.metadata?.collapsed === true;
	}
}

/**
 * An open notebook. It belongs to the document and not to a tab, so that
 * cells go on running, and write their outputs, while another tab is shown.
 */
export class NotebookSession {
	cells = $state.raw<Cell[]>([]);
	error = $state<string>();
	language = $state('python');
	extension = $state('py');

	status = $state<'off' | 'starting' | 'ready' | 'busy'>('off');
	python = $state.raw<Python>();
	asking = $state.raw<{ cell: Cell; prompt: string; secret: boolean }>();

	#notebook: Notebook | undefined;
	#layout: Layout = { indent: 1, end: '\n' };
	#written: string | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#kernel: Kernel | undefined;
	#queue: Cell[] = [];
	#running: Cell | undefined;
	#started = 0;
	#allowed = false;
	#asked = 0;
	#asks = new Map<number, (answer: Answer | undefined) => void>();
	/** Outputs that `update_display` changes, by their name. */
	#shown = new Map<string, { cell: Cell; output: Output }>();

	constructor(
		readonly app: Application,
		readonly document: EditorDocument
	) {
		this.model.flush = () => this.flush();
	}

	get model(): TextFileModel {
		return this.document.model as TextFileModel;
	}
	get locked(): boolean {
		return this.model.readOnly || !this.model.loaded || !!this.error;
	}
	get runnable(): boolean {
		return this.language === 'python' || this.language === 'ipython';
	}

	/** Takes over text that changed elsewhere (the source, undo, the file). Cells that are the same stay. */
	read(text: string): void {
		if (text === this.#written || !this.model.loaded) return;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		this.#written = text;
		try {
			const { notebook, layout } = readNotebook(text);
			this.#notebook = notebook;
			this.#layout = layout;
			this.error = undefined;
			this.language = languageName(notebook);
			this.extension = extensionOf(notebook);
			const before = this.cells;
			const byId = new Map(before.filter((c) => c.raw.id).map((c) => [c.raw.id, c]));
			const used = new Set<Cell>();
			this.cells = notebook.cells.map((raw, i) => {
				const same = raw.id ? byId.get(raw.id) : before[i]?.raw.id ? undefined : before[i];
				if (!same || used.has(same)) return new Cell(raw);
				used.add(same);
				same.read(raw);
				return same;
			});
			if (!this.cells.length) this.cells = [this.#make('code')];
		} catch (error) {
			this.error = nativeErrorMessage(error);
		}
	}

	#make(type: CellType, source = ''): Cell {
		const n = this.#notebook;
		return new Cell(newCell(type, source, !n || n.nbformat > 4 || n.nbformat_minor >= 5));
	}

	/** Writes to the text soon; at once when it is saved. */
	changed(): void {
		if (this.locked) return;
		this.document.dirty = true;
		this.#timer ??= setTimeout(() => this.flush(), 400);
	}
	flush(): void {
		if (this.#timer === undefined || !this.#notebook) return;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		for (const cell of this.cells) {
			const { raw } = cell;
			raw.cell_type = cell.type;
			if (joined(raw.source) !== cell.source) raw.source = lined(cell.source);
			if (cell.type === 'code') {
				raw.execution_count = cell.count;
				raw.outputs = cell.outputs;
			} else {
				delete raw.execution_count;
				delete raw.outputs;
			}
		}
		this.#notebook.cells = this.cells.map((c) => c.raw);
		const text = writeNotebook(this.#notebook, this.#layout);
		if (text === this.model.text) return this.document.settle();
		this.#written = text;
		this.model.text = text;
		this.document.dirty = true;
		this.app.documents.notifyContentChanged(this.document);
	}

	notebook(): Notebook | undefined {
		this.flush();
		return this.#notebook;
	}

	// ---- cells ---------------------------------------------------------------------

	setSource(cell: Cell, source: string): void {
		if (cell.source === source || this.locked) return;
		cell.source = source;
		this.changed();
	}
	add(type: CellType, at: number, source = ''): Cell {
		const cell = this.#make(type, source);
		this.cells = this.cells.toSpliced(at, 0, cell);
		this.changed();
		return cell;
	}
	remove(cell: Cell): void {
		this.#queue = this.#queue.filter((c) => c !== cell);
		this.cells = this.cells.filter((c) => c !== cell);
		if (!this.cells.length) this.cells = [this.#make('code')];
		this.changed();
	}
	move(cell: Cell, to: number): void {
		const rest = this.cells.filter((c) => c !== cell);
		this.cells = rest.toSpliced(Math.max(0, Math.min(rest.length, to)), 0, cell);
		this.changed();
	}
	setType(cell: Cell, type: CellType): void {
		if (cell.type === type) return;
		cell.type = type;
		if (type !== 'code') {
			cell.outputs = [];
			cell.count = null;
		}
		this.changed();
	}
	clear(cells: readonly Cell[] = this.cells): void {
		for (const cell of cells) {
			cell.outputs = [];
			cell.count = null;
			cell.took = undefined;
		}
		this.changed();
	}

	// ---- running ---------------------------------------------------------------------

	/** Runs cells, one after the other. Only ever called for a button or key of the user. */
	async run(cells: readonly Cell[]): Promise<void> {
		const code = cells.filter((c) => c.type === 'code' && c.source.trim() && c.state === 'idle');
		if (!code.length || this.locked || !(await this.#allow())) return;
		for (const cell of code) cell.state = 'waiting';
		this.#queue.push(...code);
		if (this.status === 'off') await this.start();
		this.#next();
	}

	async #allow(): Promise<boolean> {
		if (this.#allowed || !this.app.settings.get('notebooks.confirmRun')) return true;
		const answer = await this.app.dialogs.confirm({
			title: `Run code of "${this.document.title}"?`,
			message: 'The cells run as a program on this computer and can do what your other programs can. Only run notebooks that you trust.',
			buttons: [
				{ id: 'run', label: 'Run', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		this.#allowed = answer === 'run';
		return this.#allowed;
	}

	async pythons(): Promise<Python[]> {
		const found = await findPythons(this.document.resource && dirname(this.document.resource));
		const own = this.app.settings.get('notebooks.python') as string;
		if (own && !found.some((p) => p.path === own)) found.unshift({ path: own, version: '', environment: null });
		return own ? found.sort((a, b) => Number(b.path === own) - Number(a.path === own)) : found;
	}

	async start(python?: Python): Promise<void> {
		this.stop(true);
		this.status = 'starting';
		try {
			python ??= this.python ?? (await this.pythons())[0];
			if (!python) throw new Error('Python 3 was not found on this computer. Install it from python.org, or set its place in the settings under Notebooks.');
			this.python = python;
			const folder = this.document.resource ? dirname(this.document.resource) : this.app.project.root;
			if (folder && isRemotePath(folder)) throw new Error('The cells of a notebook on another device are not run here.');
			const kernel = await startKernel(python.path, folder, {
				message: (m) => this.#kernel === kernel && this.#message(m),
				log: (line) => this.#kernel === kernel && this.#running && this.#stream(this.#running, 'stderr', `${line}\n`),
				exit: (code) => this.#kernel === kernel && this.#exit(code)
			});
			// It says that it is ready once it can take cells; they may be sent before.
			this.#kernel = kernel;
			this.status = 'ready';
		} catch (error) {
			this.stop();
			this.app.reportError(error, 'Could not start Python');
		}
	}

	/** Ends Python, and with it all variables. */
	stop(keepQueue = false): void {
		this.#kernel?.stop();
		this.#kernel = undefined;
		for (const answer of [...this.#asks.values()]) answer(undefined);
		if (this.#running) this.#running.state = 'idle';
		this.#running = undefined;
		this.asking = undefined;
		this.#shown.clear();
		if (!keepQueue) this.#empty();
		this.status = 'off';
	}
	#empty(): void {
		for (const cell of this.#queue) cell.state = 'idle';
		this.#queue = [];
	}
	#exit(code: number | null): void {
		if (this.#running) {
			this.#add(this.#running, { output_type: 'stream', name: 'stderr', text: `Python ended${code === null ? '' : ` with code ${code}`}.\n` });
			this.changed();
		}
		this.stop();
	}

	/** Asks the running Python what can follow this code, or what a name is. Nothing starts for it. */
	suggest(question: { code: string } | { describe: string }): Promise<Answer | undefined> {
		const kernel = this.#kernel;
		if (!kernel) return Promise.resolve(undefined);
		const ask = ++this.#asked;
		return new Promise((done) => {
			const timer = setTimeout(() => answer(undefined), 1500);
			const answer = (a: Answer | undefined) => {
				clearTimeout(timer);
				this.#asks.delete(ask);
				done(a);
			};
			this.#asks.set(ask, answer);
			kernel.send({ kind: 'suggest', ask, ...question });
		});
	}

	interrupt(): void {
		this.#empty();
		if (this.asking) this.answer(undefined);
		if (this.#running) this.#kernel?.send({ kind: 'interrupt' });
	}
	answer(text: string | undefined): void {
		this.asking = undefined;
		this.#kernel?.send({ kind: 'input', text: text ?? null });
	}

	#next(): void {
		if (this.#running || !this.#kernel) return;
		const cell = this.#queue.shift();
		if (!cell) return void (this.status = 'ready');
		this.#running = cell;
		this.status = 'busy';
		cell.state = 'running';
		cell.outputs = [];
		cell.clearNext = false;
		cell.took = undefined;
		this.#started = performance.now();
		this.#kernel.send({ kind: 'run', id: cell.key, code: cell.source });
	}

	#add(cell: Cell, output: Output): void {
		cell.outputs = cell.clearNext ? [output] : [...cell.outputs, output];
		cell.clearNext = false;
	}
	#stream(cell: Cell, name: 'stdout' | 'stderr', text: string): void {
		const last = cell.clearNext ? undefined : cell.outputs.at(-1);
		if (last?.output_type === 'stream' && last.name === name) {
			let whole = joined(last.text) + text;
			if (whole.length > MAX_STREAM) whole = `[Earlier output was left out]\n${whole.slice(-MAX_STREAM * 0.8)}`;
			cell.outputs = [...cell.outputs.slice(0, -1), { ...last, text: whole }];
		} else this.#add(cell, { output_type: 'stream', name, text });
		this.changed();
	}

	#message(m: KernelMessage): void {
		if (m.kind === 'suggestions') return this.#asks.get(m.ask)?.(m);
		const cell = this.#running;
		if (!cell || m.kind === 'ready' || m.run !== cell.key) return;
		switch (m.kind) {
			case 'start':
				cell.count = m.count;
				break;
			case 'stream':
				return this.#stream(cell, m.name, m.text);
			case 'display':
			case 'result': {
				const output: Output = m.kind === 'result' ? { output_type: 'execute_result', data: split(m.data), metadata: {}, execution_count: m.count } : { output_type: 'display_data', data: split(m.data), metadata: {} };
				this.#add(cell, output);
				if (m.kind === 'display' && m.id) this.#shown.set(m.id, { cell, output });
				break;
			}
			case 'update': {
				const shown = m.id && this.#shown.get(m.id);
				if (!shown) return;
				const next = { ...shown.output, data: split(m.data) } as Output;
				shown.cell.outputs = shown.cell.outputs.map((o) => (o === shown.output ? next : o));
				this.#shown.set(m.id!, { cell: shown.cell, output: next });
				break;
			}
			case 'error':
				this.#add(cell, { output_type: 'error', ename: m.name, evalue: m.value, traceback: m.traceback });
				break;
			case 'clear':
				if (m.wait) cell.clearNext = true;
				else cell.outputs = [];
				break;
			case 'ask':
				this.asking = { cell, prompt: m.prompt, secret: m.secret };
				return;
			case 'done':
				cell.state = 'idle';
				cell.count = m.count;
				cell.took = performance.now() - this.#started;
				this.#running = undefined;
				// What follows usually needs what failed.
				if (!m.ok) this.#empty();
				this.#next();
				break;
		}
		this.changed();
	}

	dispose(): void {
		this.stop();
		clearTimeout(this.#timer);
		this.model.flush = undefined;
	}
}

/** Text is kept as lines, which makes changes to the file easier to read. */
const split = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([mime, v]) => [mime, typeof v === 'string' && !(/^image\//.test(mime) && mime !== 'image/svg+xml') ? lined(v) : v]));

const sessions = new Map<string, NotebookSession>();
export function sessionOf(app: Application, document: EditorDocument): NotebookSession {
	let session = sessions.get(document.id);
	if (!session) sessions.set(document.id, (session = new NotebookSession(app, document)));
	return session;
}
export function closeSession(documentId?: string): void {
	for (const [id, session] of sessions)
		if (!documentId || id === documentId) {
			session.dispose();
			sessions.delete(id);
		}
}
export const scriptName = (document: EditorDocument, extension: string): string => `${basename(document.resource ?? document.title).replace(/\.ipynb$/i, '')}.${extension}`;
