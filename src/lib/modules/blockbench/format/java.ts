import { stringify } from './json';
import { rest } from './bbmodel';
import {
	FACES,
	emptyModel,
	num,
	orderedElements,
	uuid,
	vec3,
	type Cube,
	type Face,
	type FaceName,
	type Group,
	type ModelData,
	type Texture,
	type Uv,
	type Vec3
} from './types';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

const cubeFaces = (cull: boolean) =>
	Object.fromEntries(FACES.map((f) => [f, { texture: `#${f}`, ...(cull ? { cullface: f } : {}) }]));
const sides = (side: string, extra: Record<string, string>) => ({ particle: `#${side}`, north: `#${side}`, east: `#${side}`, south: `#${side}`, west: `#${side}`, ...extra });

/** The vanilla parents most block models use, so they show without the game's files. */
const VANILLA: Record<string, Json> = {
	'block/block': {},
	'block/cube': { parent: 'block/block', elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: cubeFaces(true) }] },
	'block/cube_all': { parent: 'block/cube', textures: sides('all', { up: '#all', down: '#all' }) },
	'block/cube_mirrored_all': { parent: 'block/cube_all' },
	'block/cube_column': { parent: 'block/cube', textures: sides('side', { up: '#end', down: '#end' }) },
	'block/cube_column_horizontal': { parent: 'block/cube_column' },
	'block/cube_bottom_top': { parent: 'block/cube', textures: sides('side', { up: '#top', down: '#bottom' }) },
	'block/cube_top': { parent: 'block/cube', textures: sides('side', { up: '#top', down: '#side' }) },
	'block/orientable_with_bottom': { parent: 'block/cube', textures: { particle: '#front', down: '#bottom', up: '#top', north: '#front', east: '#side', south: '#side', west: '#side' } },
	'block/orientable': { parent: 'block/orientable_with_bottom', textures: { bottom: '#top' } },
	'block/cube_directional': { parent: 'block/cube' }
};
const GENERATED = ['item/generated', 'item/handheld', 'item/handheld_rod', 'builtin/generated'];

const resourceName = (name: string) => name.replace(/^minecraft:/, '');

export interface ResolvedJava {
	/** The model with its parents' elements, textures and display merged in. */
	merged: Json;
	/** Elements come from a parent: saving leaves them there unless they are edited. */
	inherited: boolean;
	/** An item drawn from its texture layers (`item/generated`). */
	generated: boolean;
	/** A parent that could not be found. */
	missingParent?: string;
}

/** Follows `parent` links: vanilla cube parents are built in, others are read with `load`. */
export async function resolveJava(json: Json, load: (parent: string) => Promise<Json | undefined>): Promise<ResolvedJava> {
	const chain: Json[] = [json];
	let generated = false;
	let missingParent: string | undefined;
	let parent = typeof json.parent === 'string' ? json.parent : undefined;
	for (let depth = 0; parent && depth < 16; depth++) {
		const name = resourceName(parent);
		if (GENERATED.includes(name)) {
			generated = true;
			break;
		}
		const found = VANILLA[name] ?? (await load(parent).catch(() => undefined));
		if (!found) {
			missingParent = parent;
			break;
		}
		chain.push(found);
		parent = typeof found.parent === 'string' ? found.parent : undefined;
	}
	const merged: Json = { ...json };
	const textures: Json = {};
	const display: Json = {};
	for (const model of [...chain].reverse()) {
		if (isObject(model.textures)) Object.assign(textures, model.textures);
		if (isObject(model.display)) Object.assign(display, model.display);
	}
	merged.textures = textures;
	if (Object.keys(display).length) merged.display = display;
	const withElements = chain.find((m) => Array.isArray(m.elements));
	if (withElements) merged.elements = withElements.elements;
	return { merged, inherited: !!withElements && withElements !== json, generated: generated && !withElements, missingParent };
}

/** Where Minecraft keeps a resource: the `assets` folder above the model, by namespace and kind. */
export function resourceCandidates(modelPath: string, resource: string, kind: 'textures' | 'models', ext: string): string[] {
	const path = modelPath.replace(/\\/g, '/');
	const [ns, name] = resource.includes(':') ? (resource.split(':', 2) as [string, string]) : ['minecraft', resource];
	const out: string[] = [];
	const at = path.lastIndexOf('/assets/');
	if (at >= 0) out.push(`${path.slice(0, at)}/assets/${ns}/${kind}/${name}.${ext}`);
	const dir = path.slice(0, path.lastIndexOf('/'));
	const last = name.split('/').pop()!;
	out.push(`${dir}/${last}.${ext}`, `${dir}/../${kind}/${name}.${ext}`, `${dir}/../../${kind}/${name}.${ext}`);
	return [...new Set(out.map(normalize))];
}

/** Resolves "." and ".." segments. */
function normalize(path: string): string {
	const parts: string[] = [];
	for (const part of path.split('/')) {
		if (part === '..' && parts.length > 1) parts.pop();
		else if (part !== '.' && part !== '..') parts.push(part);
	}
	return parts.join('/');
}

/** Minecraft's UV for a face that has none: the part of the texture under the face. */
export function defaultJavaUv(from: Vec3, to: Vec3, face: FaceName): Uv {
	const [x1, y1, z1] = from;
	const [x2, y2, z2] = to;
	switch (face) {
		case 'north':
			return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
		case 'south':
			return [x1, 16 - y2, x2, 16 - y1];
		case 'east':
			return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
		case 'west':
			return [z1, 16 - y2, z2, 16 - y1];
		case 'up':
			return [x1, z1, x2, z2];
		case 'down':
			return [x1, 16 - z2, x2, 16 - z1];
	}
}

/** Reads a Java block or item model, merged with its parents by `resolveJava`. */
export function readJava(resolved: ResolvedJava, original: Json, name = 'model'): ModelData {
	const { merged } = resolved;
	const data = emptyModel('java', 'java_block');
	data.name = name;
	const textures = isObject(merged.textures) ? merged.textures : {};
	const aliases: Record<string, string> = {};
	for (const [key, value] of Object.entries(textures)) {
		if (typeof value !== 'string') continue;
		if (value.startsWith('#')) aliases[key] = value.slice(1);
		else data.textures.push(javaTexture(key, value));
	}
	const byKey = (ref: string | undefined): string | null => {
		if (!ref) return null;
		let key = ref.replace(/^#/, '');
		for (let i = 0; i < 16 && aliases[key] !== undefined; i++) key = aliases[key]!;
		let texture = data.textures.find((t) => t.key === key);
		if (!texture) {
			texture = javaTexture(key, undefined);
			data.textures.push(texture);
		}
		return texture.uuid;
	};

	const elements = resolved.generated ? generatedElements(textures) : Array.isArray(merged.elements) ? merged.elements : [];
	const ids: string[] = [];
	for (const raw of elements) {
		if (!isObject(raw)) continue;
		const from = vec3(raw.from);
		const to = vec3(raw.to, [16, 16, 16]);
		const rotation: Vec3 = [0, 0, 0];
		let origin: Vec3 = [8, 8, 8];
		const extra = rest(raw, ['name', 'from', 'to', 'rotation', 'faces', 'color', 'uuid']);
		if (isObject(raw.rotation)) {
			const axis = ['x', 'y', 'z'].indexOf(String(raw.rotation.axis));
			if (axis >= 0) rotation[axis] = num(raw.rotation.angle);
			origin = vec3(raw.rotation.origin, [8, 8, 8]);
			if (raw.rotation.rescale) extra.__rescale = true;
		}
		const faces: Cube['faces'] = {};
		const rawFaces = isObject(raw.faces) ? raw.faces : {};
		for (const f of FACES) {
			const rf = rawFaces[f];
			if (!isObject(rf)) continue;
			const uv = Array.isArray(rf.uv) && rf.uv.length >= 4 ? ([num(rf.uv[0]), num(rf.uv[1]), num(rf.uv[2]), num(rf.uv[3])] as Uv) : defaultJavaUv(from, to, f);
			const face: Face = { uv, texture: byKey(typeof rf.texture === 'string' ? rf.texture : undefined), rotation: num(rf.rotation, 0), extra: rest(rf, ['uv', 'texture', 'rotation', 'cullface', 'tintindex']) };
			if (typeof rf.cullface === 'string') face.cullface = rf.cullface;
			if (typeof rf.tintindex === 'number') face.tintindex = rf.tintindex;
			faces[f] = face;
		}
		const cube: Cube = {
			kind: 'cube',
			uuid: uuid(),
			name: typeof raw.name === 'string' ? raw.name : 'cube',
			visible: true,
			color: num(raw.color, ids.length % 8),
			from,
			to,
			origin,
			rotation,
			inflate: 0,
			boxUv: false,
			uvOffset: [0, 0],
			mirrorUv: false,
			faces,
			extra
		};
		data.elements[cube.uuid] = cube;
		ids.push(cube.uuid);
	}

	// Blockbench keeps its outliner groups in Java files under "groups".
	const placed = new Set<string>();
	const node = (n: unknown): string | undefined => {
		if (typeof n === 'number') {
			const id = ids[n];
			if (!id || placed.has(id)) return undefined;
			placed.add(id);
			return id;
		}
		if (!isObject(n)) return undefined;
		const group: Group = {
			kind: 'group',
			uuid: uuid(),
			name: typeof n.name === 'string' ? n.name : 'group',
			origin: vec3(n.origin, [8, 8, 8]),
			rotation: vec3(n.rotation),
			visible: true,
			color: num(n.color, 0),
			children: [],
			extra: rest(n, ['name', 'origin', 'rotation', 'color', 'children'])
		};
		data.groups[group.uuid] = group;
		for (const c of Array.isArray(n.children) ? n.children : []) {
			const id = node(c);
			if (id) group.children.push(id);
		}
		return group.uuid;
	};
	if (!resolved.inherited && Array.isArray(original.groups))
		for (const n of original.groups) {
			const id = node(n);
			if (id) data.root.push(id);
		}
	for (const id of ids) if (!placed.has(id)) data.root.push(id);

	data.extra = rest(original, ['elements', 'textures', 'groups']);
	// Saving writes the file's own textures (and changed or new ones), not the parents'.
	const own = isObject(original.textures) ? original.textures : {};
	data.extra.__textureAliases = Object.fromEntries(Object.entries(aliases).filter(([k]) => k in own));
	data.extra.__inheritedTextures = Object.fromEntries(Object.entries(textures).filter(([k]) => !(k in own)));
	if (resolved.inherited || resolved.generated) data.extra.__inheritedElements = true;
	return data;
}

function javaTexture(key: string, resource: string | undefined): Texture {
	return { uuid: uuid(), name: key, key, resource, width: 0, height: 0, uvWidth: 16, uvHeight: 16, extra: {} };
}

/** A flat item from its layers: one thin slab per layer, as a preview. */
function generatedElements(textures: Json): Json[] {
	const layers = Object.keys(textures)
		.filter((k) => /^layer\d+$/.test(k))
		.sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
	return layers.map((layer, i) => ({
		name: layer,
		from: [0, 0, 7.5 - i * 0.01],
		to: [16, 16, 8.5 + i * 0.01],
		faces: { north: { uv: [16, 0, 0, 16], texture: `#${layer}` }, south: { uv: [0, 0, 16, 16], texture: `#${layer}` } }
	}));
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** Writes a Java model. `warnings` says what Java models cannot hold. */
export function writeJava(data: ModelData): { text: string; warnings: string[] } {
	const warnings = new Set<string>();
	const out: Json = rest(data.extra, ['__separateGroups', '__inheritedElements', '__textureAliases', '__inheritedTextures', 'meta']);
	const aliases = (data.extra.__textureAliases ?? {}) as Record<string, string>;
	const inherited = (data.extra.__inheritedTextures ?? {}) as Record<string, unknown>;
	const keys = new Map<string, string>();
	const textures: Json = {};
	const taken = new Set(Object.keys(aliases));
	for (const t of data.textures) {
		let key = t.key ?? (t.name.replace(/\.png$/i, '').replace(/[^a-z0-9_]/gi, '_').toLowerCase() || 'texture');
		if (!t.key) {
			const base = key;
			for (let i = 2; taken.has(key); i++) key = `${base}_${i}`;
		}
		taken.add(key);
		keys.set(t.uuid, key);
		const value = t.resource ?? (t.key ? undefined : key);
		if (value !== undefined && inherited[key] !== value) textures[key] = value;
	}
	for (const [k, v] of Object.entries(aliases)) if (!(k in textures)) textures[k] = `#${v}`;
	if (Object.keys(textures).length) out.textures = textures;
	else delete out.textures;

	if (!data.extra.__inheritedElements) {
		const cubes = orderedElements(data).filter((e): e is Cube => e.kind === 'cube');
		if (Object.values(data.elements).some((e) => e.kind !== 'cube')) warnings.add('Meshes and locators are left out: Java models only hold cubes.');
		const index = new Map(cubes.map((c, i) => [c.uuid, i]));
		out.elements = cubes.map((c) => {
			const el: Json = { ...rest(c.extra, ['__rescale']) };
			if (c.name && c.name !== 'cube') el.name = c.name;
			el.from = c.from.map(round);
			el.to = c.to.map(round);
			const axes = c.rotation.map((r, i) => [Math.abs(r), i] as const).filter(([r]) => r > 1e-6);
			if (axes.length) {
				if (axes.length > 1) warnings.add('Java models turn a cube around one axis only; the largest turn is kept.');
				const [, axis] = axes.sort((a, b) => b[0] - a[0])[0]!;
				const angle = c.rotation[axis]!;
				if (![-45, -22.5, 0, 22.5, 45].includes(angle)) warnings.add('Minecraft only shows turns of -45, -22.5, 0, 22.5 and 45 degrees.');
				el.rotation = { angle, axis: 'xyz'[axis], origin: c.origin.map(round), ...(c.extra.__rescale ? { rescale: true } : {}) };
			}
			if (c.inflate) warnings.add('Inflate is left out: Java models do not have it.');
			const faces: Json = {};
			for (const f of FACES) {
				const face = c.faces[f];
				if (!face || face.disabled) continue;
				faces[f] = {
					...face.extra,
					uv: face.uv.map(round),
					...(face.rotation ? { rotation: face.rotation } : {}),
					texture: face.texture && keys.has(face.texture) ? `#${keys.get(face.texture)}` : '#missing',
					...(face.cullface ? { cullface: face.cullface } : {}),
					...(face.tintindex !== undefined ? { tintindex: face.tintindex } : {})
				};
			}
			el.faces = faces;
			return el;
		});
		if (Object.keys(data.groups).length) {
			const node = (id: string): unknown => {
				const g = data.groups[id];
				if (!g) return index.get(id);
				return { ...g.extra, name: g.name, origin: g.origin, color: g.color, children: g.children.map(node).filter((n) => n !== undefined) };
			};
			out.groups = data.root.map(node).filter((n) => n !== undefined);
		} else delete out.groups;
	}
	return { text: stringify(out), warnings: [...warnings] };
}
