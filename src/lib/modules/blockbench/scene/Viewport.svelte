<script lang="ts" module>
	export type Tool = 'select' | 'move' | 'resize' | 'rotate' | 'pivot';
	export type ViewName = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';

	export interface ViewportApi {
		setView(view: ViewName): void;
		frame(): void;
		/** Renders the model alone on a transparent background. */
		renderImage(width: number, height: number, crop: boolean, padding: number): Promise<Blob>;
		size(): { width: number; height: number };
		/** The model as binary glTF (.glb), textures included. */
		exportGltf(): Promise<ArrayBuffer>;
	}
</script>

<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import * as THREE from 'three';
	import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
	import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
	import { applyBoxUv } from '../format/uv';
	import type { Animation, Cube, ModelData, Vec3 } from '../format/types';
	import type { BlockModel } from '../model.svelte';
	import { buildScene, disposeScene, pose, TextureCache, type BuiltScene, type ViewOptions } from './build';

	interface Props {
		model: BlockModel;
		view: ViewOptions & { grid: boolean; orthographic: boolean; snap: boolean };
		tool: Tool;
		animation?: Animation;
		time: number;
		api?: ViewportApi;
	}
	let { model, view, tool, animation, time, api = $bindable() }: Props = $props();

	let host: HTMLDivElement;
	let renderer: THREE.WebGLRenderer;
	const scene = new THREE.Scene();
	const perspective = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);
	const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
	let camera: THREE.Camera = perspective;
	let orbit: OrbitControls;
	let gizmo: TransformControls;
	let built: BuiltScene | undefined;
	const helpers = new THREE.Group();
	const outlines = new THREE.Group();
	let needsRender = true;
	let frame = 0;
	let dragging = false;
	let width = 1;
	let height = 1;
	const cache = new TextureCache(() => invalidate());

	const java = $derived(model.data?.format === 'java' || model.data?.modelFormat === 'java_block');

	function invalidate() {
		needsRender = true;
	}

	// Lights: soft from everywhere, stronger from above and in front, so faces read apart.
	scene.add(new THREE.AmbientLight(0xffffff, 1.9));
	const sun = new THREE.DirectionalLight(0xffffff, 1.4);
	sun.position.set(0.4, 1, 0.7);
	scene.add(sun);
	scene.add(helpers, outlines);

	function makeGrid(isJava: boolean) {
		helpers.clear();
		if (isJava) {
			const grid = new THREE.GridHelper(16, 16, 0x5a6a80, 0x3a4250);
			helpers.add(grid);
			const block = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 16, 16)), new THREE.LineBasicMaterial({ color: 0x4a5566, transparent: true, opacity: 0.6 }));
			block.position.y = 8;
			helpers.add(block);
			// North marker: Minecraft's north is -Z.
			const north = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 3), new THREE.MeshBasicMaterial({ color: 0x5a6a80 }));
			north.rotation.x = -Math.PI / 2;
			north.position.set(0, 0, -9.5);
			helpers.add(north);
		} else {
			helpers.add(new THREE.GridHelper(64, 64, 0x5a6a80, 0x343b47));
		}
		const axes = new THREE.AxesHelper(isJava ? 3 : 6);
		axes.position.set(isJava ? -8 : 0, 0.01, isJava ? -8 : 0);
		helpers.add(axes);
	}

	function rebuild(data: ModelData) {
		gizmo?.detach();
		if (built) {
			scene.remove(built.root);
			disposeScene(built);
		}
		built = buildScene(data, cache, view);
		scene.add(built.root);
		pose(built, data, animation, time);
		updateSelection();
		invalidate();
	}

	function updateSelection() {
		for (const child of outlines.children) (child as THREE.LineSegments).geometry.dispose();
		outlines.clear();
		if (!built || !model.data) return;
		built.root.updateMatrixWorld(true);
		for (const id of model.selection) {
			const object = built.objects.get(id);
			if (!object) continue;
			if (object instanceof THREE.Mesh) {
				const lines = new THREE.LineSegments(new THREE.EdgesGeometry(object.geometry), new THREE.LineBasicMaterial({ color: 0x4ba3ff, depthTest: false, transparent: true }));
				lines.renderOrder = 10;
				lines.matrixAutoUpdate = false;
				lines.userData.follow = object;
				outlines.add(lines);
			} else {
				const pivot = new THREE.AxesHelper(2);
				(pivot.material as THREE.Material).depthTest = false;
				pivot.renderOrder = 10;
				pivot.matrixAutoUpdate = false;
				pivot.userData.follow = object;
				outlines.add(pivot);
			}
		}
		attachGizmo();
	}

	function attachGizmo() {
		if (!gizmo || dragging) return;
		const id = model.selection.length === 1 ? model.selection[0] : undefined;
		const object = id ? built?.objects.get(id) : undefined;
		const element = id ? model.data?.elements[id] : undefined;
		const usable = object && tool !== 'select' && !(tool === 'resize' && element?.kind !== 'cube') && !(tool === 'rotate' && element?.kind === 'marker') && !(tool === 'pivot' && element?.kind === 'marker');
		if (!usable) {
			gizmo.detach();
			return;
		}
		gizmo.setMode(tool === 'rotate' ? 'rotate' : tool === 'resize' ? 'scale' : 'translate');
		gizmo.setSpace(tool === 'move' || tool === 'pivot' ? 'world' : 'local');
		gizmo.setTranslationSnap(view.snap ? (tool === 'pivot' ? 0.5 : 1) : null);
		gizmo.setRotationSnap(view.snap ? THREE.MathUtils.degToRad(java ? 22.5 : 15) : null);
		gizmo.setScaleSnap(null);
		gizmo.attach(object);
	}

	/** Turns a finished gizmo drag into a model change. */
	function finishDrag(object: THREE.Object3D, start: { position: THREE.Vector3; rotation: THREE.Euler; scale: THREE.Vector3 }) {
		const id = object.userData.uuid as string;
		const d = model.data;
		if (!d) return;
		const delta = object.position.clone().sub(start.position);
		const snap = (n: number, step: number) => (view.snap ? Math.round(n / step) * step : Math.round(n * 1000) / 1000);
		const add = (v: Vec3): Vec3 => [snap(v[0] + delta.x, 1e-3), snap(v[1] + delta.y, 1e-3), snap(v[2] + delta.z, 1e-3)];
		if (tool === 'move') {
			model.change('Move', (data) => {
				const shift = (x: string) => {
					const g = data.groups[x];
					if (g) {
						g.origin = add(g.origin);
						g.children.forEach(shift);
						return;
					}
					const e = data.elements[x];
					if (!e) return;
					if (e.kind === 'cube') {
						e.from = add(e.from);
						e.to = add(e.to);
						e.origin = add(e.origin);
					} else if (e.kind === 'mesh') e.origin = add(e.origin);
					else e.position = add(e.position);
				};
				shift(id);
			});
		} else if (tool === 'pivot') {
			model.change('Move Pivot', (data) => {
				const item = data.groups[id] ?? data.elements[id];
				if (item && 'origin' in item) item.origin = add(item.origin);
			});
		} else if (tool === 'rotate') {
			const r = object.rotation;
			const deg = (n: number) => Math.round(THREE.MathUtils.radToDeg(n) * 100) / 100;
			model.change('Rotate', (data) => {
				const item = data.groups[id] ?? data.elements[id];
				if (item && 'rotation' in item) item.rotation = [deg(r.x), deg(r.y), deg(r.z)];
			});
		} else if (tool === 'resize') {
			const s = object.scale;
			model.change('Resize', (data) => {
				const c = data.elements[id] as Cube | undefined;
				if (c?.kind !== 'cube') return;
				const scale = [s.x, s.y, s.z];
				const step = view.snap ? 1 : 1e-3;
				const from = c.from.map((v, i) => c.origin[i]! + (v - c.origin[i]!) * scale[i]!);
				const to = c.to.map((v, i) => c.origin[i]! + (v - c.origin[i]!) * scale[i]!);
				c.from = from.map((v, i) => Math.min(v, to[i]!)).map((v) => Math.round(v / step) * step) as Vec3;
				c.to = to.map((v, i) => Math.max(v, from[i]!)).map((v) => Math.round(v / step) * step) as Vec3;
				applyBoxUv(c);
			});
		}
	}

	function resize() {
		width = Math.max(1, host.clientWidth);
		height = Math.max(1, host.clientHeight);
		renderer.setSize(width, height, false);
		perspective.aspect = width / height;
		perspective.updateProjectionMatrix();
		updateOrtho();
		invalidate();
	}

	function updateOrtho(aspect = width / height) {
		const distance = perspective.position.distanceTo(orbit?.target ?? new THREE.Vector3());
		const h = Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2)) * distance;
		ortho.left = -h * aspect;
		ortho.right = h * aspect;
		ortho.top = h;
		ortho.bottom = -h;
		ortho.updateProjectionMatrix();
	}

	function useCamera(orthographic: boolean) {
		camera = orthographic ? ortho : perspective;
		if (orbit) orbit.object = camera;
		if (gizmo) gizmo.camera = camera;
		syncCameras();
		invalidate();
	}

	/** The orthographic camera follows the perspective one, which the orbit moves. */
	function syncCameras() {
		if (camera === ortho) {
			ortho.position.copy(perspective.position);
			ortho.quaternion.copy(perspective.quaternion);
			updateOrtho();
		}
	}

	function bounds(): THREE.Box3 {
		const box = new THREE.Box3();
		if (built) {
			built.root.updateMatrixWorld(true);
			for (const m of built.meshes) if (m.visible) box.expandByObject(m);
		}
		if (box.isEmpty()) box.set(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 16, 8));
		return box;
	}

	const DIRECTIONS: Record<ViewName, [number, number, number]> = {
		front: [0, 0, -1],
		back: [0, 0, 1],
		left: [-1, 0, 0],
		right: [1, 0, 0],
		top: [0, 1, 0.0001],
		bottom: [0, -1, 0.0001],
		iso: [-1, 0.8, -1]
	};

	function place(direction: THREE.Vector3) {
		const box = bounds();
		const center = box.getCenter(new THREE.Vector3());
		const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
		// Fit the narrower of the two angles of view (a tall view is narrow sideways).
		const half = THREE.MathUtils.degToRad(perspective.fov / 2);
		const fit = Math.min(half, Math.atan(Math.tan(half) * perspective.aspect));
		const distance = (radius / Math.sin(fit)) * 1.15;
		orbit.target.copy(center);
		perspective.position.copy(center).add(direction.normalize().multiplyScalar(distance));
		perspective.lookAt(center);
		orbit.update();
		syncCameras();
		invalidate();
	}

	api = {
		setView: (name) => place(new THREE.Vector3(...DIRECTIONS[name])),
		frame: () => place(perspective.position.clone().sub(orbit.target)),
		size: () => ({ width, height }),
		exportGltf: async () => {
			const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
			if (!built) throw new Error('Nothing to export');
			const root = built.root.clone();
			// Java blocks sit centred on the grid in the editor; the file keeps that.
			root.updateMatrixWorld(true);
			return new Promise<ArrayBuffer>((resolve, reject) =>
				new GLTFExporter().parse(root, (result) => (result instanceof ArrayBuffer ? resolve(result) : reject(new Error('Unexpected glTF output'))), reject, { binary: true, onlyVisible: true })
			);
		},
		renderImage: async (w, h, crop, padding) => {
			const offscreen = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
			offscreen.setPixelRatio(1);
			offscreen.setSize(w, h, false);
			offscreen.setClearColor(0x000000, 0);
			offscreen.outputColorSpace = renderer.outputColorSpace;
			const shown: [boolean, boolean] = [helpers.visible, outlines.visible];
			helpers.visible = outlines.visible = false;
			const helper = gizmo.getHelper();
			helper.visible = false;
			let cam: THREE.Camera;
			if (camera === ortho) {
				const o = ortho.clone();
				const half = (o.top - o.bottom) / 2;
				o.left = -half * (w / h);
				o.right = half * (w / h);
				o.updateProjectionMatrix();
				cam = o;
			} else {
				const p = perspective.clone();
				p.aspect = w / h;
				p.updateProjectionMatrix();
				cam = p;
			}
			offscreen.render(scene, cam);
			[helpers.visible, outlines.visible] = shown;
			helper.visible = true;
			let canvas: HTMLCanvasElement = offscreen.domElement;
			if (crop) canvas = cropCanvas(canvas, padding);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
			offscreen.dispose();
			offscreen.forceContextLoss();
			if (!blob) throw new Error('The image could not be made');
			return blob;
		}
	};

	/** Cuts the empty (transparent) border off, keeping `padding` pixels. */
	function cropCanvas(source: HTMLCanvasElement, padding: number): HTMLCanvasElement {
		const copy = document.createElement('canvas');
		copy.width = source.width;
		copy.height = source.height;
		const ctx = copy.getContext('2d')!;
		ctx.drawImage(source, 0, 0);
		const { data, width: w, height: h } = ctx.getImageData(0, 0, copy.width, copy.height);
		let x1 = w;
		let y1 = h;
		let x2 = -1;
		let y2 = -1;
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++)
				if (data[(y * w + x) * 4 + 3]! > 0) {
					if (x < x1) x1 = x;
					if (x > x2) x2 = x;
					if (y < y1) y1 = y;
					if (y > y2) y2 = y;
				}
		if (x2 < 0) return copy;
		const out = document.createElement('canvas');
		out.width = x2 - x1 + 1 + padding * 2;
		out.height = y2 - y1 + 1 + padding * 2;
		out.getContext('2d')!.drawImage(copy, x1, y1, x2 - x1 + 1, y2 - y1 + 1, padding, padding, x2 - x1 + 1, y2 - y1 + 1);
		return out;
	}

	// Picking: a click (not a drag) selects what is under the pointer.
	let down: { x: number; y: number } | undefined;
	function onPointerDown(event: PointerEvent) {
		down = { x: event.clientX, y: event.clientY };
	}
	function onPointerUp(event: PointerEvent) {
		if (!down || event.button !== 0 || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4 || dragging || gizmo.axis) {
			down = undefined;
			return;
		}
		down = undefined;
		const rect = renderer.domElement.getBoundingClientRect();
		const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
		const ray = new THREE.Raycaster();
		ray.setFromCamera(pointer, camera);
		const hit = built ? ray.intersectObjects(built.meshes.filter((m) => isShown(m)), false)[0] : undefined;
		const id = hit?.object.userData.uuid as string | undefined;
		const face = hit && hit.face && hit.object.userData.faces ? (hit.object.userData.faces as string[])[hit.face.materialIndex] : undefined;
		if (!id) {
			if (!event.ctrlKey && !event.shiftKey) model.selection = [];
			return;
		}
		if (event.ctrlKey || event.shiftKey || event.metaKey) model.selection = model.selection.includes(id) ? model.selection.filter((s) => s !== id) : [...model.selection, id];
		else model.selection = [id];
		if (face) model.face = face as typeof model.face;
	}

	function isShown(object: THREE.Object3D): boolean {
		for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
		return true;
	}

	onMount(() => {
		renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		renderer.setPixelRatio(window.devicePixelRatio);
		renderer.setClearColor(0x000000, 0);
		host.appendChild(renderer.domElement);
		orbit = new OrbitControls(perspective, renderer.domElement);
		orbit.enableDamping = false;
		orbit.screenSpacePanning = true;
		orbit.addEventListener('change', () => {
			syncCameras();
			invalidate();
		});
		gizmo = new TransformControls(camera, renderer.domElement);
		gizmo.size = 0.8;
		let start: { position: THREE.Vector3; rotation: THREE.Euler; scale: THREE.Vector3 } | undefined;
		gizmo.addEventListener('dragging-changed', (event) => {
			const object = gizmo.object;
			dragging = !!event.value;
			orbit.enabled = !dragging;
			if (!object) return;
			if (dragging) start = { position: object.position.clone(), rotation: object.rotation.clone(), scale: object.scale.clone() };
			else if (start) {
				finishDrag(object, start);
				start = undefined;
			}
		});
		gizmo.addEventListener('change', invalidate);
		scene.add(gizmo.getHelper());
		perspective.position.set(-24, 20, -28);
		makeGrid(java);
		const observer = new ResizeObserver(resize);
		observer.observe(host);
		resize();
		if (model.data) rebuild(model.data);
		api!.setView('iso');
		const loop = () => {
			frame = requestAnimationFrame(loop);
			if (!needsRender) return;
			needsRender = false;
			for (const o of outlines.children) {
				const follow = o.userData.follow as THREE.Object3D;
				follow.updateWorldMatrix(true, false);
				o.matrix.copy(follow.matrixWorld);
			}
			renderer.render(scene, camera);
		};
		loop();
		return () => observer.disconnect();
	});

	onDestroy(() => {
		cancelAnimationFrame(frame);
		gizmo?.detach();
		gizmo?.dispose();
		orbit?.dispose();
		if (built) disposeScene(built);
		cache.dispose();
		renderer?.dispose();
	});

	// The model changed: build again (not mid-drag; the drag's end changes it).
	$effect(() => {
		const data = model.data;
		void view.shading;
		void view.textures;
		void view.wireframe;
		if (!renderer || !data || dragging) return;
		untrack(() => rebuild(data));
	});
	$effect(() => {
		void model.selection;
		void tool;
		void view.snap;
		if (renderer) untrack(updateSelection);
		invalidate();
	});
	$effect(() => {
		const g = view.grid;
		helpers.visible = g;
		invalidate();
	});
	$effect(() => {
		const isJava = java;
		if (renderer) untrack(() => makeGrid(isJava));
	});
	$effect(() => {
		const o = view.orthographic;
		if (renderer) untrack(() => useCamera(o));
	});
	$effect(() => {
		const a = animation;
		const t = time;
		if (!built || !model.data) return;
		untrack(() => {
			pose(built!, model.data!, a, t);
			invalidate();
		});
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="viewport" bind:this={host} onpointerdown={onPointerDown} onpointerup={onPointerUp}></div>

<style>
	.viewport {
		position: absolute;
		inset: 0;
		overflow: hidden;
	}
	.viewport :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
		outline: none;
	}
</style>
