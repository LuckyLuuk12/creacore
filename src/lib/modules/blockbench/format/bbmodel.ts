import { stringify } from './json';
import { applyBoxUv } from './uv';
import {
	FACES,
	emptyModel,
	num,
	orderedElements,
	uuid,
	vec3,
	type Animation,
	type Channel,
	type Cube,
	type DataPoint,
	type Element,
	type Face,
	type Group,
	type Interpolation,
	type Keyframe,
	type Mesh,
	type MeshFace,
	type ModelData,
	type Texture,
	type Vec2
} from './types';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Copy of `source` without `keys`. */
export function rest(source: Json, keys: string[]): Json {
	const out: Json = {};
	for (const [k, v] of Object.entries(source)) if (!keys.includes(k)) out[k] = v;
	return out;
}

/** Reads a Blockbench project (`.bbmodel`). */
export function readBbmodel(text: string): ModelData {
	const json = JSON.parse(text) as Json;
	if (!isObject(json)) throw new Error('This is not a Blockbench model');
	const meta = isObject(json.meta) ? json.meta : {};
	const data = emptyModel('bbmodel', typeof meta.model_format === 'string' ? meta.model_format : 'free');
	data.name = typeof json.name === 'string' ? json.name : 'model';
	const res = isObject(json.resolution) ? json.resolution : {};
	data.resolution = { width: num(res.width, 16), height: num(res.height, 16) };
	data.boxUv = !!meta.box_uv;

	data.textures = (Array.isArray(json.textures) ? json.textures : []).filter(isObject).map((t) => readTexture(t, data.resolution));
	ownIds(data.textures);
	const textureRef = (value: unknown): string | null => {
		if (typeof value === 'number') return data.textures[value]?.uuid ?? null;
		if (typeof value === 'string') return data.textures.find((t) => t.uuid === value)?.uuid ?? null;
		return null;
	};

	for (const raw of Array.isArray(json.elements) ? json.elements : []) {
		if (!isObject(raw)) continue;
		const element = readElement(raw, data.boxUv, textureRef);
		data.elements[element.uuid] = element;
	}

	// Groups are either inside the outliner (older files) or listed apart.
	const separate = Array.isArray(json.groups);
	const listed = new Map<string, Json>();
	if (separate) for (const g of json.groups as unknown[]) if (isObject(g) && typeof g.uuid === 'string') listed.set(g.uuid, g);
	const placed = new Set<string>();
	const readNode = (node: unknown): string | undefined => {
		if (typeof node === 'string') {
			if (!data.elements[node] || placed.has(node)) return undefined;
			placed.add(node);
			return node;
		}
		if (!isObject(node)) return undefined;
		const base = { ...(typeof node.uuid === 'string' ? listed.get(node.uuid) : undefined), ...node };
		const group: Group = {
			kind: 'group',
			uuid: typeof base.uuid === 'string' && !data.groups[base.uuid] ? base.uuid : uuid(),
			name: typeof base.name === 'string' ? base.name : 'group',
			origin: vec3(base.origin),
			rotation: vec3(base.rotation),
			visible: base.visibility !== false,
			color: num(base.color, 0),
			children: [],
			extra: rest(base, ['uuid', 'name', 'origin', 'rotation', 'visibility', 'color', 'children'])
		};
		data.groups[group.uuid] = group;
		for (const child of Array.isArray(base.children) ? base.children : []) {
			const id = readNode(child);
			if (id) group.children.push(id);
		}
		return group.uuid;
	};
	for (const node of Array.isArray(json.outliner) ? json.outliner : []) {
		const id = readNode(node);
		if (id) data.root.push(id);
	}
	for (const id of Object.keys(data.elements)) if (!placed.has(id)) data.root.push(id);

	if (Array.isArray(json.animations)) {
		data.rawAnimations = json.animations;
		data.animations = json.animations.filter(isObject).map((a) => readAnimation(a, data));
		ownIds(data.animations);
	}
	data.extra = rest(json, ['name', 'resolution', 'textures', 'elements', 'outliner', 'groups', 'animations']);
	if (separate) data.extra.__separateGroups = true;
	return data;
}

/** Some tools write the same id twice; the later one gets its own. */
function ownIds(items: { uuid: string }[]): void {
	const seen = new Set<string>();
	for (const item of items) {
		if (seen.has(item.uuid)) item.uuid = uuid();
		seen.add(item.uuid);
	}
}

function readTexture(t: Json, resolution: ModelData['resolution']): Texture {
	const source = typeof t.source === 'string' && t.source.startsWith('data:') ? t.source : undefined;
	return {
		uuid: typeof t.uuid === 'string' ? t.uuid : uuid(),
		name: typeof t.name === 'string' ? t.name : 'texture',
		source,
		path: typeof t.path === 'string' && t.path ? t.path : undefined,
		width: num(t.width, 0),
		height: num(t.height, 0),
		uvWidth: num(t.uv_width, resolution.width),
		uvHeight: num(t.uv_height, resolution.height),
		extra: rest(t, ['uuid', 'name', 'source', 'path', 'width', 'height', 'uv_width', 'uv_height'])
	};
}

function readElement(raw: Json, boxDefault: boolean, textureRef: (v: unknown) => string | null): Element {
	const type = typeof raw.type === 'string' ? raw.type : 'cube';
	const base = {
		uuid: typeof raw.uuid === 'string' ? raw.uuid : uuid(),
		name: typeof raw.name === 'string' ? raw.name : type,
		visible: raw.visibility !== false,
		color: num(raw.color, 0)
	};
	if (type === 'cube') {
		const faces: Cube['faces'] = {};
		const rawFaces = isObject(raw.faces) ? raw.faces : {};
		for (const name of FACES) {
			const f = rawFaces[name];
			if (!isObject(f)) continue;
			const uv = Array.isArray(f.uv) ? f.uv : [0, 0, 0, 0];
			const face: Face = {
				uv: [num(uv[0]), num(uv[1]), num(uv[2]), num(uv[3])],
				texture: textureRef(f.texture),
				rotation: num(f.rotation, 0),
				extra: rest(f, ['uv', 'texture', 'rotation', 'cullface', 'tintindex'])
			};
			if (f.texture === null) face.disabled = true;
			if (typeof f.cullface === 'string') face.cullface = f.cullface;
			if (typeof f.tintindex === 'number') face.tintindex = f.tintindex;
			faces[name] = face;
		}
		const cube: Cube = {
			...base,
			kind: 'cube',
			from: vec3(raw.from),
			to: vec3(raw.to),
			origin: vec3(raw.origin, vec3(raw.from)),
			rotation: vec3(raw.rotation),
			inflate: num(raw.inflate, 0),
			boxUv: typeof raw.box_uv === 'boolean' ? raw.box_uv : boxDefault,
			uvOffset: Array.isArray(raw.uv_offset) ? [num(raw.uv_offset[0]), num(raw.uv_offset[1])] : [0, 0],
			mirrorUv: !!raw.mirror_uv,
			faces,
			extra: rest(raw, ['type', 'uuid', 'name', 'visibility', 'color', 'from', 'to', 'origin', 'rotation', 'inflate', 'box_uv', 'uv_offset', 'mirror_uv', 'faces'])
		};
		if (cube.boxUv && FACES.some((n) => !cube.faces[n])) applyBoxUv(cube);
		return cube;
	}
	if (type === 'mesh') {
		const vertices: Mesh['vertices'] = {};
		if (isObject(raw.vertices)) for (const [k, v] of Object.entries(raw.vertices)) vertices[k] = vec3(v);
		const faces: Record<string, MeshFace> = {};
		if (isObject(raw.faces))
			for (const [k, f] of Object.entries(raw.faces)) {
				if (!isObject(f)) continue;
				const uv: Record<string, Vec2> = {};
				if (isObject(f.uv)) for (const [vk, p] of Object.entries(f.uv)) if (Array.isArray(p)) uv[vk] = [num(p[0]), num(p[1])];
				faces[k] = {
					vertices: Array.isArray(f.vertices) ? f.vertices.filter((x): x is string => typeof x === 'string') : [],
					uv,
					texture: textureRef(f.texture),
					extra: rest(f, ['vertices', 'uv', 'texture'])
				};
			}
		return {
			...base,
			kind: 'mesh',
			origin: vec3(raw.origin),
			rotation: vec3(raw.rotation),
			vertices,
			faces,
			extra: rest(raw, ['type', 'uuid', 'name', 'visibility', 'color', 'origin', 'rotation', 'vertices', 'faces'])
		};
	}
	return {
		...base,
		kind: 'marker',
		type,
		position: vec3(raw.position ?? raw.from ?? raw.origin),
		extra: rest(raw, ['type', 'uuid', 'name', 'visibility', 'color', 'position'])
	};
}

const CHANNELS: Channel[] = ['rotation', 'position', 'scale'];
const INTERPOLATIONS: Interpolation[] = ['linear', 'catmullrom', 'step', 'bezier'];

function point(p: unknown): DataPoint {
	const o = isObject(p) ? p : {};
	const v = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' ? (x.trim() === '' ? 0 : Number.isFinite(Number(x)) ? Number(x) : x) : 0);
	return { x: v(o.x), y: v(o.y), z: v(o.z) };
}

function readAnimation(a: Json, data: ModelData): Animation {
	const bones: Record<string, Keyframe[]> = {};
	const animators = isObject(a.animators) ? a.animators : {};
	for (const [key, animator] of Object.entries(animators)) {
		if (!isObject(animator) || (animator.type && animator.type !== 'bone')) continue;
		const target = data.groups[key] ? key : typeof animator.name === 'string' ? animator.name : key;
		const frames: Keyframe[] = [];
		for (const k of Array.isArray(animator.keyframes) ? animator.keyframes : []) {
			if (!isObject(k) || !CHANNELS.includes(k.channel as Channel)) continue;
			const points = (Array.isArray(k.data_points) ? k.data_points : []).map(point);
			if (!points.length) continue;
			frames.push({
				channel: k.channel as Channel,
				time: num(k.time, 0),
				interpolation: INTERPOLATIONS.includes(k.interpolation as Interpolation) ? (k.interpolation as Interpolation) : 'linear',
				points
			});
		}
		if (frames.length) bones[target] = frames.sort((x, y) => x.time - y.time);
	}
	const loop = a.loop === 'loop' || a.loop === 'hold' ? a.loop : 'once';
	return { uuid: typeof a.uuid === 'string' ? a.uuid : uuid(), name: typeof a.name === 'string' ? a.name : 'animation', loop, length: num(a.length, 0), bones };
}

/** Writes a Blockbench project. */
export function writeBbmodel(data: ModelData): string {
	const extra = rest(data.extra, ['__separateGroups', '__inheritedElements', '__textureAliases', '__inheritedTextures']);
	const meta = isObject(extra.meta) ? extra.meta : {};
	const textureIndex = new Map(data.textures.map((t, i) => [t.uuid, i]));
	const out: Json = {
		...extra,
		meta: { format_version: '4.10', ...meta, model_format: data.modelFormat, box_uv: data.boxUv },
		name: data.name,
		resolution: { ...data.resolution }
	};
	const inOutliner = orderedElements(data);
	const all = [...inOutliner, ...Object.values(data.elements).filter((e) => !inOutliner.includes(e))];
	out.elements = all.map((e) => writeElement(e, textureIndex));

	const separate = !!data.extra.__separateGroups;
	const groupJson = (g: Group): Json => ({ ...g.extra, name: g.name, origin: g.origin, color: g.color, uuid: g.uuid, ...(g.rotation.some((r) => r) ? { rotation: g.rotation } : {}), visibility: g.visible });
	const node = (id: string): unknown => {
		const g = data.groups[id];
		if (!g) return id;
		const children = g.children.map(node);
		if (separate) return { uuid: g.uuid, isOpen: g.extra.isOpen ?? false, children };
		return { ...groupJson(g), children };
	};
	if (separate) out.groups = Object.values(data.groups).map(groupJson);
	out.outliner = data.root.map(node);
	out.textures = data.textures.map((t) => ({
		...t.extra,
		path: t.path ?? '',
		name: t.name,
		width: t.width,
		height: t.height,
		uv_width: t.uvWidth,
		uv_height: t.uvHeight,
		uuid: t.uuid,
		...(t.source?.startsWith('data:') ? { source: t.source } : {})
	}));
	if (data.rawAnimations) out.animations = data.rawAnimations;
	return stringify(out);
}

function writeElement(e: Element, textureIndex: Map<string, number>): Json {
	const base = { name: e.name, color: e.color, visibility: e.visible, uuid: e.uuid };
	if (e.kind === 'cube') {
		const faces: Json = {};
		for (const name of FACES) {
			const f = e.faces[name];
			if (!f) {
				faces[name] = { uv: [0, 0, 0, 0], texture: null };
				continue;
			}
			faces[name] = {
				...f.extra,
				uv: f.uv,
				...(f.rotation ? { rotation: f.rotation } : {}),
				texture: f.disabled ? null : f.texture && textureIndex.has(f.texture) ? textureIndex.get(f.texture) : false,
				...(f.cullface ? { cullface: f.cullface } : {}),
				...(f.tintindex !== undefined ? { tintindex: f.tintindex } : {})
			};
		}
		return {
			...e.extra,
			...base,
			type: 'cube',
			box_uv: e.boxUv,
			...(e.inflate ? { inflate: e.inflate } : {}),
			...(e.mirrorUv ? { mirror_uv: true } : {}),
			from: e.from,
			to: e.to,
			origin: e.origin,
			...(e.rotation.some((r) => r) ? { rotation: e.rotation } : {}),
			uv_offset: e.uvOffset,
			faces
		};
	}
	if (e.kind === 'mesh') {
		const faces: Json = {};
		for (const [k, f] of Object.entries(e.faces)) faces[k] = { ...f.extra, uv: f.uv, vertices: f.vertices, texture: f.texture && textureIndex.has(f.texture) ? textureIndex.get(f.texture) : null };
		return { ...e.extra, ...base, type: 'mesh', origin: e.origin, rotation: e.rotation, vertices: e.vertices, faces };
	}
	return { ...e.extra, ...base, type: e.type, position: e.position };
}
