<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Camera from '@lucide/svelte/icons/camera';
	import Copy from '@lucide/svelte/icons/copy';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Lock from '@lucide/svelte/icons/lock';
	import LockOpen from '@lucide/svelte/icons/lock-open';
	import Mic from '@lucide/svelte/icons/mic';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Plus from '@lucide/svelte/icons/plus';
	import Power from '@lucide/svelte/icons/power';
	import Settings from '@lucide/svelte/icons/settings';
	import Square from '@lucide/svelte/icons/square';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Type from '@lucide/svelte/icons/type';
	import Video from '@lucide/svelte/icons/video';
	import { getApp } from '#lib/app/app-context.ts';
	import { pickOpenPath } from '#lib/app/native.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { basename } from '#lib/core/paths/paths.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import MixerView from './MixerView.svelte';
	import { recorderState } from './recorder.svelte';
	import { canRecord, canRecordScreen } from './recording';
	import { isPicture, type Source, type SourceKind } from './scenes';
	import Stage from './Stage.svelte';
	import Select from '#lib/components/ui/Select.svelte';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const recorder = $derived(recorderState.recorder);
	const able = canRecord();
	const screen = canRecordScreen();
	const ICONS = { screen: Monitor, camera: Video, microphone: Mic, image: ImageIcon, text: Type, color: Square };

	$effect(() => {
		if (!recorder || !able) return;
		const done = recorder.use();
		const find = () => void recorder.findDevices();
		navigator.mediaDevices.addEventListener('devicechange', find);
		return () => {
			done();
			navigator.mediaDevices.removeEventListener('devicechange', find);
		};
	});

	const setup = $derived(recorder?.setup);
	const shown = $derived(recorder ? recorder.scene.items.toReversed() : []);
	const elsewhere = $derived(setup?.sources.filter((s) => isPicture(s) && !recorder!.scene.items.some((i) => i.source === s.id)) ?? []);
	const chosen = $derived(recorder?.selected ? recorder.source(recorder.selected) : undefined);
	const place = $derived(chosen && recorder!.item(chosen.id));
	const missing = $derived(recorder?.missing ?? []);

	const time = $derived.by(() => {
		const s = Math.floor(recorder?.seconds ?? 0);
		const two = (n: number) => String(n).padStart(2, '0');
		return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
	});
	const size = (bytes: number) => (bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`);

	async function add(kind: SourceKind) {
		if (kind === 'text') {
			const text = await app.dialogs.prompt({ title: 'Add a Text', placeholder: 'What it says', okLabel: 'Add', validate: (v) => (v.trim() ? undefined : 'Type a text') });
			if (text) await recorder!.add('text', { text, name: text.slice(0, 40), color: '#ffffff' });
		} else if (kind === 'image') {
			const path = await pickOpenPath({ title: 'Add an Image', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'] }] });
			if (path) await recorder!.add('image', { path, name: basename(path) });
		} else await recorder!.add(kind, kind === 'color' ? { color: '#1e2a4a' } : {});
	}
	async function rename(what: { name: string }, title: string) {
		const name = await app.dialogs.prompt({ title, value: what.name });
		if (!name?.trim()) return;
		what.name = name.trim();
		recorder!.save();
	}
	const show = (video: HTMLVideoElement, stream: MediaStream) => {
		video.srcObject = stream;
		return { update: (next: MediaStream) => void (video.srcObject = next) };
	};
	const devicesFor = (s: Source) => recorder!.devices.filter((d) => d.kind === (s.kind === 'camera' ? 'videoinput' : 'audioinput'));
	const microphones = $derived(setup?.sources.filter((s) => s.kind === 'microphone') ?? []);
</script>

{#snippet kinds()}
	{#if screen}<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('screen')}><Monitor size={14} /><span class="cc-menu-label">Screen or Window…</span></DropdownMenu.Item>{/if}
	<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('camera')}><Video size={14} /><span class="cc-menu-label">Camera</span></DropdownMenu.Item>
	<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('microphone')}><Mic size={14} /><span class="cc-menu-label">Microphone</span></DropdownMenu.Item>
	<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('image')}><ImageIcon size={14} /><span class="cc-menu-label">Image…</span></DropdownMenu.Item>
	<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('text')}><Type size={14} /><span class="cc-menu-label">Text…</span></DropdownMenu.Item>
	<DropdownMenu.Item class="cc-menu-item" onSelect={() => void add('color')}><Square size={14} /><span class="cc-menu-label">Color</span></DropdownMenu.Item>
	{#if elsewhere.length}
		<DropdownMenu.Separator class="cc-menu-separator" />
		{#each elsewhere as s (s.id)}
			{@const Icon = ICONS[s.kind]}
			<DropdownMenu.Item class="cc-menu-item" onSelect={() => recorder!.addExisting(s.id)}><Icon size={14} /><span class="cc-menu-label">{s.name}</span></DropdownMenu.Item>
		{/each}
	{/if}
{/snippet}

{#if !recorder || !able || !setup}
	<EmptyState title="Recording is not available">This system's web view cannot record. In the web version, a recent Chrome or Edge can.</EmptyState>
{:else}
	<HideableGroup group="recorder" label="Recorder">
		<div class="studio">
			<div class="top">
				{#if setup.sources.length}
					<Stage {recorder} visible={editor.visible} snap={app.settings.get('recorder.snap')} />
					{#if recorder.soundOnly}<p class="over">Only sound is recorded. Add a screen or camera for a video.</p>{/if}
				{:else}
					<div class="start">
						<h2>What do you want to record?</h2>
						<div class="cards">
							{#if screen}<button type="button" disabled={!!recorder.connecting} onclick={() => void add('screen')}><Monitor size={28} />Screen or Window</button>{/if}
							<button type="button" disabled={!!recorder.connecting} onclick={() => void add('camera')}><Video size={28} />Camera</button>
							<button type="button" disabled={!!recorder.connecting} onclick={() => void add('microphone')}><Mic size={28} />Microphone</button>
						</div>
						<p>Add as many as you like and put them together. You see it here before you record. Nothing is uploaded.</p>
					</div>
				{/if}
				{#if recorder.state === 'countdown'}<div class="count" role="status">{recorder.countdown}</div>{/if}
			</div>

			{#if chosen && place}
				<Hideable id="recorder.sourceBar" label="Bar of the Chosen Source">
					<div class="bar">
						<strong title={chosen.name}>{chosen.name}</strong>
						{#if chosen.kind === 'camera' && devicesFor(chosen).length > 1}
							<Select small style="max-width: 180px" label="Which camera" value={chosen.device ?? devicesFor(chosen)[0]!.deviceId} options={devicesFor(chosen).map((d) => ({ value: d.deviceId, label: d.label }))} onchange={(device) => recorder.change(chosen.id, { device })} />
						{/if}
						{#if chosen.kind === 'screen'}<Button size="sm" disabled={!!recorder.connecting} onclick={() => void recorder.connect(chosen)}>Choose Another…</Button>{/if}
						{#if chosen.kind === 'text'}<input type="text" aria-label="Text" value={chosen.text} oninput={(e) => recorder.change(chosen.id, { text: e.currentTarget.value })} />{/if}
						{#if chosen.kind === 'text' || chosen.kind === 'color'}<input type="color" aria-label="Color" value={chosen.color ?? '#ffffff'} oninput={(e) => recorder.change(chosen.id, { color: e.currentTarget.value })} />{/if}
						<Button size="sm" onclick={() => recorder.arrange(chosen.id, 'fit')}>Fit</Button>
						<Button size="sm" onclick={() => recorder.arrange(chosen.id, 'fill')}>Fill</Button>
						<Button size="sm" onclick={() => recorder.arrange(chosen.id, 'center')}>Center</Button>
						{#if chosen.kind !== 'color' && chosen.kind !== 'text'}
							<label><input type="checkbox" checked={!!place.mirror} onchange={(e) => recorder.changeItem(chosen.id, { mirror: e.currentTarget.checked })} /> Mirror</label>
							<label><input type="checkbox" checked={!!place.round} onchange={(e) => recorder.changeItem(chosen.id, { round: e.currentTarget.checked })} /> Round</label>
						{/if}
						{#if chosen.kind === 'camera'}
							<label title="The camera is also saved as a video of its own, to place it later"><input type="checkbox" checked={chosen.apart} disabled={recorder.busy} onchange={(e) => recorder.change(chosen.id, { apart: e.currentTarget.checked })} /> Also as its own file</label>
						{/if}
					</div>
				</Hideable>
			{/if}

			<div class="docks">
				<Hideable id="recorder.scenes" label="Scenes">
					<section class="dock scenes">
						<header>Scenes <span></span><IconButton icon={Copy} label="Copy This Scene" size={14} onclick={() => recorder.addScene(true)} /><IconButton icon={Plus} label="Add a Scene" size={15} onclick={() => recorder.addScene()} /></header>
						<ul>
							{#each setup.scenes as s (s.id)}
								<li class:active={s.id === setup.current}>
									<button type="button" class="name" aria-pressed={s.id === setup.current} title="Double-click to rename" onclick={() => recorder.showScene(s.id)} ondblclick={() => void rename(s, 'Name of the Scene')}>{s.name}</button>
									{#if s.id === setup.current && setup.scenes.length > 1}
										<IconButton icon={ArrowUp} label="Move Up" size={13} onclick={() => recorder.moveScene(s.id, -1)} />
										<IconButton icon={ArrowDown} label="Move Down" size={13} onclick={() => recorder.moveScene(s.id, 1)} />
										<IconButton icon={Trash} label="Remove Scene" size={13} onclick={() => recorder.removeScene(s.id)} />
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				</Hideable>

				<Hideable id="recorder.sources" label="Sources">
					<section class="dock sources">
						<header>
							Sources <span></span>
							<DropdownMenu.Root>
								<DropdownMenu.Trigger class="cc-recorder-add" title="Add a source" aria-label="Add a source" disabled={!!recorder.connecting}><Plus size={15} /></DropdownMenu.Trigger>
								<DropdownMenu.Portal><DropdownMenu.Content class="cc-menu-content" align="end" sideOffset={2}>{@render kinds()}</DropdownMenu.Content></DropdownMenu.Portal>
							</DropdownMenu.Root>
						</header>
						<ul>
							{#each shown as item (item.source)}
								{@const s = recorder.source(item.source)}
								{#if s}
									{@const Icon = ICONS[s.kind]}
									{@const stream = recorder.streams.get(s.id)}
									<li class:active={recorder.selected === s.id} class:dim={!item.visible}>
										<span class="thumb">
											{#if stream?.getVideoTracks().length && editor.visible}
												<!-- svelte-ignore a11y_media_has_caption -->
												<video autoplay muted playsinline use:show={stream}></video>
											{:else}<Icon size={15} />{/if}
										</span>
										<button type="button" class="name" aria-pressed={recorder.selected === s.id} title="{s.name}. Double-click to rename." onclick={() => (recorder.selected = s.id)} ondblclick={() => void rename(s, 'Name of the Source')}>{s.name}</button>
										{#if !recorder.isOn(s)}<IconButton icon={Power} label="Turn On" size={14} disabled={!!recorder.connecting} onclick={() => void recorder.connect(s)} />{/if}
										{#if recorder.selected === s.id}
											<IconButton icon={ArrowUp} label="Move to the Front" size={13} onclick={() => recorder.raise(s.id, 1)} />
											<IconButton icon={ArrowDown} label="Move to the Back" size={13} onclick={() => recorder.raise(s.id, -1)} />
											<IconButton icon={Trash} label="Remove From This Scene" size={13} onclick={() => recorder.remove(s.id)} />
										{/if}
										<IconButton icon={item.locked ? Lock : LockOpen} label={item.locked ? 'Unlock' : 'Lock Its Place'} size={13} onclick={() => recorder.changeItem(s.id, { locked: !item.locked })} />
										<IconButton icon={item.visible ? Eye : EyeOff} label={item.visible ? 'Hide' : 'Show'} size={14} onclick={() => recorder.changeItem(s.id, { visible: !item.visible })} />
									</li>
								{/if}
							{:else}
								<li class="none">Nothing in this scene yet.</li>
							{/each}
						</ul>
					</section>
				</Hideable>

				<Hideable id="recorder.mixer" label="Audio Mixer">
					<section class="dock sound">
						<header>
							Audio Mixer <span></span>
							{#each microphones as m (m.id)}
								{@const list = devicesFor(m)}
								{#if list.length > 1}
									<Select small style="max-width: 120px" label="Device of {m.name}" title="Device of {m.name}" value={m.device ?? list[0]!.deviceId} options={list.map((d) => ({ value: d.deviceId, label: d.label }))} onchange={(device) => recorder.change(m.id, { device })} />
								{/if}
							{/each}
							<IconButton icon={Mic} label="Add a Microphone" size={14} disabled={!!recorder.connecting} onclick={() => void add('microphone')} />
						</header>
						<MixerView {recorder} visible={editor.visible} />
					</section>
				</Hideable>

				<Hideable id="recorder.controls" label="Controls">
					<section class="dock controls">
						<header>Controls</header>
						{#if recorder.state === 'countdown' || recorder.running}
							<Button variant="danger" onclick={() => void recorder.stop()}>{recorder.running ? 'Stop Recording' : 'Cancel'}</Button>
							<Button disabled={!recorder.running} onclick={() => recorder.togglePause()}>{recorder.state === 'paused' ? 'Go On' : 'Pause'}</Button>
						{:else}
							<Button variant="primary" disabled={recorder.busy || !setup.sources.length} onclick={() => void recorder.start()}>{recorder.state === 'saving' ? 'Saving…' : 'Start Recording'}</Button>
							{#if missing.length}<Button disabled={!!recorder.connecting} onclick={() => void recorder.connectMissing()}><Power size={14} /> Turn On {missing.length === 1 ? missing[0]!.name.slice(0, 18) : `${missing.length} Sources`}</Button>{/if}
						{/if}
						<Button disabled={recorder.soundOnly} onclick={() => void recorder.snapshot()}><Camera size={14} /> Save Picture</Button>
						{#if screen}<Button disabled={recorder.busy} onclick={() => void recorder.screenshot()}>Screenshot…</Button>{/if}
						<Button onclick={() => void app.run('preferences.openSettings', 'Recorder')}><Settings size={14} /> Settings</Button>
					</section>
				</Hideable>
			</div>

			<Hideable id="recorder.status" label="Status Line">
				<footer>
					<span class="time" class:live={recorder.state === 'recording'} role="timer"><i></i>{time}</span>
					{#if recorder.state === 'paused'}<span>Paused</span>{/if}
					{#if recorder.running}
						{#if recorder.stats.bytes}<span>{size(recorder.stats.bytes)}</span>{/if}
						{#if !recorder.soundOnly}<span>{recorder.stats.fps} frames per second</span>{/if}
						{#if recorder.stats.dropped > recorder.seconds}<span class="warn">{recorder.stats.dropped} frames left out: this device cannot keep up</span>{/if}
					{:else}
						<span>{app.settings.get('recorder.size').replace('x', ' × ')}, {app.settings.get('recorder.fps')} per second</span>
						<span>{app.project.root ? 'Saved in the open folder' : 'You choose where to save it'}</span>
					{/if}
				</footer>
			</Hideable>
		</div>
	</HideableGroup>
{/if}

<style>
	.studio {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		font-size: var(--cc-font-size-sm);
		container-type: inline-size;
	}
	.top {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 160px;
		padding: var(--cc-space-3);
		background: color-mix(in srgb, #000 25%, var(--cc-bg));
	}
	.over {
		position: absolute;
		top: 50%;
		right: 0;
		left: 0;
		margin: 0;
		color: #ddd;
		text-align: center;
		pointer-events: none;
	}
	.count {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 45%);
		color: #fff;
		font-size: 120px;
		font-weight: 700;
	}
	.start {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-4);
		overflow: auto;
		text-align: center;
	}
	.start h2 {
		margin: 0;
		font-size: 18px;
	}
	.start p {
		max-width: 420px;
		margin: 0;
		color: var(--cc-fg-muted);
	}
	.cards {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--cc-space-3);
	}
	.cards button {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--cc-space-3);
		width: 160px;
		height: 110px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	.cards button:hover {
		border-color: var(--cc-accent);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		padding: var(--cc-space-2) var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.bar strong {
		max-width: 200px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	label {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	input[type='text'] {
		min-width: 0;
		max-width: 180px;
		padding: 2px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	input[type='checkbox'] {
		accent-color: var(--cc-accent);
	}
	input[type='color'] {
		width: 32px;
		height: 22px;
		padding: 0;
		border: none;
		background: none;
	}
	.docks {
		display: flex;
		flex: none;
		height: 230px;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.dock {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-width: 0;
		border-right: var(--cc-border-width) solid var(--cc-border);
	}
	.dock:last-child {
		border-right: none;
	}
	.scenes {
		flex-grow: 0.8;
	}
	.sources {
		flex-grow: 1.3;
	}
	.sound {
		flex-grow: 1.6;
	}
	.sound :global(.mixer) {
		padding: var(--cc-space-2) var(--cc-space-3);
		box-sizing: border-box;
	}
	.controls {
		flex: none;
		gap: var(--cc-space-2);
		width: 176px;
		overflow: auto;
	}
	.controls :global(.cc-button) {
		flex: none;
		margin: 0 var(--cc-space-3);
	}
	header {
		display: flex;
		flex: none;
		align-items: center;
		gap: 2px;
		min-height: 30px;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-3);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg-muted);
	}
	header > span {
		flex: 1;
	}
	:global(.cc-recorder-add) {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: inherit;
		cursor: pointer;
	}
	:global(.cc-recorder-add:hover) {
		background: var(--cc-bg-hover);
	}
	ul {
		flex: 1;
		min-height: 0;
		margin: 0;
		padding: 2px 0;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		min-height: 28px;
		padding: 0 var(--cc-space-2) 0 var(--cc-space-3);
	}
	li:hover {
		background: var(--cc-bg-hover);
	}
	li.active {
		background: var(--cc-accent-muted);
	}
	li.none {
		color: var(--cc-fg-subtle);
	}
	.dim .name,
	.dim .thumb {
		opacity: 0.5;
	}
	.name {
		flex: 1;
		min-width: 0;
		padding: var(--cc-space-1) 0;
		overflow: hidden;
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}
	.thumb {
		display: grid;
		flex: none;
		place-items: center;
		width: 40px;
		height: 24px;
		margin-right: var(--cc-space-2);
	}
	.thumb video {
		width: 40px;
		height: 23px;
		object-fit: contain;
		background: #000;
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--cc-space-5);
		padding: 3px var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.time {
		display: flex;
		align-items: center;
		gap: 6px;
		font-variant-numeric: tabular-nums;
	}
	.time i {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--cc-fg-subtle);
	}
	.time.live i {
		background: #e5484d;
	}
	.warn {
		color: var(--cc-warning, #e5a13d);
	}
	@container (max-width: 760px) {
		.docks {
			flex-wrap: wrap;
			height: auto;
			max-height: 60%;
			overflow: auto;
		}
		.dock {
			flex: 1 1 300px;
			min-height: 0;
			border-right: none;
		}
		.sound {
			min-height: 220px;
		}
		.controls {
			flex-flow: row wrap;
			order: -1;
			width: auto;
			padding: var(--cc-space-2) var(--cc-space-3);
		}
		.controls header {
			display: none;
		}
		.controls :global(.cc-button) {
			flex: 1 1 auto;
			margin: 0;
		}
	}
</style>
