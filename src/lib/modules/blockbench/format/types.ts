/**
 * The model as the editor holds it, close to Blockbench's own `.bbmodel`
 * layout: elements and groups by uuid, an outliner of uuids, textures and
 * animations. Readers for Java and Bedrock files produce the same shape.
 * Anything a reader does not understand stays in `extra`, so saving keeps it.
 */

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type Uv = [number, number, number, number];

export type FaceName = 'north' | 'east' | 'south' | 'west' | 'up' | 'down';
export const FACES: FaceName[] = ['north', 'east', 'south', 'west', 'up', 'down'];

/** Where a model comes from, and so how it is saved. */
export type ModelFormat = 'bbmodel' | 'java' | 'bedrock' | 'optifine';

export interface Face {
	/** [u1, v1, u2, v2] in the texture's UV units (its `uvWidth` by `uvHeight`). */
	uv: Uv;
	/** Texture uuid; null shows the face untextured. */
	texture: string | null;
	/** Clockwise turns of the texture on the face: 0, 90, 180 or 270. */
	rotation: number;
	/** Java: the face is culled against this neighbour. */
	cullface?: string;
	/** Java: tint index (grass, leaves). */
	tintindex?: number;
	/** Not drawn (and left out of Java files), but its UV is kept. */
	disabled?: boolean;
	extra?: Record<string, unknown>;
}

interface Base {
	uuid: string;
	name: string;
	visible: boolean;
	/** Blockbench's marker colour, 0 to 7. */
	color: number;
	extra: Record<string, unknown>;
}

export interface Cube extends Base {
	kind: 'cube';
	from: Vec3;
	to: Vec3;
	/** Pivot of the rotation. */
	origin: Vec3;
	/** Degrees, applied Z then Y then X (as Blockbench does). */
	rotation: Vec3;
	inflate: number;
	/** UV laid out from `uvOffset` like an entity texture, instead of per face. */
	boxUv: boolean;
	uvOffset: Vec2;
	mirrorUv: boolean;
	/** Faces that exist; a missing face is not drawn. */
	faces: Partial<Record<FaceName, Face>>;
}

export interface MeshFace {
	vertices: string[];
	uv: Record<string, Vec2>;
	texture: string | null;
	extra?: Record<string, unknown>;
}

export interface Mesh extends Base {
	kind: 'mesh';
	origin: Vec3;
	rotation: Vec3;
	vertices: Record<string, Vec3>;
	faces: Record<string, MeshFace>;
}

/** Locators, null objects and other elements shown as a point and kept as they are. */
export interface Marker extends Base {
	kind: 'marker';
	type: string;
	position: Vec3;
}

export type Element = Cube | Mesh | Marker;

export interface Group {
	kind: 'group';
	uuid: string;
	name: string;
	origin: Vec3;
	rotation: Vec3;
	visible: boolean;
	color: number;
	/** Element and group uuids, in outliner order. */
	children: string[];
	extra: Record<string, unknown>;
}

export interface Texture {
	uuid: string;
	name: string;
	/** Image as a data URL (or object URL) once loaded; undefined when missing. */
	source?: string;
	/** Java: the texture variable ("all", "side") and its resource ("block/stone"). */
	key?: string;
	resource?: string;
	/** File the texture came from or is saved to, when known. */
	path?: string;
	/** Image size in pixels (0 until loaded). */
	width: number;
	height: number;
	/** Size of the UV space faces use for this texture. */
	uvWidth: number;
	uvHeight: number;
	extra: Record<string, unknown>;
}

export type Interpolation = 'linear' | 'catmullrom' | 'step' | 'bezier';
export type Channel = 'rotation' | 'position' | 'scale';

/** A value per axis; strings are Molang expressions. */
export type DataPoint = { x: number | string; y: number | string; z: number | string };

export interface Keyframe {
	channel: Channel;
	time: number;
	interpolation: Interpolation;
	/** One point, or two (before and after) for a jump at this time. */
	points: DataPoint[];
}

export interface Animation {
	uuid: string;
	name: string;
	loop: 'once' | 'loop' | 'hold';
	length: number;
	/** Keyframes by group uuid (or bone name for Bedrock files). */
	bones: Record<string, Keyframe[]>;
}

export interface ModelData {
	format: ModelFormat;
	/** Blockbench's model format ("java_block", "free", "bedrock", ...). */
	modelFormat: string;
	name: string;
	resolution: { width: number; height: number };
	/** New cubes use box UV. */
	boxUv: boolean;
	elements: Record<string, Element>;
	groups: Record<string, Group>;
	/** Top-level uuids, in outliner order. */
	root: string[];
	textures: Texture[];
	animations: Animation[];
	/** Raw animations (bbmodel) kept as read, so saving does not lose detail. */
	rawAnimations?: unknown[];
	/** Format details kept for saving (`meta`, `display`, `parent`, ...). */
	extra: Record<string, unknown>;
}

export function uuid(): string {
	return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

export function vec3(value: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
	if (!Array.isArray(value)) return [...fallback];
	return [num(value[0], fallback[0]), num(value[1], fallback[1]), num(value[2], fallback[2])];
}

export function num(value: unknown, fallback = 0): number {
	const n = typeof value === 'string' ? Number(value) : value;
	return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export function emptyModel(format: ModelFormat, modelFormat = format === 'java' ? 'java_block' : format === 'bedrock' ? 'bedrock' : format === 'optifine' ? 'optifine_entity' : 'free'): ModelData {
	return {
		format,
		modelFormat,
		name: 'model',
		resolution: { width: 16, height: 16 },
		boxUv: format === 'bedrock' || format === 'optifine',
		elements: {},
		groups: {},
		root: [],
		textures: [],
		animations: [],
		extra: {}
	};
}

/** Parent group of a node, or undefined at the top. */
export function parentOf(data: ModelData, id: string): Group | undefined {
	return Object.values(data.groups).find((g) => g.children.includes(id));
}

/** Children list that holds `id` (a group's, or the outliner's). */
export function siblingsOf(data: ModelData, id: string): string[] {
	return parentOf(data, id)?.children ?? data.root;
}

/** Every uuid under `id` (itself included), depth first. */
export function descendants(data: ModelData, id: string): string[] {
	const group = data.groups[id];
	return group ? [id, ...group.children.flatMap((c) => descendants(data, c))] : [id];
}

/** Elements in outliner order. */
export function orderedElements(data: ModelData): Element[] {
	const out: Element[] = [];
	const walk = (ids: string[]) => {
		for (const id of ids) {
			if (data.groups[id]) walk(data.groups[id].children);
			else if (data.elements[id]) out.push(data.elements[id]);
		}
	};
	walk(data.root);
	return out;
}

/** Copy for an undo step: elements and groups are copied, textures and animations shared (they are replaced, never changed in place). */
export function cloneData(data: ModelData): ModelData {
	return {
		...data,
		resolution: { ...data.resolution },
		elements: Object.fromEntries(Object.entries(data.elements).map(([k, v]) => [k, structuredClone(v)])),
		groups: Object.fromEntries(Object.entries(data.groups).map(([k, v]) => [k, structuredClone(v)])),
		root: [...data.root],
		textures: [...data.textures],
		animations: [...data.animations]
	};
}
