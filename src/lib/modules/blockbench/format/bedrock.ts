import { stringify } from './json';
import { rest } from './bbmodel';
import { applyBoxUv } from './uv';
import { FACES, emptyModel, num, uuid, vec3, type Cube, type Face, type Group, type ModelData, type Uv, type Vec3 } from './types';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Bedrock's X axis points the other way: Blockbench mirrors it on import and export. */
const flipPivot = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
const flipRotation = (r: Vec3): Vec3 => [-r[0], -r[1], r[2]];
const round = (n: number) => Math.round(n * 1e4) / 1e4 || 0;

/** The geometry in a Bedrock model file: the current layout or the 1.8 one. */
function geometryOf(json: Json): { geometry: Json; legacy?: string } | undefined {
	const list = json['minecraft:geometry'];
	if (Array.isArray(list) && isObject(list[0])) return { geometry: list[0] };
	const key = Object.keys(json).find((k) => k.startsWith('geometry.') && isObject(json[k]));
	return key ? { geometry: json[key] as Json, legacy: key } : undefined;
}

export function isBedrockGeometry(json: unknown): boolean {
	return isObject(json) && !!geometryOf(json);
}

/** Reads a Bedrock entity or block geometry (`.geo.json`). */
export function readBedrock(json: Json, name = 'model'): ModelData {
	const found = geometryOf(json);
	if (!found) throw new Error('This file has no Bedrock geometry');
	const { geometry, legacy } = found;
	const description = isObject(geometry.description) ? geometry.description : {};
	const data = emptyModel('bedrock', 'bedrock');
	data.name = typeof description.identifier === 'string' ? description.identifier.replace(/^geometry\./, '') : (legacy?.replace(/^geometry\./, '') ?? name);
	const width = num(description.texture_width ?? geometry.texturewidth, 64);
	const height = num(description.texture_height ?? geometry.textureheight, 64);
	data.resolution = { width, height };
	data.boxUv = true;
	const texture = { uuid: uuid(), name: 'texture', width: 0, height: 0, uvWidth: width, uvHeight: height, extra: {} };
	data.textures.push(texture);

	const byName = new Map<string, Group>();
	const bones = (Array.isArray(geometry.bones) ? geometry.bones : []).filter(isObject);
	for (const bone of bones) {
		const pivot = flipPivot(vec3(bone.pivot));
		const group: Group = {
			kind: 'group',
			uuid: uuid(),
			name: typeof bone.name === 'string' ? bone.name : 'bone',
			origin: pivot,
			rotation: flipRotation(vec3(bone.rotation)),
			visible: true,
			color: 0,
			children: [],
			extra: rest(bone, ['name', 'pivot', 'rotation', 'cubes', 'parent'])
		};
		data.groups[group.uuid] = group;
		byName.set(group.name, group);
		for (const raw of Array.isArray(bone.cubes) ? bone.cubes : []) {
			if (!isObject(raw)) continue;
			const origin = vec3(raw.origin);
			const size = vec3(raw.size);
			const from: Vec3 = [-(origin[0] + size[0]), origin[1], origin[2]];
			const cube: Cube = {
				kind: 'cube',
				uuid: uuid(),
				name: group.name,
				visible: true,
				color: Object.keys(data.elements).length % 8,
				from,
				to: [from[0] + size[0], from[1] + size[1], from[2] + size[2]],
				origin: raw.pivot ? flipPivot(vec3(raw.pivot)) : [...pivot],
				rotation: flipRotation(vec3(raw.rotation)),
				inflate: num(raw.inflate, 0),
				boxUv: !isObject(raw.uv),
				uvOffset: Array.isArray(raw.uv) ? [num(raw.uv[0]), num(raw.uv[1])] : [0, 0],
				mirrorUv: typeof raw.mirror === 'boolean' ? raw.mirror : !!bone.mirror,
				faces: {},
				extra: rest(raw, ['origin', 'size', 'pivot', 'rotation', 'inflate', 'uv', 'mirror'])
			};
			if (cube.boxUv) {
				for (const f of FACES) cube.faces[f] = { uv: [0, 0, 0, 0], texture: texture.uuid, rotation: 0 };
				applyBoxUv(cube);
			} else {
				const uv = raw.uv as Json;
				for (const f of FACES) {
					const rf = uv[f];
					if (!isObject(rf)) continue;
					const at = Array.isArray(rf.uv) ? rf.uv : [0, 0];
					const s = Array.isArray(rf.uv_size) ? rf.uv_size : [0, 0];
					const face: Face = { uv: [num(at[0]), num(at[1]), num(at[0]) + num(s[0]), num(at[1]) + num(s[1])] as Uv, texture: texture.uuid, rotation: 0 };
					cube.faces[f] = face;
				}
			}
			data.elements[cube.uuid] = cube;
			group.children.push(cube.uuid);
		}
	}
	for (const bone of bones) {
		const group = byName.get(String(bone.name));
		const parent = typeof bone.parent === 'string' ? byName.get(bone.parent) : undefined;
		if (!group) continue;
		if (parent && parent !== group) parent.children.push(group.uuid);
		else data.root.push(group.uuid);
	}
	data.extra = { file: rest(json, ['minecraft:geometry', ...(legacy ? [legacy] : [])]), geometry: rest(geometry, ['description', 'bones', 'texturewidth', 'textureheight']), description: rest(description, ['identifier', 'texture_width', 'texture_height']) };
	if (legacy) data.extra.legacy = legacy;
	return data;
}

/** Writes Bedrock geometry; cubes outside any group get a bone of their own. */
export function writeBedrock(data: ModelData): { text: string; warnings: string[] } {
	const warnings = new Set<string>();
	const bones: Json[] = [];
	const cubeJson = (c: Cube): Json => {
		const size: Vec3 = [c.to[0] - c.from[0], c.to[1] - c.from[1], c.to[2] - c.from[2]];
		const out: Json = { ...c.extra, origin: [round(-(c.from[0] + size[0])), round(c.from[1]), round(c.from[2])], size: size.map(round) };
		if (c.rotation.some((r) => r)) {
			out.pivot = flipPivot(c.origin).map(round);
			out.rotation = flipRotation(c.rotation).map(round);
		}
		if (c.inflate) out.inflate = c.inflate;
		if (c.boxUv) {
			out.uv = c.uvOffset;
			if (c.mirrorUv) out.mirror = true;
		} else {
			const uv: Json = {};
			for (const f of FACES) {
				const face = c.faces[f];
				if (!face || face.disabled) continue;
				uv[f] = { uv: [face.uv[0], face.uv[1]], uv_size: [round(face.uv[2] - face.uv[0]), round(face.uv[3] - face.uv[1])] };
			}
			out.uv = uv;
		}
		return out;
	};
	const visit = (id: string, parent?: string) => {
		const g = data.groups[id];
		const e = data.elements[id];
		if (g) {
			const cubes = g.children.map((c) => data.elements[c]).filter((c): c is Cube => c?.kind === 'cube');
			bones.push({
				...g.extra,
				name: g.name,
				...(parent ? { parent } : {}),
				pivot: flipPivot(g.origin).map(round),
				...(g.rotation.some((r) => r) ? { rotation: flipRotation(g.rotation).map(round) } : {}),
				...(cubes.length ? { cubes: cubes.map(cubeJson) } : {})
			});
			for (const c of g.children) if (data.groups[c]) visit(c, g.name);
			if (g.children.some((c) => data.elements[c] && data.elements[c]!.kind !== 'cube')) warnings.add('Meshes are left out: Bedrock geometry holds cubes only.');
		} else if (e?.kind === 'cube') {
			bones.push({ name: e.name || 'bone', pivot: [0, 0, 0], cubes: [cubeJson(e)] });
		} else if (e) warnings.add('Meshes are left out: Bedrock geometry holds cubes only.');
	};
	for (const id of data.root) visit(id);
	const extra = data.extra as { file?: Json; geometry?: Json; description?: Json; legacy?: string };
	const description = { identifier: `geometry.${data.name.replace(/^geometry\./, '')}`, texture_width: data.resolution.width, texture_height: data.resolution.height, ...extra.description };
	const geometry = { description, ...extra.geometry, bones };
	// Old 1.8 files are written in the current layout.
	const out = { ...extra.file, format_version: extra.legacy ? '1.12.0' : (extra.file?.format_version ?? '1.12.0'), 'minecraft:geometry': [geometry] };
	return { text: stringify(out), warnings: [...warnings] };
}
