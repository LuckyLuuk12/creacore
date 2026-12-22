import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { statPath } from '#lib/app/native-project.ts';
import { disposeModel, loadModel } from './load';

const SIZE = 640;
const MAX_KEPT = 60;
const stills = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

/** A picture of a model on a transparent background, as a blob URL. Drawn one at a time and kept until the file changes. */
export async function modelStill(path: string): Promise<string> {
	const entry = await statPath(path);
	const key = `${path}:${entry?.modified ?? 0}:${entry?.size ?? 0}`;
	let still = stills.get(key);
	if (!still) {
		still = queue.then(() => render(path));
		queue = still.catch(() => undefined);
		stills.set(key, still);
		still.catch(() => stills.delete(key));
		const oldest = stills.keys().next().value;
		if (stills.size > MAX_KEPT && oldest) stills.delete(oldest);
	}
	return still;
}

async function render(path: string): Promise<string> {
	const model = await loadModel(path, () => {});
	const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
	const scene = new THREE.Scene();
	const generator = new THREE.PMREMGenerator(renderer);
	const room = new RoomEnvironment();
	try {
		renderer.setSize(SIZE, SIZE, false);
		renderer.toneMapping = THREE.NeutralToneMapping;
		scene.environment = generator.fromScene(room, 0.04).texture;
		const sun = new THREE.DirectionalLight(0xffffff, 1.2);
		sun.position.set(0.5, 1, 0.8);
		scene.add(sun, model.root);
		if (model.zUp) model.root.rotation.x -= Math.PI / 2;
		// Textures of some formats arrive after the model.
		await new Promise((done) => setTimeout(done, 150));
		const sphere = new THREE.Box3().setFromObject(model.root).getBoundingSphere(new THREE.Sphere());
		const radius = Math.max(sphere.radius, 1e-6);
		const camera = new THREE.PerspectiveCamera(35, 1, radius / 100, radius * 20);
		camera.position.copy(sphere.center).add(new THREE.Vector3(1, 0.7, 1.4).normalize().multiplyScalar((radius / Math.sin(THREE.MathUtils.degToRad(17.5))) * 1.02));
		camera.lookAt(sphere.center);
		renderer.render(scene, camera);
		const blob = await new Promise<Blob | null>((done) => renderer.domElement.toBlob(done, 'image/png'));
		if (!blob) throw new Error('The model could not be drawn');
		return URL.createObjectURL(blob);
	} finally {
		disposeModel(model.root);
		scene.environment?.dispose();
		room.dispose();
		generator.dispose();
		renderer.dispose();
		renderer.forceContextLoss();
	}
}
