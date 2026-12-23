import * as THREE from 'three';
import type { Format } from './formats';
import { buildMesh, type Mesh, type Place } from './mesh';
import type { BlockShape } from './models';
import type { Structure } from './structure';

export interface Looks {
	structure: Structure;
	shapes: (BlockShape | undefined)[];
	places: Map<string, Place>;
	plain: Place;
	/** All pictures together. */
	sheet: HTMLCanvasElement;
}

/** Colours as they are on the screen to amounts of light, which 3D files want. */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

/** The colour that the picture on each face has from far away. */
function averages(sheet: HTMLCanvasElement): (u: number, v: number) => [number, number, number] {
	const { width, height } = sheet;
	const { data } = sheet.getContext('2d')!.getImageData(0, 0, width, height);
	const known = new Map<string, [number, number, number]>();
	return (u, v) => {
		// Four samples a side are enough of a picture of 16 pixels.
		const x = Math.min(width - 1, Math.floor(u * width));
		const y = Math.min(height - 1, Math.floor(v * height));
		const key = `${x},${y}`;
		let c = known.get(key);
		if (!c) {
			const at = (y * width + x) * 4;
			known.set(key, (c = [data[at]!, data[at + 1]!, data[at + 2]!]));
		}
		return c;
	};
}

function geometryOf(m: Mesh, sheet: HTMLCanvasElement | undefined, textured: boolean): THREE.BufferGeometry {
	const colours = new Float32Array(m.colours.length);
	if (textured || !sheet) for (let i = 0; i < colours.length; i++) colours[i] = LINEAR[m.colours[i]!]!;
	else {
		const at = averages(sheet);
		for (let face = 0; face < m.colours.length / 12; face++) {
			const sum = [0, 0, 0];
			const uv = (corner: number, axis: number) => m.uvs[face * 8 + corner * 2 + axis]!;
			for (let i = 0; i < 16; i++) {
				const [s, t] = [((i % 4) + 0.5) / 4, (Math.floor(i / 4) + 0.5) / 4];
				const mix = (axis: number) => (uv(0, axis) * (1 - s) + uv(3, axis) * s) * (1 - t) + (uv(1, axis) * (1 - s) + uv(2, axis) * s) * t;
				at(mix(0), mix(1)).forEach((c, n) => (sum[n]! += LINEAR[c]! / 16));
			}
			for (let i = 0; i < 12; i++) colours[face * 12 + i] = LINEAR[m.colours[face * 12 + i]!]! * sum[i % 3]!;
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
	if (textured) g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
	g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
	g.setIndex(new THREE.BufferAttribute(m.index, 1));
	g.computeVertexNormals();
	return g;
}

/** The layers that are shown as a file for other 3D programs. One block is one metre; in STL one millimetre. */
export async function exportStructure({ structure, shapes, places, plain, sheet }: Looks, low: number, high: number, format: Format): Promise<{ file: Blob; cut: boolean }> {
	const made = buildMesh(structure, shapes, places, plain, low, high, false);
	if (!made.solid.index.length && !made.clear.index.length) throw new Error('There is nothing to export in these layers');
	const textured = format === 'glb' && places.size > 0;
	const map = textured ? new THREE.CanvasTexture(sheet) : null;
	if (map) {
		map.magFilter = map.minFilter = THREE.NearestFilter;
		map.generateMipmaps = false;
		map.flipY = false;
		map.colorSpace = THREE.SRGBColorSpace;
	}
	const group = new THREE.Group();
	const add = (mesh: Mesh, name: string, looks: THREE.MeshStandardMaterialParameters) => {
		if (!mesh.index.length) return;
		const part = new THREE.Mesh(geometryOf(mesh, places.size ? sheet : undefined, textured), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, map, ...looks }));
		part.name = name;
		group.add(part);
	};
	add(made.solid, 'Blocks', textured ? { alphaTest: 0.3 } : {});
	add(made.clear, 'See-through', { transparent: true, opacity: textured ? 0.85 : 0.5 });
	if (format === 'stl') group.rotation.x = Math.PI / 2;
	group.updateMatrixWorld(true);
	try {
		if (format === 'glb') {
			const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
			return { file: new Blob([(await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer], { type: 'model/gltf-binary' }), cut: made.cut };
		}
		if (format === 'obj') {
			const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
			return { file: new Blob([new OBJExporter().parse(group)], { type: 'model/obj' }), cut: made.cut };
		}
		if (format === 'ply') {
			const { PLYExporter } = await import('three/examples/jsm/exporters/PLYExporter.js');
			const bytes = await new Promise<ArrayBuffer>((done) => new PLYExporter().parse(group, (r) => done(r as unknown as ArrayBuffer), { binary: true, littleEndian: true }));
			return { file: new Blob([bytes], { type: 'application/octet-stream' }), cut: made.cut };
		}
		const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
		return { file: new Blob([new STLExporter().parse(group, { binary: true }) as unknown as DataView<ArrayBuffer>], { type: 'model/stl' }), cut: made.cut };
	} finally {
		for (const part of group.children as THREE.Mesh[]) {
			part.geometry.dispose();
			(part.material as THREE.Material).dispose();
		}
		map?.dispose();
	}
}
