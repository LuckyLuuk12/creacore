import { readImage, readText, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, extname, join as joinPath } from '#lib/core/paths/paths.ts';
import { readBbmodel, writeBbmodel } from './format/bbmodel';
import { readBedrock, writeBedrock } from './format/bedrock';
import { detectJson } from './format/detect';
import { readJava, resolveJava, resourceCandidates, writeJava } from './format/java';
import { partReferences, readJem, readJpm, writeJem, writeJpm, type PartFile } from './format/optifine';
import { applyBoxUv, autoUv } from './format/uv';
import {
	FACES,
	cloneData,
	descendants,
	parentOf,
	siblingsOf,
	uuid,
	type Cube,
	type Element,
	type FaceName,
	type Group,
	type ModelData,
	type ModelFormat,
	type Texture,
	type Vec3
} from './format/types';

const MAX_STEPS = 200;
/** Extensions stripped from a model's file name to get its name. */
const MODEL_EXT = /\.(geo\.)?json$|\.bbmodel$|\.jem$|\.jpm$/i;

/**
 * Where an OptiFine texture path may point: "textures/entity/cow.png" is
 * in the resource pack's assets, anything else is next to the model.
 */
function optifineTexture(modelPath: string, texture: string): string[] {
	const withExt = /\.\w{3,4}$/.test(texture) ? texture : `${texture}.png`;
	const [ns, rel] = withExt.includes(':') ? (withExt.split(':', 2) as [string, string]) : ['minecraft', withExt];
	const path = modelPath.replace(/\\/g, '/');
	const dir = path.slice(0, path.lastIndexOf('/'));
	const out: string[] = [];
	const at = path.lastIndexOf('/assets/');
	if (at >= 0) out.push(`${path.slice(0, at)}/assets/${ns}/${rel}`);
	out.push(joinPath(dir, rel));
	if (at >= 0 && !rel.startsWith('optifine/')) out.push(`${path.slice(0, at)}/assets/${ns}/optifine/cem/${rel}`);
	return out;
}

interface Step {
	label: string;
	data: ModelData;
}

/** Turns image bytes into a data URL and reads the image's size. */
export async function imageSource(bytes: ArrayBuffer | Blob, type = 'image/png'): Promise<{ source: string; width: number; height: number }> {
	const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type });
	const source = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
	const image = new Image();
	image.src = source;
	await image.decode();
	return { source, width: image.naturalWidth, height: image.naturalHeight };
}

/**
 * A model open in the editor: its data, the selection, undo history, and
 * reading and writing `.bbmodel`, Java model and Bedrock geometry files.
 */
export class BlockModel {
	data = $state.raw<ModelData | undefined>(undefined);
	error = $state<string | undefined>(undefined);
	/** Selected element and group uuids. */
	selection = $state<string[]>([]);
	/** The face the UV editor and face settings work on. */
	face = $state<FaceName>('north');
	/** Notes about the file (a parent that was not found, textures not found). */
	notes = $state<string[]>([]);
	index = $state(0);
	savedIndex = $state(0);

	#history: Step[] = [];
	#before: ModelData | undefined;
	#listeners = new Set<() => void>();
	#loading: Promise<void> | undefined;

	/** `format` forces a reader (a JSON file opened as a model); otherwise it is detected. */
	constructor(
		public path: string,
		private forced?: ModelFormat
	) {}

	get format(): ModelFormat | undefined {
		return this.data?.format;
	}

	get dirty(): boolean {
		return this.index !== this.savedIndex;
	}
	get canUndo(): boolean {
		return this.index > 0;
	}
	get canRedo(): boolean {
		return this.index < this.#history.length - 1;
	}
	get undoLabel(): string | undefined {
		return this.index > 0 ? this.#history[this.index]?.label : undefined;
	}
	get redoLabel(): string | undefined {
		return this.#history[this.index + 1]?.label;
	}

	onChange(listener: () => void): { dispose(): void } {
		this.#listeners.add(listener);
		return { dispose: () => this.#listeners.delete(listener) };
	}

	#changed() {
		for (const l of this.#listeners) l();
	}

	load(): Promise<void> {
		this.#loading ??= this.#load();
		return this.#loading;
	}

	async #load(): Promise<void> {
		try {
			const text = await readText(this.path);
			const name = basename(this.path).replace(MODEL_EXT, '');
			let data: ModelData;
			const notes: string[] = [];
			const ext = extname(this.path).toLowerCase();
			if (ext === 'bbmodel' || this.forced === 'bbmodel') data = readBbmodel(text);
			else if (ext === 'jpm') data = readJpm(JSON.parse(text) as Record<string, unknown>, name);
			else if (ext === 'jem' || this.forced === 'optifine') {
				const json = JSON.parse(text) as Record<string, unknown>;
				const parts = new Map<string, PartFile>();
				for (const ref of partReferences(json)) {
					const part = await this.#readPart(ref);
					if (part) parts.set(ref, part);
					else notes.push(`The part model "${ref}" was not found, so that part is empty.`);
				}
				data = readJem(json, name, parts);
			} else {
				const json = JSON.parse(text) as Record<string, unknown>;
				const format = this.forced ?? detectJson(json);
				if (format === 'bbmodel') data = readBbmodel(text);
				else if (format === 'bedrock') data = readBedrock(json, name);
				else if (format === 'java') {
					const resolved = await resolveJava(json, (parent) => this.#readParent(parent));
					if (resolved.missingParent) notes.push(`The parent model "${resolved.missingParent}" was not found next to this file, so its elements are missing.`);
					data = readJava(resolved, json, name);
				} else throw new Error('This JSON file is not a Blockbench, Java or Bedrock model.');
			}
			const missing = await this.#loadTextures(data);
			if (missing.length) notes.push(`Textures not found: ${missing.join(', ')}.`);
			this.notes = notes;
			this.data = data;
			this.#history = [{ label: 'Open', data }];
			this.index = this.savedIndex = 0;
			this.error = undefined;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
		this.#changed();
	}

	/** A jpm a jem part points to: next to the jem, or under the resource pack's assets. */
	async #readPart(ref: string): Promise<PartFile | undefined> {
		const file = /\.\w+$/.test(ref) ? ref : `${ref}.jpm`;
		const [ns, rel] = file.includes(':') ? (file.split(':', 2) as [string, string]) : ['minecraft', file];
		const path = this.path.replace(/\\/g, '/');
		const candidates = [joinPath(dirname(this.path), rel)];
		const at = path.lastIndexOf('/assets/');
		if (at >= 0) candidates.push(`${path.slice(0, at)}/assets/${ns}/${rel}`);
		for (const candidate of candidates) {
			try {
				return { path: candidate, json: JSON.parse(await readText(candidate)) as Record<string, unknown> };
			} catch {
				// Next place.
			}
		}
		return undefined;
	}

	async #readParent(parent: string): Promise<Record<string, unknown> | undefined> {
		for (const path of resourceCandidates(this.path, parent, 'models', 'json')) {
			try {
				return JSON.parse(await readText(path)) as Record<string, unknown>;
			} catch {
				// Next place.
			}
		}
		return undefined;
	}

	/** Finds textures that are not inside the file; returns the names not found. */
	async #loadTextures(data: ModelData): Promise<string[]> {
		const missing: string[] = [];
		const dir = dirname(this.path);
		const stem = basename(this.path).replace(MODEL_EXT, '');
		await Promise.all(
			data.textures.map(async (t, i) => {
				if (t.source) return;
				const candidates: string[] = [];
				if (data.format === 'java' && t.resource) candidates.push(...resourceCandidates(this.path, t.resource, 'textures', 'png'));
				if (t.path) candidates.push(t.path);
				const relative = t.extra.relative_path;
				if (typeof relative === 'string' && relative) candidates.push(joinPath(dir, relative));
				if (data.format === 'bedrock') candidates.push(joinPath(dir, `${stem}.png`), joinPath(dir, `../textures/entity/${data.name}.png`), joinPath(dir, `../../textures/entity/${data.name}.png`), joinPath(dir, `${data.name}.png`));
				if (data.format === 'bbmodel' && t.name) candidates.push(joinPath(dir, t.name));
				if (data.format === 'optifine') {
					if (t.resource) candidates.push(...optifineTexture(this.path, t.resource));
					// No texture named: OptiFine uses the entity's own, often kept next to the model.
					else candidates.push(joinPath(dir, `${stem}.png`));
				}
				for (const path of candidates) {
					try {
						const image = await imageSource(await readImage(path));
						const next: Texture = { ...t, ...image, path };
						// Java textures that are animation strips show their first frame.
						if (data.format === 'java' && image.height > image.width && image.height % image.width === 0) next.uvHeight = 16 * (image.height / image.width);
						data.textures[i] = next;
						return;
					} catch {
						// Next place.
					}
				}
				// OptiFine's stand-in for the entity's own texture is only looked for.
				if ((t.resource || t.path || candidates.length) && !t.extra.optifineDefault) missing.push(t.resource ?? t.name);
			})
		);
		return missing;
	}

	// History

	#push(label: string, data: ModelData) {
		if (this.data?.extra.__inheritedElements && this.#elementsChanged(this.data, data)) data.extra = { ...data.extra, __inheritedElements: false };
		this.#history.length = this.index + 1;
		if (this.savedIndex > this.index) this.savedIndex = -1;
		this.#history.push({ label, data });
		if (this.#history.length > MAX_STEPS) {
			this.#history.shift();
			this.savedIndex = this.savedIndex > 0 ? this.savedIndex - 1 : -1;
		}
		this.index = this.#history.length - 1;
		this.data = data;
		this.#before = undefined;
		this.#changed();
	}

	#elementsChanged(a: ModelData, b: ModelData): boolean {
		return JSON.stringify([a.elements, a.groups, a.root]) !== JSON.stringify([b.elements, b.groups, b.root]);
	}

	/** One undo step: `edit` changes a copy of the model. */
	change(label: string, edit: (data: ModelData) => void): void {
		const base = this.#before ?? this.data;
		if (!base) return;
		const next = cloneData(base);
		edit(next);
		this.#push(label, next);
	}

	/** A change shown while dragging; `commit` makes it one undo step. */
	preview(edit: (data: ModelData) => void): void {
		if (!this.data) return;
		this.#before ??= this.data;
		const next = cloneData(this.#before);
		edit(next);
		this.data = next;
	}

	commit(label: string): void {
		if (!this.#before || !this.data) return;
		const data = this.data;
		this.data = this.#before;
		this.#push(label, data);
	}

	cancel(): void {
		if (this.#before) this.data = this.#before;
		this.#before = undefined;
	}

	undo(): void {
		if (!this.canUndo) return;
		this.index--;
		this.data = this.#history[this.index]!.data;
		this.#prune();
		this.#changed();
	}

	redo(): void {
		if (!this.canRedo) return;
		this.index++;
		this.data = this.#history[this.index]!.data;
		this.#prune();
		this.#changed();
	}

	/** Drops selected uuids that no longer exist. */
	#prune() {
		const d = this.data;
		if (d) this.selection = this.selection.filter((id) => d.elements[id] || d.groups[id]);
	}

	// Elements and groups

	get selected(): (Element | Group)[] {
		const d = this.data;
		return d ? this.selection.map((id) => d.elements[id] ?? d.groups[id]).filter((x): x is Element | Group => !!x) : [];
	}

	/** Where new things go: into the selected group, or beside the selected element. */
	#target(data: ModelData): { list: string[]; at: number; origin: Vec3 } {
		const id = this.selection.at(-1);
		if (id && data.groups[id]) return { list: data.groups[id].children, at: data.groups[id].children.length, origin: data.groups[id].origin };
		if (id && data.elements[id]) {
			const list = siblingsOf(data, id);
			return { list, at: list.indexOf(id) + 1, origin: parentOf(data, id)?.origin ?? [0, 0, 0] };
		}
		return { list: data.root, at: data.root.length, origin: [0, 0, 0] };
	}

	addCube(): void {
		let id = '';
		this.change('Add Cube', (d) => {
			const java = d.format === 'java' || d.modelFormat === 'java_block';
			const texture = d.textures[0]?.uuid ?? null;
			const count = Object.values(d.elements).filter((e) => e.kind === 'cube').length;
			const cube: Cube = {
				kind: 'cube',
				uuid: (id = uuid()),
				name: 'cube',
				visible: true,
				color: count % 8,
				from: java ? [6, 0, 6] : [-2, 0, -2],
				to: java ? [10, 4, 10] : [2, 4, 2],
				origin: java ? [8, 0, 8] : [0, 0, 0],
				rotation: [0, 0, 0],
				inflate: 0,
				boxUv: d.boxUv,
				uvOffset: [0, 0],
				mirrorUv: false,
				faces: {},
				extra: {}
			};
			for (const f of FACES) cube.faces[f] = { uv: autoUv(cube, f), texture, rotation: 0 };
			applyBoxUv(cube);
			d.elements[cube.uuid] = cube;
			const t = this.#target(d);
			t.list.splice(t.at, 0, cube.uuid);
		});
		this.selection = [id];
	}

	addGroup(): void {
		let id = '';
		this.change('Add Group', (d) => {
			const t = this.#target(d);
			const group: Group = { kind: 'group', uuid: (id = uuid()), name: 'group', origin: [...t.origin], rotation: [0, 0, 0], visible: true, color: 0, children: [], extra: {} };
			d.groups[group.uuid] = group;
			t.list.splice(t.at, 0, group.uuid);
		});
		this.selection = [id];
	}

	/** Puts the selection into a new group (Ctrl+G). */
	groupSelection(): void {
		const ids = this.#topSelection();
		if (!ids.length || !this.data) return;
		let id = '';
		this.change('Group', (d) => {
			const list = siblingsOf(d, ids[0]!);
			const at = list.indexOf(ids[0]!);
			const first = d.elements[ids[0]!] ?? d.groups[ids[0]!];
			const origin: Vec3 = first && 'origin' in first ? [...first.origin] : [0, 0, 0];
			for (const i of ids) {
				const l = siblingsOf(d, i);
				l.splice(l.indexOf(i), 1);
			}
			const group: Group = { kind: 'group', uuid: (id = uuid()), name: 'group', origin, rotation: [0, 0, 0], visible: true, color: 0, children: ids, extra: {} };
			d.groups[group.uuid] = group;
			list.splice(Math.min(at, list.length), 0, group.uuid);
		});
		this.selection = [id];
	}

	/** Selected uuids that are not inside another selected group. */
	#topSelection(): string[] {
		const d = this.data;
		if (!d) return [];
		return this.selection.filter((id) => !this.selection.some((other) => other !== id && d.groups[other] && descendants(d, other).includes(id)));
	}

	duplicate(): void {
		const ids = this.#topSelection();
		if (!ids.length) return;
		const copies: string[] = [];
		this.change('Duplicate', (d) => {
			const copy = (id: string): string => {
				const g = d.groups[id];
				const fresh = uuid();
				if (g) d.groups[fresh] = { ...structuredClone(g), uuid: fresh, children: g.children.map(copy) };
				else d.elements[fresh] = { ...structuredClone(d.elements[id]!), uuid: fresh };
				return fresh;
			};
			for (const id of ids) {
				const list = siblingsOf(d, id);
				const c = copy(id);
				list.splice(list.indexOf(id) + 1, 0, c);
				copies.push(c);
			}
		});
		this.selection = copies;
	}

	remove(): void {
		const ids = this.#topSelection();
		if (!ids.length) return;
		this.change(ids.length > 1 ? 'Delete' : `Delete ${this.data?.elements[ids[0]!]?.name ?? this.data?.groups[ids[0]!]?.name ?? ''}`, (d) => {
			for (const id of ids) {
				const list = siblingsOf(d, id);
				list.splice(list.indexOf(id), 1);
				for (const x of descendants(d, id)) {
					delete d.groups[x];
					delete d.elements[x];
				}
			}
		});
		this.selection = [];
	}

	/** Moves `ids` into `group` (undefined: the top), before `before` or at the end. */
	move(ids: string[], group: string | undefined, before?: string): void {
		const d = this.data;
		if (!d) return;
		// A group cannot go inside itself.
		const valid = ids.filter((id) => !group || !descendants(d, id).includes(group));
		if (!valid.length) return;
		this.change('Move in Outliner', (data) => {
			for (const id of valid) {
				const list = siblingsOf(data, id);
				list.splice(list.indexOf(id), 1);
			}
			const list = group ? data.groups[group]!.children : data.root;
			const at = before && list.includes(before) ? list.indexOf(before) : list.length;
			list.splice(at, 0, ...valid);
		});
	}

	rename(id: string, name: string): void {
		this.change('Rename', (d) => {
			const x = d.elements[id] ?? d.groups[id];
			if (x) x.name = name;
		});
	}

	toggleVisible(id: string): void {
		this.change('Toggle Visibility', (d) => {
			const x = d.elements[id] ?? d.groups[id];
			if (x) x.visible = !x.visible;
		});
	}

	/** Changes fields of elements and groups; box UV follows size changes. */
	updateItems(ids: string[], label: string, edit: (item: Element | Group) => void, live = false): void {
		const run = (d: ModelData) => {
			for (const id of ids) {
				const item = d.elements[id] ?? d.groups[id];
				if (!item) continue;
				edit(item);
				if (item.kind === 'cube') applyBoxUv(item);
			}
		};
		if (live) this.preview(run);
		else this.change(label, run);
	}

	// Textures

	async addTexture(file: { bytes: ArrayBuffer | Blob; name: string; path?: string }): Promise<Texture> {
		const image = await imageSource(file.bytes);
		const d = this.data!;
		const texture: Texture = {
			uuid: uuid(),
			name: file.name,
			path: file.path,
			...image,
			// Java UV is always 0 to 16; other formats use the model's texture size.
			uvWidth: d.format === 'java' ? 16 : d.resolution.width,
			uvHeight: d.format === 'java' ? 16 : d.resolution.height,
			extra: {}
		};
		if (d.format === 'java' && file.path) {
			const m = /\/assets\/([^/]+)\/textures\/(.+)\.png$/i.exec(file.path.replace(/\\/g, '/'));
			if (m) texture.resource = `${m[1] === 'minecraft' ? '' : `${m[1]}:`}${m[2]}`;
		}
		this.change('Add Texture', (data) => {
			data.textures.push(texture);
			// The first texture goes on every face that has none.
			if (data.textures.length === 1)
				for (const e of Object.values(data.elements))
					if (e.kind === 'cube') for (const f of FACES) if (e.faces[f] && !e.faces[f]!.texture) e.faces[f]!.texture = texture.uuid;
		});
		return texture;
	}

	async replaceTexture(id: string, file: { bytes: ArrayBuffer | Blob; name: string; path?: string }): Promise<void> {
		const image = await imageSource(file.bytes);
		this.change('Replace Texture', (d) => {
			const i = d.textures.findIndex((t) => t.uuid === id);
			if (i >= 0) d.textures[i] = { ...d.textures[i]!, ...image, path: file.path ?? d.textures[i]!.path };
		});
	}

	updateTexture(id: string, label: string, patch: Partial<Texture>): void {
		this.change(label, (d) => {
			const i = d.textures.findIndex((t) => t.uuid === id);
			if (i >= 0) d.textures[i] = { ...d.textures[i]!, ...patch };
		});
	}

	removeTexture(id: string): void {
		this.change('Delete Texture', (d) => {
			d.textures = d.textures.filter((t) => t.uuid !== id);
			for (const e of Object.values(d.elements)) {
				if (e.kind === 'cube') for (const f of FACES) if (e.faces[f]?.texture === id) e.faces[f]!.texture = null;
				if (e.kind === 'mesh') for (const f of Object.values(e.faces)) if (f.texture === id) f.texture = null;
			}
		});
	}

	/** Puts a texture on every face of the selected cubes (or of all cubes with none selected). */
	applyTexture(id: string): void {
		const d = this.data;
		if (!d) return;
		const targets = this.selection.length ? this.selection.flatMap((s) => descendants(d, s)) : Object.keys(d.elements);
		this.change('Apply Texture', (data) => {
			for (const t of targets) {
				const e = data.elements[t];
				if (e?.kind === 'cube') for (const f of FACES) if (e.faces[f]) e.faces[f]!.texture = id;
				if (e?.kind === 'mesh') for (const f of Object.values(e.faces)) f.texture = id;
			}
		});
	}

	// Files

	/** The model in `format` (its own by default), with notes on what that format cannot hold. `part` writes an OptiFine part (`.jpm`) instead of an entity model. */
	encode(format: ModelFormat = this.data!.format, part = format === this.data!.format && this.data!.modelFormat === 'optifine_part'): { text: string; warnings: string[] } {
		const data = this.data!;
		if (format === 'bbmodel') {
			const forBb = data.format === 'bbmodel' ? data : { ...data, modelFormat: data.format === 'java' ? 'java_block' : data.format === 'optifine' ? data.modelFormat : 'bedrock', extra: {} };
			return { text: writeBbmodel(forBb), warnings: [] };
		}
		if (format === 'java') return writeJava(data.format === 'java' ? data : { ...data, extra: {} });
		if (format === 'optifine') {
			const own = data.format === 'optifine' ? data : { ...data, extra: {} };
			return part ? writeJpm(own) : writeJem(own, true);
		}
		return writeBedrock(data.format === 'bedrock' ? data : { ...data, extra: {} });
	}

	async save(path = this.path): Promise<string[]> {
		const step = this.#history[this.index]!;
		let { text, warnings } = this.encode();
		// A jem saved in place also writes back the jpm files its parts came from.
		if (this.data!.format === 'optifine' && this.data!.modelFormat !== 'optifine_part') {
			const out = writeJem(this.data!, path !== this.path);
			({ text, warnings } = out);
			for (const file of out.files) await writeText(file.path, `${file.text}\n`);
		}
		await writeText(path, text.endsWith('\n') ? text : `${text}\n`);
		this.path = path;
		this.savedIndex = this.#history.indexOf(step);
		this.#changed();
		return warnings;
	}

	/** Writes a copy in another format; the open model is unchanged. */
	async exportAs(path: string, format: ModelFormat): Promise<string[]> {
		const { text, warnings } = this.encode(format);
		await writeText(path, `${text}\n`);
		return warnings;
	}

	dispose(): void {
		this.#listeners.clear();
		this.#history = [];
	}
}
