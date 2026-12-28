<script lang="ts">
	import { locale } from '#lib/i18n/index.ts';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Camera from '@lucide/svelte/icons/camera';
	import Download from '@lucide/svelte/icons/download';
	import ImageIcon from '@lucide/svelte/icons/image';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import List from '@lucide/svelte/icons/list';
	import Maximize from '@lucide/svelte/icons/maximize';
	import { DropdownMenu } from 'bits-ui';
	import { onMount } from 'svelte';
	import * as THREE from 'three';
	import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage } from '#lib/app/native-project.ts';
	import { pickOpenPath } from '#lib/app/native.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename, stem } from '#lib/core/paths/paths.ts';
	import { saveFile } from '#lib/modules/blockbench/files.ts';
	import { buildMesh, type Mesh, type Place } from './mesh';
	import { ModelReader, simpleShape, type BlockShape } from './models';
	import type { NbtNode } from './nbt';
	import { colourOf } from './shapes';
	import { makeSheet } from './sheet';
	import { FORMATS, type Format } from './formats';
	import { countBlocks, isAir, parseState, readStructure, type BlockState, type Structure } from './structure';
	import { openAssets, type Assets } from './textures';

	/** A saved building in 3D: turn it, look inside layer by layer, and see what it is made of. */
	interface Props {
		root: NbtNode;
		name: string;
		/** Puts another block where one is; undefined when this file cannot be changed. */
		replace?: (from: string, to: BlockState) => void;
		onkey?: (event: KeyboardEvent) => boolean;
	}
	let { root, name, replace, onkey }: Props = $props();
	const app = getApp();
	const textures = $derived(app.settings.get('nbt.textures'));
	const list = $derived(app.settings.get('nbt.blockList'));

	const made = $derived.by((): { structure?: Structure; failure?: string } => {
		try {
			return { structure: readStructure(root) };
		} catch (error) {
			return { failure: error instanceof Error ? error.message : String(error) };
		}
	});
	const structure = $derived(made.structure);
	const counts = $derived(structure ? countBlocks(structure) : []);
	const total = $derived(counts.reduce((n, c) => n + c.count, 0));
	const height = $derived(structure?.size[1] ?? 1);
	/** Shown up to and with this layer; undefined for all. */
	let top = $state<number>();
	let single = $state(false);
	const high = $derived(Math.min(height - 1, top ?? height - 1));
	const low = $derived(single ? high : 0);

	let host: HTMLDivElement;
	let renderer = $state.raw<THREE.WebGLRenderer>();
	let orbit: OrbitControls | undefined;
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
	const stand = new THREE.Group();
	scene.add(stand);
	let needsRender = true;
	const invalidate = () => (needsRender = true);
	let failure = $state<string>();
	let busy = $state(true);
	let cut = $state(false);
	let picked = $state.raw<{ block: string; text: string; at: string }>();
	let ready = $state.raw<{ structure: Structure; shapes: (BlockShape | undefined)[]; places: Map<string, Place>; plain: Place; textured: boolean; sheet: HTMLCanvasElement }>();

	const solid = new THREE.MeshBasicMaterial({ vertexColors: true, alphaTest: 0.3 });
	const clear = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });

	// The looks of the blocks: from Minecraft's files when there are any.
	$effect(() => {
		const s = structure;
		const source = textures;
		if (!s) return;
		let stale = false;
		busy = true;
		void (async () => {
			let assets: Assets | undefined;
			if (source) {
				try {
					assets = await openAssets(source);
				} catch (error) {
					if (!stale) app.notifications.warn('The textures could not be used', nativeErrorMessage(error));
				}
			}
			const reader = assets && new ModelReader(assets);
			const shapes = await Promise.all(s.palette.map(async (p) => (isAir(p.name) ? undefined : ((await reader?.shape(p)) ?? simpleShape(p)))));
			const { canvas, places, plain } = await makeSheet(shapes, assets);
			if (stale) return;
			// A face whose picture is missing would be white.
			shapes.forEach((shape, i) => shape && (shape.faces = shape.faces.map((f) => (f.texture && !places.has(f.texture) ? { ...f, colour: colourOf(s.palette[i]!.name) } : f))));
			const map = new THREE.CanvasTexture(canvas);
			map.magFilter = map.minFilter = THREE.NearestFilter;
			map.generateMipmaps = false;
			map.flipY = false;
			map.colorSpace = THREE.NoColorSpace;
			for (const material of [solid, clear]) {
				material.map?.dispose();
				material.map = map;
				material.needsUpdate = true;
			}
			// Water of the game is see-through by itself.
			clear.opacity = places.size ? 0.85 : 0.5;
			const again = ready?.structure === s;
			ready = { structure: s, shapes, places, plain, textured: places.size > 0, sheet: canvas };
			failure = undefined;
			if (!again) picked = undefined;
		})()
			.catch((error) => !stale && (failure = nativeErrorMessage(error)))
			.finally(() => !stale && (busy = false));
		return () => (stale = true);
	});

	const geometryOf = (m: Mesh) => {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
		g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
		g.setAttribute('color', new THREE.BufferAttribute(m.colours, 3, true));
		g.setIndex(new THREE.BufferAttribute(m.index, 1));
		return g;
	};
	function empty() {
		for (const c of stand.children) (c as THREE.Mesh).geometry.dispose();
		stand.clear();
	}
	let framed: string | undefined;
	$effect(() => {
		const r = ready;
		if (!r || !renderer) return;
		const [from, to] = [low, high];
		// Moving the slider asks for many layers; only the last is needed.
		const frame = requestAnimationFrame(() => {
			const mesh = buildMesh(r.structure, r.shapes, r.places, r.plain, from, to);
			empty();
			if (mesh.solid.index.length) stand.add(new THREE.Mesh(geometryOf(mesh.solid), solid));
			if (mesh.clear.index.length) stand.add(new THREE.Mesh(geometryOf(mesh.clear), clear));
			cut = mesh.cut;
			const size = r.structure.size.join();
			if (framed !== size) {
				framed = size;
				fit(new THREE.Vector3(1, 0.7, 1.3));
			}
			invalidate();
		});
		return () => cancelAnimationFrame(frame);
	});

	function fit(direction = camera.position.clone().sub(orbit!.target)) {
		if (!structure || !orbit) return;
		const [w, h, l] = structure.size;
		const radius = Math.hypot(w, h, l) / 2;
		const half = THREE.MathUtils.degToRad(camera.fov / 2);
		const distance = (radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect)))) * 1.02;
		camera.near = Math.max(0.05, distance / 2000);
		camera.far = distance * 20;
		camera.updateProjectionMatrix();
		orbit.target.set(w / 2, h / 2, l / 2);
		camera.position.copy(orbit.target).add(direction.normalize().multiplyScalar(distance));
		orbit.update();
		invalidate();
	}

	/** Walks from the eye through the blocks to the first one there. */
	function pick(event: PointerEvent) {
		if (!ready) return;
		const { structure: s, shapes } = ready;
		const box = host.getBoundingClientRect();
		const ray = new THREE.Raycaster();
		ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), camera);
		const [w, h, l] = s.size;
		const bounds = new THREE.Box3(new THREE.Vector3(0, low, 0), new THREE.Vector3(w, high + 1, l));
		const start = bounds.containsPoint(ray.ray.origin) ? ray.ray.origin.clone() : ray.ray.intersectBox(bounds, new THREE.Vector3());
		picked = undefined;
		if (!start) return;
		const d = ray.ray.direction.toArray() as [number, number, number];
		const p = start.addScaledVector(ray.ray.direction, 1e-5).toArray() as [number, number, number];
		const cell = p.map(Math.floor) as [number, number, number];
		const next = d.map((n, i) => (n ? ((n > 0 ? cell[i]! + 1 : cell[i]!) - p[i]!) / n : Infinity));
		while (cell[0] >= 0 && cell[1] >= low && cell[2] >= 0 && cell[0] < w && cell[1] <= high && cell[2] < l) {
			const n = s.blocks[cell[0] + cell[2] * w + cell[1] * w * l]!;
			if (n >= 0 && shapes[n]) {
				const { name: block, properties } = s.palette[n]!;
				const state = Object.entries(properties).map(([k, v]) => `${k}=${v}`).join(', ');
				picked = { block, text: block + (state ? ` (${state})` : ''), at: `${cell[0]}, ${cell[1]}, ${cell[2]}` };
				return;
			}
			const axis = next[0]! <= next[1]! && next[0]! <= next[2]! ? 0 : next[1]! <= next[2]! ? 1 : 2;
			cell[axis] = cell[axis]! + Math.sign(d[axis]!);
			next[axis] = next[axis]! + Math.abs(1 / d[axis]!);
		}
	}
	let down: [number, number] | undefined;
	let view: HTMLDivElement;

	onMount(() => {
		let made: THREE.WebGLRenderer;
		try {
			made = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		} catch {
			failure = 'This computer or browser cannot show 3D (WebGL is not available).';
			return;
		}
		// Colours go to the screen as they are in the pictures, like in the game.
		made.outputColorSpace = THREE.LinearSRGBColorSpace;
		made.setPixelRatio(window.devicePixelRatio);
		host.appendChild(made.domElement);
		orbit = new OrbitControls(camera, made.domElement);
		orbit.addEventListener('change', invalidate);
		const observer = new ResizeObserver(() => {
			made.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), false);
			camera.aspect = Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight);
			camera.updateProjectionMatrix();
			invalidate();
		});
		observer.observe(host);
		renderer = made;
		let request = 0;
		const loop = () => {
			request = requestAnimationFrame(loop);
			if (!needsRender || !host.clientWidth) return;
			needsRender = false;
			made.render(scene, camera);
		};
		request = requestAnimationFrame(loop);
		return () => {
			cancelAnimationFrame(request);
			observer.disconnect();
			orbit?.dispose();
			empty();
			solid.map?.dispose();
			solid.dispose();
			clear.dispose();
			made.dispose();
			made.forceContextLoss();
		};
	});

	async function chooseTextures() {
		const path = await pickOpenPath({ title: 'Choose a Minecraft Version or Resource Pack', filters: [{ name: 'Minecraft Version or Resource Pack', extensions: ['jar', 'zip'] }] });
		if (path) app.settings.set('nbt.textures', path);
	}
	async function savePicture() {
		if (!renderer) return;
		const ratio = renderer.getPixelRatio();
		try {
			renderer.setPixelRatio(Math.max(2, ratio));
			renderer.setSize(host.clientWidth, host.clientHeight, false);
			renderer.render(scene, camera);
			const blob = await new Promise<Blob | null>((done) => renderer!.domElement.toBlob(done, 'image/png'));
			if (!blob) throw new Error('The picture could not be made');
			const saved = await saveFile('Save Picture', `${stem(name)}.png`, { name: 'PNG Image', extensions: ['png'] }, blob);
			if (saved) app.notifications.info(`Saved "${basename(saved)}"`);
		} catch (error) {
			app.reportError(error, 'Could not save the picture');
		} finally {
			renderer.setPixelRatio(ratio);
			renderer.setSize(host.clientWidth, host.clientHeight, false);
			invalidate();
		}
	}
	let exporting = $state(false);
	/** The layers that are shown, as a file for other 3D programs. */
	async function exportAs(format: Format) {
		if (!ready || exporting) return;
		exporting = true;
		try {
			const { exportStructure } = await import('./export3d');
			const { file, cut: short } = await exportStructure(ready, low, high, format);
			const saved = await saveFile('Export', `${stem(name)}.${format}`, { name: FORMATS[format].name, extensions: [format] }, file);
			if (saved && short) app.notifications.warn(`Saved "${basename(saved)}", but not whole`, 'It is too large for one file. Export some layers at a time.');
			else if (saved) app.notifications.success(`Saved "${basename(saved)}"`);
		} catch (error) {
			app.reportError(error, 'Could not export the structure');
		} finally {
			exporting = false;
		}
	}
	/** Asks which block comes in the place of all of one kind. */
	async function replaceAll(from: string) {
		if (!replace) return;
		const { gameIds } = await import('#lib/modules/datapacks/ids.ts');
		const here = counts.map((c) => c.name);
		const all = (await gameIds()).block.filter((b) => !here.includes(b) && !isAir(b));
		const items = [{ id: 'air', label: 'Nothing (air)' }, ...here.filter((b) => b !== from).map((b) => ({ id: b, label: words(b), description: `${b}, also in this structure` })), ...all.map((b) => ({ id: b, label: words(b), description: b }))];
		const count = counts.find((c) => c.name === from)?.count ?? 0;
		const choice = await app.quickInput.show({
			placeholder: `Replace all ${words(from)} (${count.toLocaleString(locale())}) with`,
			matchOnDescription: true,
			items: (value) => {
				const typed = value.trim().toLowerCase();
				const own = /^([a-z0-9_.-]+:)?[a-z0-9_./-]+(\[[a-z0-9_]+=[a-z0-9_]+(,\s*[a-z0-9_]+=[a-z0-9_]+)*\])?$/.test(typed) && /[:[]/.test(typed);
				return { items: own ? [{ id: typed, label: typed, description: 'as typed' }, ...items] : items, query: value, emptyMessage: 'Not in the list. Type its full name, such as mod:block or oak_log[axis=x].' };
			}
		});
		if (!choice) return;
		picked = undefined;
		replace(from, parseState(choice.id));
	}
	const words = (id: string) => id.replace(/^.*:/, '').replace(/_/g, ' ');
	/** As players count: stacks of 64. */
	const stacks = (n: number) => (n < 64 ? '' : `${Math.floor(n / 64)} × 64${n % 64 ? ` + ${n % 64}` : ''}`);
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="view" role="group" aria-label="Structure" tabindex="-1" bind:this={view} onkeydown={(e) => onkey?.(e)}>
	<div class="stage">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="canvas" bind:this={host} onpointerdown={(e) => ((down = [e.clientX, e.clientY]), view.focus({ preventScroll: true }))} onpointerup={(e) => down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4 && pick(e)}></div>
		{#if made.failure || failure}<div class="message"><EmptyState title="This structure could not be shown">{made.failure ?? failure}</EmptyState></div>
		{:else if structure}
			<div class="tools">
				<IconButton icon={Maximize} size={15} label="Fit in View" onclick={() => fit()} />
				<IconButton icon={ImageIcon} size={15} label={textures ? `Textures: ${basename(textures)}. Choose others…` : 'Choose Textures (a Minecraft .jar or a Resource Pack)'} active={!!ready?.textured} onclick={chooseTextures} />
				{#if textures}<IconButton icon={ImageOff} size={15} label="Plain Colours" onclick={() => app.settings.set('nbt.textures', '')} />{/if}
				<IconButton icon={Camera} size={15} label="Save a Picture" onclick={savePicture} />
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}<IconButton {...props} icon={Download} size={15} label="Export the Shown Layers for Other 3D Programs" disabled={!ready || exporting} />{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Portal>
						<DropdownMenu.Content class="cc-menu-content" sideOffset={4} align="start" collisionPadding={8}>
							{#each Object.entries(FORMATS) as [format, { label }] (format)}<DropdownMenu.Item class="cc-menu-item" onSelect={() => exportAs(format as Format)}><span class="cc-menu-label">{label}…</span></DropdownMenu.Item>{/each}
						</DropdownMenu.Content>
					</DropdownMenu.Portal>
				</DropdownMenu.Root>
				<IconButton icon={List} size={15} label="List of Blocks" active={list} onclick={() => app.settings.set('nbt.blockList', !list)} />
			</div>
			{#if height > 1}
				<div class="layers">
					<label title="Hides what is above this layer">Layer {high + 1} of {height}<input type="range" min="0" max={height - 1} value={high} oninput={(e) => (top = Number(e.currentTarget.value))} /></label>
					<label class="only"><input type="checkbox" bind:checked={single} />Only this one</label>
				</div>
			{/if}
			{#if picked}<p class="picked"><b>{picked.text}</b> at {picked.at}{#if replace}<IconButton icon={ArrowLeftRight} size={13} label="Replace All of These" onclick={() => replaceAll(picked!.block)} />{/if}</p>{/if}
			{#if busy}<p class="busy">Loading…</p>{:else if cut}<p class="busy">Too large to show whole: the top is left out. Show fewer layers.</p>{/if}
		{/if}
	</div>
	{#if list && structure}
		<div class="list">
			<p>{structure.kind}, {structure.size.join(' × ')}<br />{total.toLocaleString(locale())} blocks{structure.entities ? `, ${structure.entities.toLocaleString(locale())} entities` : ''}</p>
			<ul>
				{#each counts as c (c.name)}<li title={stacks(c.count) || undefined}><span class="swatch" style:background="#{colourOf(c.name).toString(16).padStart(6, '0')}"></span><span class="name">{words(c.name)}</span><span class="count">{c.count.toLocaleString(locale())}</span>{#if replace}<IconButton icon={ArrowLeftRight} size={12} label="Replace {words(c.name)}" onclick={() => replaceAll(c.name)} />{/if}</li>{/each}
			</ul>
		</div>
	{/if}
</div>

<style>
	.view {
		display: flex;
		height: 100%;
	}
	.view:focus {
		outline: none;
	}
	.picked {
		display: flex;
		align-items: center;
		gap: 5px;
	}
	.stage {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.canvas {
		position: absolute;
		inset: 0;
	}
	.canvas :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
		touch-action: none;
	}
	.tools,
	.layers {
		display: flex;
		position: absolute;
		left: 8px;
		align-items: center;
		gap: 4px;
		padding: 2px 4px;
		border-radius: 6px;
		background: color-mix(in srgb, var(--cc-bg-panel) 85%, transparent);
	}
	.tools {
		top: 8px;
	}
	.layers {
		bottom: 8px;
		flex-wrap: wrap;
		gap: 4px 12px;
		max-width: calc(100% - 24px);
		padding: 4px 10px;
		font-size: var(--cc-font-size-xs);
	}
	.layers label {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.only {
		white-space: nowrap;
	}
	.message {
		display: grid;
		position: absolute;
		inset: 0;
		place-items: center;
	}
	.picked,
	.busy {
		position: absolute;
		top: 44px;
		left: 8px;
		max-width: calc(100% - 16px);
		margin: 0;
		padding: 4px 8px;
		border-radius: 6px;
		background: color-mix(in srgb, var(--cc-bg-panel) 85%, transparent);
		font-size: var(--cc-font-size-xs);
		user-select: text;
	}
	.busy {
		top: 8px;
		right: 8px;
		left: auto;
	}
	.list {
		display: flex;
		flex: 0 0 230px;
		flex-direction: column;
		overflow: hidden;
		border-left: 1px solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.list p {
		margin: 0;
		padding: 8px 10px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	ul {
		flex: 1;
		margin: 0;
		padding: 0 10px 8px;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 0;
	}
	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.count {
		color: var(--cc-fg-muted);
		font-variant-numeric: tabular-nums;
	}
	.swatch {
		flex: none;
		width: 12px;
		height: 12px;
		border-radius: 2px;
	}
	@container (max-width: 520px) {
		.view {
			flex-direction: column;
		}
		.list {
			flex: 0 0 35%;
			border-top: 1px solid var(--cc-border);
			border-left: none;
		}
	}
</style>
