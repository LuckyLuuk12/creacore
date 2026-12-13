import { rest } from './bbmodel';
import { stringify } from './json';
import { applyBoxUv } from './uv';
import { FACES, emptyModel, num, uuid, vec3, type Cube, type Face, type FaceName, type Group, type ModelData, type Texture, type Uv, type Vec3 } from './types';

/**
 * OptiFine Custom Entity Models: `.jem` files (a whole entity, a list of
 * parts) and `.jpm` files (one part, used on its own or referenced from a
 * jem part's "model"). The coordinates follow Blockbench's OptiFine codec,
 * so models look and save the same as there: a top-level part's pivot is
 * minus its "translate" and its boxes are absolute; a submodel of a part has
 * an absolute "translate", deeper submodels one relative to their parent,
 * and boxes in submodels are relative to their submodel's translate.
 * "invertAxis" is written as "xy", as Blockbench and the vanilla templates do.
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const round = (n: number) => Math.round(n * 1e4) / 1e4 || 0;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const UV_KEY: Record<FaceName, string> = { north: 'uvNorth', east: 'uvEast', south: 'uvSouth', west: 'uvWest', up: 'uvUp', down: 'uvDown' };

/** Keys a part or submodel holds that this reader turns into groups and cubes. */
const MODEL_KEYS = ['id', 'part', 'translate', 'rotate', 'mirrorTexture', 'invertAxis', 'boxes', 'submodel', 'submodels', 'texture', 'textureSize'];
const BOX_KEYS = ['coordinates', 'textureOffset', 'sizeAdd', ...Object.values(UV_KEY)];
/** Keys of a part that belong in the jem even when the part's model is in a jpm. */
const JEM_ONLY = ['part', 'id', 'model', 'attach', 'scale', 'animations', 'baseId'];

/** A jpm file a jem part points to with "model", once read. */
export interface PartFile {
	/** Where the jpm was found. */
	path: string;
	json: Json;
}

export const isJem = (json: unknown): boolean => isObject(json) && Array.isArray(json.models);

/** The jpm files a jem's parts point to ("model": "head.jpm"). */
export function partReferences(json: Json): string[] {
	const models = Array.isArray(json.models) ? json.models.filter(isObject) : [];
	return [...new Set(models.map((m) => m.model).filter((m): m is string => typeof m === 'string' && !!m))];
}

/** Reads an OptiFine entity model (`.jem`); `parts` holds the jpm files its parts point to. */
export function readJem(json: Json, name = 'model', parts: Map<string, PartFile> = new Map()): ModelData {
	const data = emptyModel('optifine', 'optifine_entity');
	data.name = name;
	data.boxUv = true;
	const size = sizeOf(json.textureSize) ?? { width: 64, height: 32 };
	data.resolution = size;
	const textures = new Map<string, Texture>();
	const textureFor = (path: unknown, uvSize: unknown): Texture | undefined => {
		if (typeof path !== 'string' || !path) return undefined;
		const found = textures.get(path);
		if (found) return found;
		const s = sizeOf(uvSize) ?? size;
		const texture: Texture = { uuid: uuid(), name: path.split(/[\\/:]/).pop()!, resource: path, width: 0, height: 0, uvWidth: s.width, uvHeight: s.height, extra: {} };
		textures.set(path, texture);
		data.textures.push(texture);
		return texture;
	};
	// Without a texture OptiFine uses the entity's own; a picture next to the file stands in for it.
	const main = textureFor(json.texture, json.textureSize) ?? { uuid: uuid(), name, width: 0, height: 0, uvWidth: size.width, uvHeight: size.height, extra: { optifineDefault: true } };
	if (!data.textures.includes(main)) data.textures.unshift(main);

	const models = (Array.isArray(json.models) ? json.models : []).filter(isObject);
	let boxCubes = 0;
	let allCubes = 0;
	for (const entry of models) {
		const ref = typeof entry.model === 'string' ? entry.model : undefined;
		const file = ref ? parts.get(ref) : undefined;
		const part: Json = file ? { ...file.json, ...entry } : entry;
		const partName = String(part.part ?? part.id ?? `part${data.root.length + 1}`);
		const group = makeGroup(partName, vec3(part.translate).map((n) => -n || 0) as Vec3, part, ['model']);
		if (part.id !== undefined && part.id !== part.part) group.extra.id = part.id;
		if (ref) group.extra.model = ref;
		if (file) {
			// The jpm's own texture keys stay in it, even when they match the jem's.
			const own = Object.fromEntries(['texture', 'textureSize'].filter((k) => k in file.json).map((k) => [k, file.json[k]]));
			group.extra.__part = { path: file.path, ref, entryKeys: Object.keys(entry), fileKeys: Object.keys(file.json), own };
		}
		data.groups[group.uuid] = group;
		data.root.push(group.uuid);
		const texture = textureFor(part.texture, part.textureSize) ?? main;
		const counts = readContent(data, part, group, 0, true, texture, textureFor);
		boxCubes += counts.box;
		allCubes += counts.all;
	}
	data.boxUv = allCubes === 0 || boxCubes > allCubes / 2;
	data.extra = { file: rest(json, ['textureSize', 'texture', 'models']) };
	return data;
}

/** Reads an OptiFine part model (`.jpm`) as a model with one part. */
export function readJpm(json: Json, name = 'part'): ModelData {
	const data = readJem({ textureSize: json.textureSize, texture: json.texture, models: [{ ...rest(json, ['textureSize', 'texture']), part: json.id ?? name }] }, name);
	data.modelFormat = 'optifine_part';
	const group = data.groups[data.root[0]!];
	if (group && json.id === undefined) group.extra.__noId = true;
	return data;
}

function sizeOf(value: unknown): { width: number; height: number } | undefined {
	if (!Array.isArray(value)) return undefined;
	return { width: num(value[0], 64) || 64, height: num(value[1], 32) || 32 };
}

function makeGroup(name: string, origin: Vec3, model: Json, keep: string[] = []): Group {
	return {
		kind: 'group',
		uuid: uuid(),
		name,
		origin,
		rotation: vec3(model.rotate),
		visible: true,
		color: 0,
		children: [],
		extra: rest(model, [...MODEL_KEYS, ...keep])
	};
}

/** Adds the boxes and submodels of `model` to `group`; counts the cubes read (box UV and all). */
function readContent(
	data: ModelData,
	model: Json,
	group: Group,
	depth: number,
	top: boolean,
	texture: Texture,
	textureFor: (path: unknown, size: unknown) => Texture | undefined
): { box: number; all: number } {
	const counts = { box: 0, all: 0 };
	const mirror = typeof model.mirrorTexture === 'string' && model.mirrorTexture.includes('u');
	for (const box of (Array.isArray(model.boxes) ? model.boxes : []).filter(isObject)) {
		const c = Array.isArray(box.coordinates) ? box.coordinates.map((n) => num(n)) : [0, 0, 0, 0, 0, 0];
		let from: Vec3 = [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
		if (!top) from = add(from, group.origin);
		const perFace = !Array.isArray(box.textureOffset) && FACES.some((f) => Array.isArray(box[UV_KEY[f]]));
		const cube: Cube = {
			kind: 'cube',
			uuid: uuid(),
			name: typeof box.name === 'string' ? box.name : group.name,
			visible: true,
			color: Object.keys(data.elements).length % 8,
			from,
			to: [from[0] + (c[3] ?? 0), from[1] + (c[4] ?? 0), from[2] + (c[5] ?? 0)],
			origin: [...group.origin],
			rotation: [0, 0, 0],
			inflate: num(box.sizeAdd, 0),
			boxUv: !perFace,
			uvOffset: Array.isArray(box.textureOffset) ? [num(box.textureOffset[0]), num(box.textureOffset[1])] : [0, 0],
			mirrorUv: mirror,
			faces: {},
			extra: rest(box, [...BOX_KEYS, 'name'])
		};
		if (perFace) {
			for (const f of FACES) {
				const uv = box[UV_KEY[f]];
				if (!Array.isArray(uv)) continue;
				const face: Face = { uv: [num(uv[0]), num(uv[1]), num(uv[2]), num(uv[3])] as Uv, texture: texture.uuid, rotation: 0 };
				cube.faces[f] = face;
			}
		} else {
			for (const f of FACES) cube.faces[f] = { uv: [0, 0, 0, 0], texture: texture.uuid, rotation: 0 };
			applyBoxUv(cube);
			counts.box++;
		}
		counts.all++;
		data.elements[cube.uuid] = cube;
		group.children.push(cube.uuid);
	}
	const subs = [...(isObject(model.submodel) ? [model.submodel] : []), ...(Array.isArray(model.submodels) ? model.submodels : [])].filter(isObject);
	let count = 0;
	for (const s of subs) {
		let origin: Vec3;
		if (Array.isArray(s.translate)) origin = depth >= 1 ? add(vec3(s.translate), group.origin) : vec3(s.translate);
		else origin = depth >= 1 ? [...group.origin] : [0, 0, 0];
		const name = typeof s.id === 'string' && s.id ? s.id : typeof s.comment === 'string' && s.comment ? s.comment : `${group.name}_sub_${count}`;
		count++;
		const child = makeGroup(name, origin, s);
		if (typeof s.id !== 'string') child.extra.__noId = true;
		data.groups[child.uuid] = child;
		group.children.push(child.uuid);
		const own = textureFor(s.texture, s.textureSize) ?? texture;
		const c = readContent(data, s, child, depth + 1, false, own, textureFor);
		counts.box += c.box;
		counts.all += c.all;
	}
	return counts;
}

// Writing

/** The jem text, plus the jpm files that parts read from a jpm are written back to. */
export interface JemOutput {
	text: string;
	warnings: string[];
	files: { path: string; text: string }[];
}

/**
 * Writes an OptiFine entity model. Top-level groups become parts. With
 * `inline`, parts that came from a jpm are written into the jem instead
 * (for a copy saved elsewhere).
 */
export function writeJem(data: ModelData, inline = false): JemOutput {
	const warnings = new Set<string>();
	const files: { path: string; text: string }[] = [];
	const texturePath = (t: Texture | undefined) => (t ? (t.resource ?? (t.extra.optifineDefault ? undefined : t.name)) : undefined);
	const main = data.textures[0];
	const out: Json = {};
	const file = (data.extra.file ?? {}) as Json;
	const mainPath = texturePath(main);
	if (mainPath) out.texture = mainPath;
	out.textureSize = main && !main.extra.optifineDefault ? [main.uvWidth, main.uvHeight] : [data.resolution.width, data.resolution.height];
	Object.assign(out, file);
	const models: Json[] = [];
	for (const id of data.root) {
		const group = data.groups[id];
		if (!group) {
			if (data.elements[id]) warnings.add('Cubes outside a group are left out: every OptiFine part is a group.');
			continue;
		}
		const part = writePart(data, group, main, texturePath, warnings);
		const info = group.extra.__part as { path: string; ref: string; entryKeys: string[]; fileKeys: string[]; own: Json } | undefined;
		if (info && !inline && group.extra.model === info.ref) {
			// The part's model goes back to its jpm; the jem keeps what it said itself.
			const entry: Json = {};
			const jpm: Json = { ...info.own };
			for (const [k, v] of Object.entries(part)) {
				if (JEM_ONLY.includes(k) || (info.entryKeys.includes(k) && !info.fileKeys.includes(k))) entry[k] = v;
				else jpm[k] = v;
			}
			entry.model = info.ref;
			files.push({ path: info.path, text: stringify(jpm) });
			models.push(entry);
		} else {
			if (inline) delete part.model;
			models.push(part);
		}
	}
	out.models = models;
	return { text: stringify(out), warnings: [...warnings], files };
}

/** Writes the model's first group as an OptiFine part (`.jpm`). */
export function writeJpm(data: ModelData): { text: string; warnings: string[] } {
	const warnings = new Set<string>();
	const groups = data.root.filter((id) => data.groups[id]);
	if (groups.length > 1) warnings.add('Only the first group is written: a part model holds one part.');
	const main = data.textures[0];
	const group = data.groups[groups[0] ?? ''];
	const part: Json = group ? writePart(data, group, main, (t) => t?.resource, warnings) : { invertAxis: 'xy', boxes: [] };
	delete part.part;
	if (group?.extra.__noId) delete part.id;
	const out: Json = { ...(main?.resource ? { texture: main.resource } : {}), textureSize: main ? [main.uvWidth, main.uvHeight] : [data.resolution.width, data.resolution.height], ...part };
	return { text: stringify(out), warnings: [...warnings] };
}

function writePart(data: ModelData, group: Group, main: Texture | undefined, texturePath: (t: Texture | undefined) => string | undefined, warnings: Set<string>): Json {
	const extra = cleanExtra(group.extra);
	const part: Json = { part: group.name, id: typeof group.extra.id === 'string' ? group.extra.id : group.name, invertAxis: 'xy', translate: group.origin.map((n) => round(-n)) };
	if (group.rotation.some((r) => r)) part.rotate = group.rotation.map(round);
	Object.assign(part, extra);
	writeContent(data, group, part, 0, true, main, texturePath, warnings);
	return part;
}

function cleanExtra(extra: Record<string, unknown>): Json {
	return Object.fromEntries(Object.entries(extra).filter(([k]) => !k.startsWith('__') && k !== 'id'));
}

function writeContent(
	data: ModelData,
	group: Group,
	model: Json,
	depth: number,
	top: boolean,
	parentTexture: Texture | undefined,
	texturePath: (t: Texture | undefined) => string | undefined,
	warnings: Set<string>
): void {
	const cubes = group.children.map((c) => data.elements[c]).filter((e): e is Cube => e?.kind === 'cube');
	if (group.children.some((c) => data.elements[c] && data.elements[c]!.kind !== 'cube')) warnings.add('Meshes and markers are left out: OptiFine models hold boxes only.');
	// A group's own texture: the one all of its cubes use, when it differs from its parent's.
	const used = new Set(cubes.flatMap((c) => FACES.map((f) => c.faces[f]?.texture).filter((t): t is string => !!t)));
	const texture = used.size === 1 ? (data.textures.find((t) => used.has(t.uuid)) ?? parentTexture) : parentTexture;
	if (used.size > 1) warnings.add('A group uses more than one texture; OptiFine allows one per part or submodel.');
	if (texture && texture !== parentTexture) {
		const path = texturePath(texture);
		if (path) model.texture = path;
		if (!parentTexture || texture.uvWidth !== parentTexture.uvWidth || texture.uvHeight !== parentTexture.uvHeight) model.textureSize = [texture.uvWidth, texture.uvHeight];
	}
	const mirrored = cubes.filter((c) => c.mirrorUv).length;
	if (mirrored && mirrored < cubes.length) warnings.add('Mirrored and unmirrored cubes in one group: OptiFine mirrors a whole part or submodel.');
	if (mirrored > cubes.length / 2) model.mirrorTexture = 'u';
	else delete model.mirrorTexture;

	if (cubes.length) {
		model.boxes = cubes.map((cube) => {
			if (cube.rotation.some((r) => r)) warnings.add('Cube rotation is left out: in OptiFine models only parts and submodels rotate.');
			const size = sub(cube.to, cube.from);
			const at = top ? cube.from : sub(cube.from, group.origin);
			const box: Json = { ...cube.extra, coordinates: [...at, ...size].map(round) };
			if (cube.boxUv) box.textureOffset = [...cube.uvOffset];
			else
				for (const f of FACES) {
					const face = cube.faces[f];
					if (face && face.texture !== null && !face.disabled) box[UV_KEY[f]] = [...face.uv];
				}
			if (cube.inflate) box.sizeAdd = cube.inflate;
			return box;
		});
	} else delete model.boxes;

	const children = group.children.map((c) => data.groups[c]).filter((g): g is Group => !!g);
	if (children.length) {
		model.submodels = children.map((child) => {
			const translate = depth >= 1 ? sub(child.origin, group.origin) : child.origin;
			const s: Json = { id: child.name, invertAxis: 'xy', translate: translate.map(round) };
			if (child.rotation.some((r) => r)) s.rotate = child.rotation.map(round);
			Object.assign(s, cleanExtra(child.extra));
			writeContent(data, child, s, depth + 1, false, texture, texturePath, warnings);
			return s;
		});
	} else delete model.submodels;
	delete model.submodel;
}
