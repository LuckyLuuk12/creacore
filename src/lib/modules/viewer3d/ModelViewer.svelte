<script lang="ts">
	import Box from '@lucide/svelte/icons/box';
	import Camera from '@lucide/svelte/icons/camera';
	import Download from '@lucide/svelte/icons/download';
	import Grid from '@lucide/svelte/icons/grid-3x3';
	import Info from '@lucide/svelte/icons/info';
	import Maximize from '@lucide/svelte/icons/maximize';
	import MoveVertical from '@lucide/svelte/icons/move-vertical';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
	import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, statPath } from '#lib/app/native-project.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename, dirname, samePath, stem } from '#lib/core/paths/paths.ts';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { disposeModel, loadModel, measure, setWireframe, type LoadedModel, type ModelStats } from './load';

	/** Shows a 3D model: turn, zoom, play its animations, and save a picture or another format. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = $derived(editor.document.resource!);

	let host: HTMLDivElement;
	let renderer: THREE.WebGLRenderer | undefined;
	let orbit: OrbitControls;
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
	/** Holds the model; turned when its format counts Z as up. */
	const stand = new THREE.Group();
	const floor = new THREE.Group();
	scene.add(stand, floor);

	let loaded = $state.raw<LoadedModel>();
	let failure = $state<string>();
	let stats = $state.raw<ModelStats>();
	let size = $state.raw<THREE.Vector3>();
	let grid = $state(true);
	let wire = $state(false);
	let zUp = $state(false);
	let info = $state(true);
	let revision = $state(0);
	let missing = $state.raw<string[]>([]);

	let clip = $state(0);
	let playing = $state(false);
	let time = $state(0);
	const duration = $derived(loaded?.animations[clip]?.duration ?? 0);
	let mixer: THREE.AnimationMixer | undefined;
	let needsRender = true;
	const invalidate = () => (needsRender = true);

	const round = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });

	function box(): THREE.Box3 {
		stand.updateMatrixWorld(true);
		return new THREE.Box3().setFromObject(stand);
	}

	function frame(direction = camera.position.clone().sub(orbit.target)) {
		const bounds = box();
		if (bounds.isEmpty()) return;
		const center = bounds.getCenter(new THREE.Vector3());
		const radius = Math.max(bounds.getBoundingSphere(new THREE.Sphere()).radius, 1e-6);
		const half = THREE.MathUtils.degToRad(camera.fov / 2);
		const distance = (radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect)))) * 1.1;
		camera.near = distance / 500;
		camera.far = distance * 100;
		camera.updateProjectionMatrix();
		orbit.target.copy(center);
		camera.position.copy(center).add(direction.normalize().multiplyScalar(distance));
		orbit.update();
		invalidate();
	}

	/** A grid under the model, in steps of 1, 2 or 5 times a power of ten. */
	function layFloor() {
		for (const g of floor.children) {
			(g as THREE.GridHelper).geometry.dispose();
			((g as THREE.GridHelper).material as THREE.Material).dispose();
		}
		floor.clear();
		const bounds = box();
		if (bounds.isEmpty()) return;
		const s = bounds.getSize(new THREE.Vector3());
		size = s;
		const wide = Math.max(s.x, s.z, s.y / 2, 1e-6) * 2;
		const power = 10 ** Math.floor(Math.log10(wide / 10));
		const step = [1, 2, 5, 10].map((f) => f * power).find((f) => wide / f <= 20)!;
		const cells = Math.ceil(wide / step / 2) * 2;
		const helper = new THREE.GridHelper(cells * step, cells, 0x7a8699, 0x7a8699);
		const material = helper.material as THREE.Material;
		material.transparent = true;
		material.opacity = 0.3;
		const center = bounds.getCenter(new THREE.Vector3());
		helper.position.set(Math.round(center.x / step) * step, bounds.min.y, Math.round(center.z / step) * step);
		floor.add(helper);
	}

	$effect(() => {
		stand.rotation.x = zUp ? -Math.PI / 2 : 0;
		if (loaded && orbit) {
			layFloor();
			frame();
		}
	});
	$effect(() => {
		floor.visible = grid;
		if (loaded) setWireframe(loaded.root, wire);
		invalidate();
	});

	// Load, and again when the file changes on disk.
	$effect(() => {
		const file = path;
		void revision;
		let stale = false;
		let model: LoadedModel | undefined;
		loadModel(file, () => {
			if (model && !stale) missing = [...model.missing];
			invalidate();
		})
			.then((result) => {
				if (stale) return disposeModel(result.root);
				model = result;
				missing = [...model.missing];
				const first = !loaded;
				if (loaded) disposeModel(loaded.root);
				stand.clear();
				stand.add(model.root);
				failure = undefined;
				stats = measure(model.root);
				if (first) zUp = model.zUp;
				mixer = model.animations.length ? new THREE.AnimationMixer(model.root) : undefined;
				clip = 0;
				loaded = model;
			})
			.catch((error) => {
				if (!stale) failure = nativeErrorMessage(error);
			});
		return () => {
			stale = true;
		};
	});
	$effect(() => {
		const file = path;
		let modified: number | undefined;
		const look = async () => (await statPath(file).catch(() => null))?.modified ?? undefined;
		void look().then((m) => (modified = m));
		const subscription = app.project.onDidChangeFiles(async (folders) => {
			if (!folders.some((f) => samePath(f, dirname(file)))) return;
			const now = await look();
			if (now !== undefined && now !== modified) revision++;
			modified = now;
		});
		return () => subscription.dispose();
	});

	$effect(() => {
		const animation = loaded?.animations[clip];
		if (!mixer || !animation) return;
		mixer.stopAllAction();
		mixer.clipAction(animation).play();
		time = 0;
		mixer.setTime(0);
		invalidate();
	});
	function seek(t: number) {
		time = t;
		mixer?.setTime(t);
		invalidate();
	}

	function draw(target: THREE.WebGLRenderer, cam: THREE.Camera) {
		target.render(scene, cam);
	}

	onMount(() => {
		try {
			renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
		} catch {
			failure = 'This computer or browser cannot show 3D (WebGL is not available).';
			return;
		}
		renderer.setPixelRatio(window.devicePixelRatio);
		renderer.toneMapping = THREE.NeutralToneMapping;
		host.appendChild(renderer.domElement);
		const generator = new THREE.PMREMGenerator(renderer);
		const room = new RoomEnvironment();
		scene.environment = generator.fromScene(room, 0.04).texture;
		room.dispose();
		generator.dispose();
		const sun = new THREE.DirectionalLight(0xffffff, 1.2);
		sun.position.set(0.5, 1, 0.8);
		scene.add(sun);
		camera.position.set(1, 0.7, 1.4);
		orbit = new OrbitControls(camera, renderer.domElement);
		orbit.addEventListener('change', invalidate);
		const observer = new ResizeObserver(() => {
			const w = Math.max(1, host.clientWidth);
			const h = Math.max(1, host.clientHeight);
			renderer!.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			invalidate();
		});
		observer.observe(host);
		if (loaded) {
			layFloor();
			frame();
		}
		let request = 0;
		let last = performance.now();
		const loop = (now: number) => {
			request = requestAnimationFrame(loop);
			const delta = Math.min((now - last) / 1000, 0.1);
			last = now;
			if (playing && mixer && duration) {
				seek((time + delta) % duration);
			}
			if (!needsRender || !host.clientWidth) return;
			needsRender = false;
			draw(renderer!, camera);
		};
		request = requestAnimationFrame(loop);
		return () => {
			cancelAnimationFrame(request);
			observer.disconnect();
			orbit.dispose();
			if (loaded) disposeModel(loaded.root);
			scene.environment?.dispose();
			renderer!.dispose();
			renderer!.forceContextLoss();
		};
	});

	/** The view as a PNG with a transparent background, twice the size shown. */
	async function savePicture() {
		if (!renderer) return;
		const ratio = renderer.getPixelRatio();
		const shown = floor.visible;
		try {
			floor.visible = false;
			renderer.setPixelRatio(Math.max(2, ratio));
			draw(renderer, camera);
			const blob = await new Promise<Blob | null>((done) => renderer!.domElement.toBlob(done, 'image/png'));
			if (!blob) throw new Error('The picture could not be made');
			const saved = await saveFile('Save Picture', `${stem(basename(path))}.png`, { name: 'PNG Image', extensions: ['png'] }, blob);
			if (saved) app.notifications.info(`Saved "${basename(saved)}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the picture');
		} finally {
			floor.visible = shown;
			renderer.setPixelRatio(ratio);
			invalidate();
		}
	}

	async function exportAs(format: string) {
		if (!loaded) return;
		try {
			// Exported as shown: standing upright, without the wireframe.
			setWireframe(loaded.root, false);
			stand.updateMatrixWorld(true);
			let blob: Blob;
			if (format === 'glb') {
				const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
				blob = new Blob([(await new GLTFExporter().parseAsync(stand, { binary: true, animations: loaded.animations })) as ArrayBuffer], { type: 'model/gltf-binary' });
			} else if (format === 'stl') {
				const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
				// STL counts Z as up.
				const turned = new THREE.Group();
				turned.rotation.x = Math.PI / 2;
				turned.add(stand.clone());
				turned.updateMatrixWorld(true);
				blob = new Blob([new STLExporter().parse(turned, { binary: true }) as unknown as DataView<ArrayBuffer>], { type: 'model/stl' });
			} else {
				const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
				blob = new Blob([new OBJExporter().parse(stand)], { type: 'text/plain' });
			}
			const saved = await saveFile('Export Model', `${stem(basename(path))}.${format}`, { name: `${format.toUpperCase()} Model`, extensions: [format] }, blob);
			if (saved) app.notifications.success(`Exported "${basename(saved)}"`);
		} catch (error) {
			app.reportError(error, 'Could not export the model');
		} finally {
			setWireframe(loaded.root, wire);
		}
	}
</script>

<div class="viewer">
	<div class="toolbar">
		<IconButton icon={Maximize} size={15} label="Fit the Model in View" disabled={!loaded} onclick={() => frame()} />
		<IconButton icon={Grid} size={15} label="Grid" active={grid} onclick={() => (grid = !grid)} />
		<IconButton icon={Box} size={15} label="Wireframe" active={wire} onclick={() => (wire = !wire)} />
		<IconButton icon={MoveVertical} size={15} label="Stand Up (Z Is Up in the File)" active={zUp} onclick={() => (zUp = !zUp)} />
		<IconButton icon={Info} size={15} label="Details" active={info} onclick={() => (info = !info)} />
		<span class="grow"></span>
		<IconButton icon={Camera} size={15} label="Save a Picture" disabled={!loaded} onclick={savePicture} />
		<label class="export" title="Export the model in another format">
			<Download size={14} />
			<select
				aria-label="Export the model"
				disabled={!loaded}
				value=""
				onchange={(e) => {
					const format = e.currentTarget.value;
					e.currentTarget.value = '';
					if (format) void exportAs(format);
				}}
			>
				<option value="" disabled>Export</option>
				<option value="glb">glTF (.glb)</option>
				<option value="obj">OBJ, shape only</option>
				<option value="stl">STL, shape only</option>
			</select>
		</label>
	</div>
	<div class="stage">
		<div class="canvas" bind:this={host}></div>
		{#if failure}
			<div class="message"><EmptyState title="This model could not be shown">{failure}</EmptyState></div>
		{:else if !loaded}
			<div class="message">Loading…</div>
		{:else if info && stats}
			<dl>
				<dt>Triangles</dt><dd>{stats.triangles.toLocaleString()}</dd>
				<dt>Vertices</dt><dd>{stats.vertices.toLocaleString()}</dd>
				<dt>Meshes</dt><dd>{stats.meshes.toLocaleString()}</dd>
				<dt>Materials</dt><dd>{stats.materials.toLocaleString()}</dd>
				<dt>Textures</dt><dd>{stats.textures.toLocaleString()}</dd>
				{#if size}<dt>Size</dt><dd>{round.format(size.x)} × {round.format(size.y)} × {round.format(size.z)}</dd>{/if}
			</dl>
		{/if}
		{#if missing.length}
			<p class="missing">Not found: {missing.slice(0, 5).join(', ')}{missing.length > 5 ? ` and ${missing.length - 5} more` : ''}</p>
		{/if}
	</div>
	{#if loaded?.animations.length}
		<div class="animation">
			<IconButton icon={playing ? Pause : Play} size={15} label={playing ? 'Pause' : 'Play'} onclick={() => (playing = !playing)} />
			<select aria-label="Animation" bind:value={clip}>
				{#each loaded.animations as a, i (i)}<option value={i}>{a.name || `Animation ${i + 1}`}</option>{/each}
			</select>
			<input type="range" aria-label="Time" min="0" max={duration} step="0.01" value={time} oninput={(e) => ((playing = false), seek(e.currentTarget.valueAsNumber))} />
			<span>{time.toFixed(1)} / {duration.toFixed(1)} s</span>
		</div>
	{/if}
</div>

<style>
	.viewer {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	.toolbar,
	.animation {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}
	.animation {
		gap: var(--cc-space-2);
		border-top: var(--cc-border-width) solid var(--cc-border);
		border-bottom: none;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.animation input {
		flex: 1;
		min-width: 60px;
		accent-color: var(--cc-accent);
	}
	select {
		height: 24px;
		max-width: 180px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-xs);
	}
	.export {
		display: flex;
		align-items: center;
		gap: var(--cc-space-1);
		color: var(--cc-fg-muted);
	}
	.grow {
		flex: 1;
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	.canvas,
	.canvas :global(canvas) {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		touch-action: none;
	}
	.message {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		color: var(--cc-fg-muted);
		pointer-events: none;
	}
	dl {
		position: absolute;
		top: var(--cc-space-3);
		left: var(--cc-space-3);
		display: grid;
		grid-template-columns: auto auto;
		gap: 2px var(--cc-space-3);
		margin: 0;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
		pointer-events: none;
	}
	dd {
		margin: 0;
		color: var(--cc-fg);
	}
	.missing {
		position: absolute;
		right: var(--cc-space-3);
		bottom: var(--cc-space-3);
		left: var(--cc-space-3);
		margin: 0;
		color: var(--cc-warning);
		font-size: var(--cc-font-size-xs);
		pointer-events: none;
	}
</style>
