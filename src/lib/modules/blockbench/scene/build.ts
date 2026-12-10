import * as THREE from 'three';
import { sampleChannel } from '../format/animation';
import { FACES, type Animation, type Cube, type FaceName, type Group, type Mesh, type ModelData, type Texture, type Vec3 } from '../format/types';

/** Blockbench's marker colours, by `color` index. */
export const MARKER_COLORS = ['#3e90ff', '#ffe14d', '#ff8c2c', '#e5484d', '#ee66ff', '#4ba3ff', '#40d96a', '#a6e22e'];

const DEG = Math.PI / 180;

export interface ViewOptions {
	/** Lit faces (off: full brightness, like Blockbench's "shading" off). */
	shading: boolean;
	/** Draw textures (off: faces in their marker colour). */
	textures: boolean;
	wireframe: boolean;
}

/** One THREE texture per model texture, made again when its image changes. */
export class TextureCache {
	#entries = new Map<string, { source: string; texture: THREE.Texture }>();
	#materials = new Map<string, THREE.Material>();
	constructor(private onLoad: () => void) {}

	get(texture: Texture): THREE.Texture | undefined {
		if (!texture.source) return undefined;
		const entry = this.#entries.get(texture.uuid);
		if (entry?.source === texture.source) return entry.texture;
		entry?.texture.dispose();
		const image = new Image();
		const map = new THREE.Texture(image);
		map.magFilter = THREE.NearestFilter;
		map.minFilter = THREE.NearestFilter;
		map.generateMipmaps = false;
		map.colorSpace = THREE.SRGBColorSpace;
		image.onload = () => {
			map.needsUpdate = true;
			this.onLoad();
		};
		image.src = texture.source;
		this.#entries.set(texture.uuid, { source: texture.source, texture: map });
		this.#clearMaterials(texture.uuid);
		return map;
	}

	/** Material for a texture (or a marker colour when there is none). */
	material(key: string, make: () => THREE.Material): THREE.Material {
		let m = this.#materials.get(key);
		if (!m) {
			m = make();
			this.#materials.set(key, m);
		}
		return m;
	}

	#clearMaterials(uuid: string) {
		for (const [key, m] of this.#materials)
			if (key.includes(uuid)) {
				m.dispose();
				this.#materials.delete(key);
			}
	}

	dispose() {
		for (const e of this.#entries.values()) e.texture.dispose();
		for (const m of this.#materials.values()) m.dispose();
		this.#entries.clear();
		this.#materials.clear();
	}
}

export interface BuiltScene {
	root: THREE.Group;
	/** Scene object for every element and group, by uuid. */
	objects: Map<string, THREE.Object3D>;
	/** Pickable meshes (cubes and meshes). */
	meshes: THREE.Mesh[];
}

/**
 * The corners of each face as seen from outside: top left, top right,
 * bottom right, bottom left, the way Minecraft maps a face's UV.
 */
function corners(face: FaceName, [x1, y1, z1]: Vec3, [x2, y2, z2]: Vec3): Vec3[] {
	switch (face) {
		case 'north':
			return [[x2, y2, z1], [x1, y2, z1], [x1, y1, z1], [x2, y1, z1]];
		case 'south':
			return [[x1, y2, z2], [x2, y2, z2], [x2, y1, z2], [x1, y1, z2]];
		case 'east':
			return [[x2, y2, z2], [x2, y2, z1], [x2, y1, z1], [x2, y1, z2]];
		case 'west':
			return [[x1, y2, z1], [x1, y2, z2], [x1, y1, z2], [x1, y1, z1]];
		case 'up':
			return [[x1, y2, z1], [x2, y2, z1], [x2, y2, z2], [x1, y2, z2]];
		case 'down':
			return [[x1, y1, z2], [x2, y1, z2], [x2, y1, z1], [x1, y1, z1]];
	}
}

const NORMALS: Record<FaceName, Vec3> = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };

function setTransform(object: THREE.Object3D, position: Vec3, rotation: Vec3) {
	object.position.set(...position);
	object.rotation.order = 'ZYX';
	object.rotation.set(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG);
}

export function cubeGeometry(cube: Cube, data: ModelData): { geometry: THREE.BufferGeometry; faces: (FaceName | undefined)[] } {
	const g = cube.inflate;
	const from: Vec3 = [cube.from[0] - g - cube.origin[0], cube.from[1] - g - cube.origin[1], cube.from[2] - g - cube.origin[2]];
	const to: Vec3 = [cube.to[0] + g - cube.origin[0], cube.to[1] + g - cube.origin[1], cube.to[2] + g - cube.origin[2]];
	const positions: number[] = [];
	const normals: number[] = [];
	const uvs: number[] = [];
	const index: number[] = [];
	const geometry = new THREE.BufferGeometry();
	const faces: FaceName[] = [];
	for (const name of FACES) {
		const face = cube.faces[name];
		if (!face || face.disabled) continue;
		const texture = data.textures.find((t) => t.uuid === face.texture);
		const uw = texture?.uvWidth || data.resolution.width || 16;
		const uh = texture?.uvHeight || data.resolution.height || 16;
		const [u1, v1, u2, v2] = face.uv;
		const uv: [number, number][] = [
			[u1, v1],
			[u2, v1],
			[u2, v2],
			[u1, v2]
		];
		const steps = ((Math.round(face.rotation / 90) % 4) + 4) % 4;
		const base = positions.length / 3;
		corners(name, from, to).forEach((p, i) => {
			positions.push(...p);
			normals.push(...NORMALS[name]);
			const [u, v] = uv[(i - steps + 4) % 4]!;
			uvs.push(u / uw, 1 - v / uh);
		});
		index.push(base, base + 3, base + 1, base + 1, base + 3, base + 2);
		geometry.addGroup(index.length - 6, 6, faces.length);
		faces.push(name);
	}
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	geometry.setIndex(index);
	return { geometry, faces };
}

function meshGeometry(mesh: Mesh, data: ModelData): { geometry: THREE.BufferGeometry; textures: (string | null)[] } {
	const positions: number[] = [];
	const uvs: number[] = [];
	const index: number[] = [];
	const geometry = new THREE.BufferGeometry();
	const textures: (string | null)[] = [];
	for (const face of Object.values(mesh.faces)) {
		let keys = face.vertices.filter((k) => mesh.vertices[k]);
		if (keys.length < 3) continue;
		if (keys.length === 4) keys = sortQuad(keys, mesh.vertices);
		const texture = data.textures.find((t) => t.uuid === face.texture);
		const uw = texture?.uvWidth || data.resolution.width || 16;
		const uh = texture?.uvHeight || data.resolution.height || 16;
		const base = positions.length / 3;
		for (const k of keys) {
			positions.push(...mesh.vertices[k]!);
			const [u, v] = face.uv[k] ?? [0, 0];
			uvs.push(u / uw, 1 - v / uh);
		}
		const start = index.length;
		for (let i = 1; i < keys.length - 1; i++) index.push(base, base + i, base + i + 1);
		let material = textures.indexOf(face.texture);
		if (material < 0) material = textures.push(face.texture) - 1;
		geometry.addGroup(start, index.length - start, material);
	}
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	geometry.setIndex(index);
	geometry.computeVertexNormals();
	return { geometry, textures };
}

/** Puts a quad's corners in order around its middle, so it splits into two triangles cleanly. */
function sortQuad(keys: string[], vertices: Record<string, Vec3>): string[] {
	const p = keys.map((k) => new THREE.Vector3(...vertices[k]!));
	const center = p.reduce((a, b) => a.clone().add(b)).multiplyScalar(0.25);
	const normal = new THREE.Vector3().subVectors(p[1]!, p[0]!).cross(new THREE.Vector3().subVectors(p[2]!, p[0]!)).normalize();
	const axisX = new THREE.Vector3().subVectors(p[0]!, center).normalize();
	const axisY = new THREE.Vector3().crossVectors(normal, axisX);
	const angle = (v: THREE.Vector3) => {
		const d = new THREE.Vector3().subVectors(v, center);
		return Math.atan2(d.dot(axisY), d.dot(axisX));
	};
	return keys.map((k, i) => [k, angle(p[i]!)] as const).sort((a, b) => a[1] - b[1]).map(([k]) => k);
}

function faceMaterial(cache: TextureCache, data: ModelData, textureId: string | null, color: number, view: ViewOptions): THREE.Material {
	const texture = view.textures ? data.textures.find((t) => t.uuid === textureId) : undefined;
	const map = texture ? cache.get(texture) : undefined;
	const key = `${map ? textureId : `color${color}`}:${view.shading}:${view.wireframe}`;
	return cache.material(key, () => {
		const params = map
			? { map, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide, wireframe: view.wireframe }
			: { color: new THREE.Color(MARKER_COLORS[color % 8]).lerp(new THREE.Color('#ffffff'), 0.35), side: THREE.DoubleSide, wireframe: view.wireframe };
		return view.shading ? new THREE.MeshLambertMaterial(params) : new THREE.MeshBasicMaterial(params);
	});
}

/** Builds the scene for a model. Java block models sit with the block's centre at the origin, as in Blockbench. */
export function buildScene(data: ModelData, cache: TextureCache, view: ViewOptions): BuiltScene {
	const root = new THREE.Group();
	if (data.modelFormat === 'java_block' || data.format === 'java') root.position.set(-8, 0, -8);
	const objects = new Map<string, THREE.Object3D>();
	const meshes: THREE.Mesh[] = [];

	const add = (id: string, parent: THREE.Object3D, parentOrigin: Vec3) => {
		const group = data.groups[id];
		if (group) {
			const object = new THREE.Group();
			const rel: Vec3 = [group.origin[0] - parentOrigin[0], group.origin[1] - parentOrigin[1], group.origin[2] - parentOrigin[2]];
			setTransform(object, rel, group.rotation);
			object.visible = group.visible;
			object.userData = { uuid: id, rest: { position: rel, rotation: group.rotation } };
			parent.add(object);
			objects.set(id, object);
			for (const c of group.children) add(c, object, group.origin);
			return;
		}
		const element = data.elements[id];
		if (!element) return;
		if (element.kind === 'cube') {
			const { geometry, faces } = cubeGeometry(element, data);
			const materials = faces.map((f) => faceMaterial(cache, data, element.faces[f!]!.texture, element.color, view));
			const mesh = new THREE.Mesh(geometry, materials);
			setTransform(mesh, [element.origin[0] - parentOrigin[0], element.origin[1] - parentOrigin[1], element.origin[2] - parentOrigin[2]], element.rotation);
			mesh.visible = element.visible;
			mesh.userData = { uuid: id, faces };
			parent.add(mesh);
			objects.set(id, mesh);
			meshes.push(mesh);
		} else if (element.kind === 'mesh') {
			const { geometry, textures } = meshGeometry(element, data);
			const mesh = new THREE.Mesh(geometry, textures.map((t) => faceMaterial(cache, data, t, element.color, view)));
			setTransform(mesh, [element.origin[0] - parentOrigin[0], element.origin[1] - parentOrigin[1], element.origin[2] - parentOrigin[2]], element.rotation);
			mesh.visible = element.visible;
			mesh.userData = { uuid: id };
			parent.add(mesh);
			objects.set(id, mesh);
			meshes.push(mesh);
		} else {
			const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshBasicMaterial({ color: MARKER_COLORS[element.color % 8], wireframe: true }));
			marker.position.set(element.position[0] - parentOrigin[0], element.position[1] - parentOrigin[1], element.position[2] - parentOrigin[2]);
			marker.visible = element.visible;
			marker.userData = { uuid: id, marker: true };
			parent.add(marker);
			objects.set(id, marker);
			meshes.push(marker);
		}
	};
	for (const id of data.root) add(id, root, [0, 0, 0]);
	return { root, objects, meshes };
}

/** Poses the groups for `animation` at `time` (seconds), or back to rest without one. */
export function pose(scene: BuiltScene, data: ModelData, animation: Animation | undefined, time: number): void {
	for (const [id, object] of scene.objects) {
		const rest = object.userData.rest as { position: Vec3; rotation: Vec3 } | undefined;
		if (!rest) continue;
		setTransform(object, rest.position, rest.rotation);
		object.scale.set(1, 1, 1);
		if (!animation) continue;
		const group = data.groups[id] as Group;
		const frames = animation.bones[id] ?? animation.bones[group.name];
		if (!frames) continue;
		const r = sampleChannel(frames, 'rotation', time);
		if (r) {
			object.rotation.x -= r[0] * DEG;
			object.rotation.y -= r[1] * DEG;
			object.rotation.z += r[2] * DEG;
		}
		const p = sampleChannel(frames, 'position', time);
		if (p) {
			object.position.x -= p[0];
			object.position.y += p[1];
			object.position.z += p[2];
		}
		const s = sampleChannel(frames, 'scale', time);
		if (s) object.scale.set(s[0] || 1e-5, s[1] || 1e-5, s[2] || 1e-5);
	}
}

export function disposeScene(scene: BuiltScene): void {
	scene.root.traverse((o) => {
		if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
	});
}
