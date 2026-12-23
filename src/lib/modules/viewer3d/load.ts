import * as THREE from 'three';
import type { GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { nativeErrorMessage, readBytes } from '#lib/app/native-project.ts';
import { basename, dirname, extname, join } from '#lib/core/paths/paths.ts';



export interface LoadedModel {
	root: THREE.Object3D;
	animations: THREE.AnimationClip[];
	/** The format counts Z as up (3D printing); the viewer turns it. */
	zUp: boolean;
	/** Files the model names that were not found. */
	missing: string[];
}

/** Where a file named inside a model may lie: as written, next to the model, or in its usual texture folder. */
export function candidates(modelPath: string, name: string): string[] {
	const dir = dirname(modelPath);
	let plain = name;
	try {
		plain = decodeURIComponent(name);
	} catch {
		// A name with a stray percent sign is used as it is.
	}
	plain = plain.replace(/\\/g, '/').replace(/^file:\/+/i, '');
	const file = plain.split('/').pop()!;
	const relative = /^([a-z]:|\/)/i.test(plain) ? [] : [resolve(dir, plain)];
	return [...new Set([...relative, join(dir, file), join(dir, 'textures', file), join(dirname(dir), 'textures', file)])];
}

function resolve(dir: string, relative: string): string {
	let at = dir;
	for (const part of relative.split('/')) {
		if (!part || part === '.') continue;
		at = part === '..' ? dirname(at) : join(at, part);
	}
	return at;
}

const isUrl = (name: string) => /^(data|blob):/i.test(name);

function dataBytes(uri: string): ArrayBuffer {
	const comma = uri.indexOf(',');
	const body = uri.slice(comma + 1);
	const text = /;base64/i.test(uri.slice(0, comma)) ? atob(body) : decodeURIComponent(body);
	return Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer;
}

/**
 * Reads the files a model refers to through the app, so it works for
 * folders in the browser and on other devices, and never from the internet.
 */
class ModelFiles {
	readonly missing: string[] = [];

	constructor(private readonly path: string) {}

	async read(name: string): Promise<ArrayBuffer> {
		if (/^data:/i.test(name)) return dataBytes(name);
		if (!/^https?:/i.test(name))
			for (const path of candidates(this.path, name)) {
				try {
					return await readBytes(path);
				} catch {
					// Try the next place.
				}
			}
		const file = basename(name.replace(/\\/g, '/')) || name;
		if (!this.missing.includes(file)) this.missing.push(file);
		throw new Error(`"${file}" was not found`);
	}
}

/** Loads textures as pictures; `loaded` runs for each, found or not, as some arrive after the model shows. */
class PictureLoader extends THREE.Loader<THREE.Texture> {
	constructor(
		private readonly files: ModelFiles,
		private readonly loaded: () => void
	) {
		super();
	}

	override load(name: string, onLoad?: (texture: THREE.Texture) => void, _progress?: unknown, onError?: (error: unknown) => void): THREE.Texture {
		const texture = new THREE.Texture();
		void this.#image(name).then(
			(image) => {
				texture.image = image;
				texture.needsUpdate = true;
				onLoad?.(texture);
				this.loaded();
			},
			(error) => {
				onError?.(error);
				this.loaded();
			}
		);
		return texture;
	}

	async #image(name: string): Promise<HTMLImageElement | HTMLCanvasElement> {
		if (/\.tga$/i.test(name) && !isUrl(name)) {
			const { TGALoader } = await import('three/examples/jsm/loaders/TGALoader.js');
			const { data, width, height } = new TGALoader().parse(await this.files.read(name)) as unknown as { data: Uint8Array; width: number; height: number };
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
			return canvas;
		}
		const url = isUrl(name) ? name : URL.createObjectURL(new Blob([await this.files.read(name)], extname(name) === 'svg' ? { type: 'image/svg+xml' } : undefined));
		try {
			const image = new Image();
			image.src = url;
			await image.decode();
			return image;
		} finally {
			if (url !== name) URL.revokeObjectURL(url);
		}
	}
}

const surface = () => new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide });

function fromGeometry(geometry: THREE.BufferGeometry): THREE.Object3D {
	const colors = geometry.hasAttribute('color');
	// A PLY without faces is a cloud of points.
	if (!geometry.index && geometry.getAttribute('position') && !geometry.hasAttribute('normal') && geometry.userData.points) {
		return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: colors, color: colors ? 0xffffff : 0xb8c0cc }));
	}
	if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
	const material = surface();
	if (colors) {
		material.vertexColors = true;
		material.color.set(0xffffff);
	}
	return new THREE.Mesh(geometry, material);
}

export async function loadModel(path: string, onTexture: () => void): Promise<LoadedModel> {
	const bytes = await readBytes(path);
	const files = new ModelFiles(path);
	const pictures = new PictureLoader(files, onTexture);
	const manager = new THREE.LoadingManager();
	manager.addHandler(/^/, pictures);
	const text = () => new TextDecoder().decode(bytes);
	const done = (root: THREE.Object3D, animations: THREE.AnimationClip[] = [], zUp = false): LoadedModel => ({ root, animations, zUp, missing: files.missing });

	switch (extname(path)) {
		case 'glb':
		case 'gltf': {
			const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
				import('three/examples/jsm/loaders/GLTFLoader.js'),
				import('three/examples/jsm/loaders/DRACOLoader.js'),
				import('three/examples/jsm/libs/meshopt_decoder.module.js')
			]);
			const draco = new DRACOLoader().setDecoderPath('/draco/');
			const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
			loader.register((parser: GLTFParser) => {
				const own = parser as unknown as { textureLoader: unknown; loadBuffer(index: number): Promise<ArrayBuffer> };
				const original = own.loadBuffer.bind(parser);
				own.textureLoader = pictures;
				own.loadBuffer = (index) => {
					const uri = (parser.json as { buffers?: { uri?: string }[] }).buffers?.[index]?.uri;
					return uri ? files.read(uri) : original(index);
				};
				return { name: 'CREACORE_files' };
			});
			try {
				const gltf = await loader.parseAsync(bytes, '');
				return done(gltf.scene, gltf.animations);
			} finally {
				draco.dispose();
			}
		}
		case 'obj': {
			const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]);
			const source = text();
			const loader = new OBJLoader(manager);
			const library = /^mtllib\s+(.+?)\s*$/m.exec(source)?.[1];
			if (library) {
				try {
					const materials = new MTLLoader(manager).parse(new TextDecoder().decode(await files.read(library)), '');
					materials.preload();
					loader.setMaterials(materials);
				} catch {
					// Shown without its materials; `missing` names the file.
				}
			}
			const root = loader.parse(source);
			if (!library)
				root.traverse((o) => {
					if (!(o instanceof THREE.Mesh)) return;
					o.material = surface();
					if ((o.geometry as THREE.BufferGeometry).hasAttribute('color')) {
						o.material.vertexColors = true;
						o.material.color.set(0xffffff);
					}
				});
			return done(root);
		}
		case 'stl': {
			const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
			return done(fromGeometry(new STLLoader().parse(bytes)), [], true);
		}
		case 'ply': {
			const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
			const geometry = new PLYLoader().parse(bytes);
			geometry.userData.points = !/element face [1-9]/.test(new TextDecoder().decode(bytes.slice(0, 4096)));
			return done(fromGeometry(geometry));
		}
		case 'fbx': {
			const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
			const root = new FBXLoader(manager).parse(bytes, '');
			return done(root, root.animations);
		}
		case '3mf': {
			const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
			return done(new ThreeMFLoader(manager).parse(bytes), [], true);
		}
		case 'dae': {
			const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
			const collada = new ColladaLoader(manager).parse(text(), '');
			if (!collada?.scene) throw new Error('This Collada file could not be read');
			return done(collada.scene, collada.scene.animations);
		}
		default:
			throw new Error(nativeErrorMessage(`No reader for .${extname(path)}`));
	}
}

export interface ModelStats {
	triangles: number;
	vertices: number;
	meshes: number;
	materials: number;
	textures: number;
}

function materialsOf(object: THREE.Object3D): THREE.Material[] {
	const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
	return material ? (Array.isArray(material) ? material : [material]) : [];
}
const texturesOf = (material: THREE.Material) => Object.values(material).filter((v): v is THREE.Texture => v instanceof THREE.Texture);

export function measure(root: THREE.Object3D): ModelStats {
	const geometries = new Set<string>();
	const materials = new Set<string>();
	const textures = new Set<string>();
	const stats: ModelStats = { triangles: 0, vertices: 0, meshes: 0, materials: 0, textures: 0 };
	root.traverse((o) => {
		const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
		if (!geometry) return;
		const count = geometry.getAttribute('position')?.count ?? 0;
		if (o instanceof THREE.Mesh) {
			stats.meshes++;
			stats.triangles += ((geometry.index?.count ?? count) / 3) * (o instanceof THREE.InstancedMesh ? o.count : 1);
		}
		if (!geometries.has(geometry.uuid)) stats.vertices += count;
		geometries.add(geometry.uuid);
		for (const m of materialsOf(o)) {
			materials.add(m.uuid);
			for (const t of texturesOf(m)) textures.add(t.uuid);
		}
	});
	return { ...stats, triangles: Math.round(stats.triangles), materials: materials.size, textures: textures.size };
}

export function disposeModel(root: THREE.Object3D): void {
	root.traverse((o) => {
		(o as THREE.Mesh).geometry?.dispose();
		for (const m of materialsOf(o)) {
			for (const t of texturesOf(m)) t.dispose();
			m.dispose();
		}
	});
}

export function setWireframe(root: THREE.Object3D, on: boolean): void {
	root.traverse((o) => {
		for (const m of materialsOf(o)) if ('wireframe' in m) m.wireframe = on;
	});
}
