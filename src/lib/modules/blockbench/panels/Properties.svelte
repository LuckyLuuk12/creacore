<script lang="ts">
	import { FACES, type Cube, type Element, type FaceName, type Group, type Uv, type Vec3 } from '../format/types';
	import { autoUv } from '../format/uv';
	import type { BlockModel } from '../model.svelte';
	import { MARKER_COLORS } from '../scene/build';
	import Select from '#lib/components/ui/Select.svelte';

	/** Settings of the selected element or group, or of the model when nothing is selected. */
	let { model }: { model: BlockModel } = $props();

	const item = $derived(model.selected.length === 1 ? model.selected[0] : undefined);
	const data = $derived(model.data);
	const java = $derived(data?.format === 'java');
	const cube = $derived(item?.kind === 'cube' ? (item as Cube) : undefined);
	const face = $derived(cube?.faces[model.face]);
	const round = (n: number) => Math.round(n * 1000) / 1000;

	function edit(label: string, change: (x: Element | Group) => void) {
		if (item) model.updateItems([item.uuid], label, change);
	}

	function setVec(label: string, key: 'origin' | 'rotation', axis: number, value: number) {
		edit(label, (x) => {
			if (key in x) (x as unknown as Record<string, Vec3>)[key]![axis] = value;
		});
	}

	function setPosition(axis: number, value: number) {
		edit('Move', (x) => {
			if (x.kind === 'cube') {
				const d = value - x.from[axis]!;
				x.from[axis] = value;
				x.to[axis] = x.to[axis]! + d;
			} else if (x.kind === 'marker') x.position[axis] = value;
		});
	}

	function setSize(axis: number, value: number) {
		edit('Resize', (x) => {
			if (x.kind === 'cube') x.to[axis] = x.from[axis]! + Math.max(0, value);
		});
	}

	function setFace(label: string, change: (f: NonNullable<Cube['faces'][FaceName]>) => void) {
		edit(label, (x) => {
			if (x.kind !== 'cube') return;
			const f = (x.faces[model.face] ??= { uv: autoUv(x, model.face), texture: model.data?.textures[0]?.uuid ?? null, rotation: 0 });
			change(f);
		});
	}

	function autoUvAll() {
		edit('Auto UV', (x) => {
			if (x.kind !== 'cube') return;
			for (const f of FACES) if (x.faces[f]) x.faces[f]!.uv = autoUv(x, f);
		});
	}

	const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value) || 0;
	const AXES = ['X', 'Y', 'Z'];
	const FACE_LABELS: Record<FaceName, string> = { north: 'N', east: 'E', south: 'S', west: 'W', up: 'U', down: 'D' };
	const NOTE = 'Box UV lays out every face from one offset, like Minecraft entity textures.';
</script>

{#snippet vec(label: string, values: number[], onset: (axis: number, value: number) => void, step = 0.25)}
	<div class="field">
		<span class="label">{label}</span>
		<span class="vec">
			{#each values as v, i (i)}
				<label class="axis axis-{i}">
					<span>{AXES[i]}</span>
					<input type="number" {step} value={round(v)} onchange={(e) => onset(i, num(e))} />
				</label>
			{/each}
		</span>
	</div>
{/snippet}

<section class="properties" aria-label="Properties">
	<header><span class="title">{item ? (item.kind === 'group' ? 'Group' : item.kind === 'marker' ? 'Locator' : item.kind === 'mesh' ? 'Mesh' : 'Cube') : model.selected.length > 1 ? `${model.selected.length} selected` : 'Model'}</span></header>
	<div class="body">
		{#if item}
			<label class="field">
				<span class="label">Name</span>
				<input class="text" value={item.name} onchange={(e) => model.rename(item.uuid, e.currentTarget.value.trim() || item.name)} />
			</label>
			{#if cube}
				{@render vec('Position', cube.from, setPosition)}
				{@render vec('Size', [0, 1, 2].map((i) => cube.to[i]! - cube.from[i]!), setSize)}
				{@render vec('Pivot', cube.origin, (a, v) => setVec('Move Pivot', 'origin', a, v))}
				{@render vec('Rotation', cube.rotation, (a, v) => setVec('Rotate', 'rotation', a, v), java ? 22.5 : 2.5)}
				{#if !java}
					<label class="field">
						<span class="label">Inflate</span>
						<input class="small" type="number" step="0.05" value={cube.inflate} onchange={(e) => edit('Inflate', (x) => x.kind === 'cube' && (x.inflate = num(e)))} />
					</label>
				{/if}
				{#if java && cube.rotation.filter((r) => r).length > 1}<p class="warn">Java models turn around one axis only.</p>{/if}

				<div class="sub">UV</div>
				<label class="check" title={NOTE}>
					<input type="checkbox" checked={cube.boxUv} onchange={(e) => edit('UV Mode', (x) => x.kind === 'cube' && (x.boxUv = e.currentTarget.checked))} />
					Box UV
				</label>
				{#if cube.boxUv}
					<div class="field">
						<span class="label">Offset</span>
						<span class="vec">
							{#each cube.uvOffset as v, i (i)}
								<label class="axis"><span>{i ? 'V' : 'U'}</span><input type="number" step="1" value={v} onchange={(e) => edit('UV Offset', (x) => x.kind === 'cube' && (x.uvOffset[i] = num(e)))} /></label>
							{/each}
						</span>
					</div>
					<label class="check"><input type="checkbox" checked={cube.mirrorUv} onchange={(e) => edit('Mirror UV', (x) => x.kind === 'cube' && (x.mirrorUv = e.currentTarget.checked))} /> Mirror</label>
				{/if}

				<div class="faces" role="tablist" aria-label="Face">
					{#each FACES as f (f)}
						<button type="button" role="tab" aria-selected={model.face === f} class:active={model.face === f} class:off={!cube.faces[f] || cube.faces[f]!.disabled} title={f} onclick={() => (model.face = f)}>{FACE_LABELS[f]}</button>
					{/each}
				</div>
				<label class="check">
					<input type="checkbox" checked={!!face && !face.disabled} onchange={(e) => setFace(e.currentTarget.checked ? 'Show Face' : 'Hide Face', (f) => (f.disabled = !e.currentTarget.checked))} />
					Show the {model.face} face
				</label>
				{#if face && !face.disabled}
					<label class="field">
						<span class="label">Texture</span>
						<Select small style="width: 100%" label="Texture" value={face.texture ?? ''} options={[{ value: '', label: 'None' }, ...(data?.textures ?? []).map((t) => ({ value: t.uuid, label: t.key ? `#${t.key}` : t.name }))]} onchange={(id) => setFace('Face Texture', (f) => (f.texture = id || null))} />
					</label>
					{#if !cube.boxUv}
						<div class="field">
							<span class="label">UV</span>
							<span class="vec four">
								{#each face.uv as v, i (i)}
									<input type="number" step="0.25" aria-label={['U1', 'V1', 'U2', 'V2'][i]} title={['U1', 'V1', 'U2', 'V2'][i]} value={round(v)} onchange={(e) => setFace('Face UV', (f) => ((f.uv as Uv)[i] = num(e)))} />
								{/each}
							</span>
						</div>
						<label class="field">
							<span class="label">Turn</span>
							<Select small style="width: 100%" label="Rotation" value={face.rotation} options={[0, 90, 180, 270].map((r) => ({ value: r, label: `${r}°` }))} onchange={(r) => setFace('Face Rotation', (f) => (f.rotation = r))} />
						</label>
						<div class="buttons">
							<button type="button" onclick={() => setFace('Auto UV', (f) => (f.uv = autoUv(cube, model.face)))}>Auto UV</button>
							<button type="button" onclick={autoUvAll}>Auto UV All Faces</button>
						</div>
					{/if}
					{#if java}
						<label class="field">
							<span class="label">Cull</span>
							<Select small style="width: 100%" label="Cull face" value={face.cullface ?? ''} options={[{ value: '', label: 'Never' }, ...FACES.map((f) => ({ value: f as string, label: f }))]} onchange={(side) => setFace('Cull Face', (f) => (f.cullface = side || undefined))} />
						</label>
						<label class="field">
							<span class="label">Tint</span>
							<input class="small" type="number" step="1" min="-1" value={face.tintindex ?? -1} onchange={(e) => setFace('Tint', (f) => (f.tintindex = num(e) < 0 ? undefined : num(e)))} />
						</label>
					{/if}
				{/if}
			{:else if item.kind === 'group'}
				{@render vec('Pivot', item.origin, (a, v) => setVec('Move Pivot', 'origin', a, v))}
				{@render vec('Rotation', item.rotation, (a, v) => setVec('Rotate', 'rotation', a, v), java ? 22.5 : 2.5)}
				<p class="note">{item.children.length} item{item.children.length === 1 ? '' : 's'} inside.</p>
			{:else if item.kind === 'mesh'}
				{@render vec('Origin', item.origin, (a, v) => setVec('Move', 'origin', a, v))}
				{@render vec('Rotation', item.rotation, (a, v) => setVec('Rotate', 'rotation', a, v), 2.5)}
				<p class="note">{Object.keys(item.vertices).length} vertices, {Object.keys(item.faces).length} faces.</p>
			{:else if item.kind === 'marker'}
				{@render vec('Position', item.position, setPosition)}
			{/if}
			<div class="field">
				<span class="label">Colour</span>
				<span class="colors">
					{#each MARKER_COLORS as c, i (c)}
						<button type="button" class="swatch" class:active={item.color === i} style:background={c} aria-label="Marker colour {i + 1}" onclick={() => edit('Colour', (x) => (x.color = i))}></button>
					{/each}
				</span>
			</div>
		{:else if data && !model.selected.length}
			<label class="field">
				<span class="label">Name</span>
				<input class="text" value={data.name} onchange={(e) => model.change('Rename Model', (d) => (d.name = e.currentTarget.value.trim() || d.name))} />
			</label>
			<p class="note">
				{data.format === 'java' ? 'Java block or item model' : data.format === 'bedrock' ? 'Bedrock geometry' : data.format === 'optifine' ? (data.modelFormat === 'optifine_part' ? 'OptiFine part model (.jpm)' : 'OptiFine entity model (.jem)') : `Blockbench project (${data.modelFormat.replace(/_/g, ' ')})`}:
				{Object.keys(data.elements).length} elements, {Object.keys(data.groups).length} groups, {data.textures.length} textures{data.animations.length ? `, ${data.animations.length} animations` : ''}.
			</p>
			{#if !java}
				<div class="field">
					<span class="label">Texture size</span>
					<span class="vec">
						<label class="axis"><span>W</span><input type="number" min="1" step="1" value={data.resolution.width} onchange={(e) => model.change('Texture Size', (d) => (d.resolution = { ...d.resolution, width: Math.max(1, num(e)) }))} /></label>
						<label class="axis"><span>H</span><input type="number" min="1" step="1" value={data.resolution.height} onchange={(e) => model.change('Texture Size', (d) => (d.resolution = { ...d.resolution, height: Math.max(1, num(e)) }))} /></label>
					</span>
				</div>
				<label class="check" title={NOTE}><input type="checkbox" checked={data.boxUv} onchange={(e) => model.change('Box UV', (d) => (d.boxUv = e.currentTarget.checked))} /> New cubes use box UV</label>
			{:else}
				<label class="check">
					<input type="checkbox" checked={data.extra.ambientocclusion !== false} onchange={(e) => model.change('Ambient Occlusion', (d) => (d.extra = { ...d.extra, ambientocclusion: e.currentTarget.checked ? undefined : false }))} />
					Ambient occlusion
				</label>
				{#if typeof data.extra.parent === 'string'}<p class="note">Parent: {data.extra.parent}</p>{/if}
			{/if}
			{#each model.notes as n (n)}<p class="warn">{n}</p>{/each}
			<p class="hint">Click a cube in the view or the outliner to change it.</p>
		{:else}
			<p class="hint">Select one item to see its settings.</p>
		{/if}
	</div>
</section>

<style>
	.properties {
		display: flex;
		flex-direction: column;
		min-height: 0;
		flex: 1;
	}
	header {
		padding: 5px 10px;
		border-bottom: 1px solid var(--cc-border);
	}
	.title {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.body {
		flex: 1;
		overflow: auto;
		padding: 6px 10px 16px;
		font-size: var(--cc-font-size-sm);
	}
	.field {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 4px 0;
	}
	.label {
		width: 62px;
		flex: none;
		color: var(--cc-fg-muted);
	}
	.vec {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 3px;
		flex: 1;
		min-width: 0;
	}
	.vec.four {
		grid-template-columns: repeat(4, 1fr);
	}
	.axis {
		position: relative;
		display: flex;
		min-width: 0;
	}
	.axis span {
		position: absolute;
		left: 4px;
		top: 50%;
		transform: translateY(-50%);
		font-size: 10px;
		font-weight: 700;
		color: var(--cc-fg-muted);
		pointer-events: none;
	}
	.axis-0 span {
		color: #e5484d;
	}
	.axis-1 span {
		color: #40d96a;
	}
	.axis-2 span {
		color: #3e90ff;
	}

	input[type='number'],
	.text {
		width: 100%;
		min-width: 0;
		height: 22px;
		padding: 0 4px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
	.small {
		width: 70px;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 6px 0;
	}
	.sub {
		margin: 12px 0 2px;
		padding-top: 8px;
		border-top: 1px solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
	}
	.faces {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: 2px;
		margin: 8px 0 4px;
	}
	.faces button,
	.buttons button {
		height: 22px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.faces button.active {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
		color: var(--cc-accent-fg, #fff);
	}
	.faces button.off:not(.active) {
		color: var(--cc-fg-muted);
		text-decoration: line-through;
	}
	.buttons {
		display: flex;
		gap: 4px;
		margin: 6px 0;
	}
	.buttons button {
		padding: 0 8px;
	}
	.buttons button:hover,
	.faces button:hover:not(.active) {
		background: var(--cc-bg-hover);
	}
	.colors {
		display: flex;
		gap: 3px;
	}
	.swatch {
		width: 16px;
		height: 16px;
		padding: 0;
		border: 1px solid #0006;
		border-radius: 3px;
		cursor: pointer;
	}
	.swatch.active {
		outline: 2px solid var(--cc-fg);
		outline-offset: 1px;
	}
	.note,
	.hint {
		color: var(--cc-fg-muted);
	}
	.warn {
		color: var(--cc-warning, #e5a50a);
	}
	.axis input[type='number'] {
		padding-left: 15px;
	}
</style>
