import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { pickSavePath } from '#lib/app/native.ts';
import { createPath, freePath, readBytes, statPath, writeImage } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { basename, dirname, extname, join } from '#lib/core/paths/paths.ts';
import { Mixer, type Loud } from './mixer';
import { drawScene, livePicture, stillPicture, textPicture, type Picture } from './pictures';
import { planFor, recordingName, startRecording, type Drawing, type Quality, type Recording } from './recording';
import { contain, firstBox, freshId, freshName, isPicture, newSetup, readSetup, reorder, unused, type Box, type Item, type Scene, type Setup, type Source, type SourceKind } from './scenes';

/** What the browser says when a person closes the picker or blocks a device, in words that help. */
export function captureProblem(error: unknown): string | undefined {
	const name = error instanceof DOMException ? error.name : '';
	if (name === 'NotAllowedError') return 'Not allowed. If you did not cancel it yourself, allow it in the settings of your system or browser.';
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'The microphone or camera was not found.';
	if (name === 'NotReadableError') return 'The microphone, camera or screen is in use by another program.';
	return undefined;
}

export const KIND_NAMES: Record<SourceKind, string> = { screen: 'Screen', camera: 'Camera', microphone: 'Microphone', image: 'Image', text: 'Text', color: 'Color' };

interface Live {
	stream?: MediaStream;
	picture?: Picture;
}

/** The recorder's studio: sources, scenes and sounds, drawn as one picture and written to a file; one recording at a time. */
export class Recorder {
	setup = $state<Setup>(newSetup());
	/** The chosen source in the current scene. */
	selected = $state<string>();
	devices = $state.raw<MediaDeviceInfo[]>([]);
	/** Streams of the sources that are on now, for small previews. */
	streams = $state.raw<ReadonlyMap<string, MediaStream>>(new Map());
	/** Sources that give a sound now. */
	sounding = $state.raw<ReadonlySet<string>>(new Set());
	connecting = $state<string>();
	state = $state<'idle' | 'starting' | 'countdown' | 'recording' | 'paused' | 'saving'>('idle');
	countdown = $state(0);
	seconds = $state(0);
	/** How it goes, renewed each second while recording. */
	stats = $state.raw({ fps: 0, dropped: 0, bytes: 0 });
	/** What all of it is drawn on. */
	readonly canvas = document.createElement('canvas');

	#app: Application;
	#store: PersistedDocument<Setup>;
	#live = new Map<string, Live>();
	#mixer = new Mixer();
	#recordings: { recording: Recording; main: boolean }[] = [];
	#ctx = this.canvas.getContext('2d', { alpha: false })!;
	#behind = document.createElement('canvas');
	/** The scene that is fading out. */
	#leaving: { items: Item[]; since: number } | undefined;
	#ticker: Worker | undefined;
	#views = 0;
	#began = 0;
	#pausedAt = 0;
	#pausedFor = 0;
	#cancelled = false;

	constructor(app: Application) {
		this.#app = app;
		this.#store = new PersistedDocument<Setup>(app.storage, { key: 'recorder', version: 1, defaults: newSetup, validate: readSetup, onError: (error) => app.log.warn(`Recorder setup: ${error}`) });
		void this.#store.load().then((outcome) => {
			if (outcome === 'loaded' && !this.setup.sources.length) this.setup = this.#store.value;
			if (this.#views) void this.#openStills();
		});
	}

	get busy(): boolean {
		return this.state !== 'idle';
	}

	get running(): boolean {
		return this.state === 'recording' || this.state === 'paused';
	}

	get scene(): Scene {
		return this.setup.scenes.find((s) => s.id === this.setup.current) ?? this.setup.scenes[0]!;
	}

	get frame(): number {
		return this.canvas.width / this.canvas.height;
	}

	source(id: string): Source | undefined {
		return this.setup.sources.find((s) => s.id === id);
	}

	/** Whether a source gives its picture or sound now; an image, a text and a color always do. */
	isOn(source: Source): boolean {
		return this.streams.has(source.id) || !(source.kind === 'screen' || source.kind === 'camera' || source.kind === 'microphone');
	}

	level(id: string): Loud {
		return this.#mixer.level(id);
	}

	save(): void {
		const setup = $state.snapshot(this.setup);
		this.#store.update(() => setup);
	}

	/** Called by each open studio. When the last one closes, cameras and microphones go off, unless they are recorded. */
	use(): () => void {
		this.#views++;
		void this.findDevices();
		void this.#openStills();
		return () => {
			this.#views--;
			setTimeout(() => {
				if (!this.#views && !this.busy) this.disconnectAll();
			}, 500);
		};
	}

	dispose(): void {
		void this.stop().finally(() => {
			this.disconnectAll();
			void this.#store.flush();
		});
	}

	/** The microphones and cameras to choose from. Their names are only known once one was allowed. */
	async findDevices(): Promise<void> {
		const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
		this.devices = (all ?? []).filter((d) => d.deviceId && d.label);
	}

	// ---- Scenes ----

	addScene(copy = false): void {
		const { scenes } = this.setup;
		const id = freshId('scene', scenes);
		scenes.push({ id, name: freshName(copy ? t(`${this.scene.name} copy`) : `Scene ${scenes.length + 1}`, scenes), items: copy ? $state.snapshot(this.scene.items) : [] });
		this.showScene(id);
	}

	showScene(id: string): void {
		if (id === this.setup.current || !this.setup.scenes.some((s) => s.id === id)) return;
		if (this.#app.settings.get('recorder.transition') === 'fade') this.#leaving = { items: $state.snapshot(this.scene.items), since: performance.now() };
		this.setup.current = id;
		this.selected = undefined;
		this.save();
		void this.#openStills();
	}

	nextScene(step: number): void {
		const { scenes } = this.setup;
		const at = scenes.findIndex((s) => s.id === this.setup.current);
		this.showScene(scenes[(at + step + scenes.length) % scenes.length]!.id);
	}

	moveScene(id: string, step: number): void {
		const at = this.setup.scenes.findIndex((s) => s.id === id);
		this.setup.scenes = reorder(this.setup.scenes, at, at + step);
		this.save();
	}

	removeScene(id: string): void {
		const { scenes } = this.setup;
		if (scenes.length < 2) return;
		if (id === this.setup.current) this.nextScene(scenes.findIndex((s) => s.id === id) ? -1 : 1);
		this.setup.scenes = scenes.filter((s) => s.id !== id);
		this.#dropUnused();
		this.save();
	}

	// ---- Sources ----

	/** Adds a source to the current scene and turns it on. */
	async add(kind: SourceKind, more: Partial<Source> = {}): Promise<void> {
		const { sources } = this.setup;
		const source: Source = { id: freshId(kind, sources), kind, name: freshName(more.name ?? KIND_NAMES[kind], sources), gain: 0, muted: false, apart: false, ...more };
		source.name = freshName(more.name ?? KIND_NAMES[kind], sources);
		if (!(await this.connect(source, true))) return;
		this.setup.sources.push(source);
		if (isPicture(source)) this.#place(source.id);
		else if (this.running) this.#app.notifications.info('Sounds added while recording', 'They are heard in the video only when it had a sound from the start.');
		this.save();
	}

	/** Shows a source of another scene in this one too. */
	addExisting(id: string): void {
		if (this.scene.items.some((i) => i.source === id)) return;
		this.#place(id);
		this.save();
	}

	#place(id: string): void {
		this.scene.items.push({ source: id, visible: true, locked: false });
		this.selected = id;
	}

	/** Takes a source out of this scene; it goes off when no other scene has it. */
	remove(id: string): void {
		const source = this.source(id);
		if (!source) return;
		if (isPicture(source)) this.scene.items = this.scene.items.filter((i) => i.source !== id);
		else {
			this.disconnect(id);
			this.setup.sources = this.setup.sources.filter((s) => s.id !== id);
		}
		if (this.selected === id) this.selected = undefined;
		this.#dropUnused();
		this.save();
	}

	#dropUnused(): void {
		for (const s of unused(this.setup)) this.disconnect(s.id);
		const gone = new Set(unused(this.setup).map((s) => s.id));
		if (gone.size) this.setup.sources = this.setup.sources.filter((s) => !gone.has(s.id));
	}

	/** Changes a source: its name, text, color, device or sound. */
	change(id: string, changes: Partial<Source>): void {
		const source = this.source(id);
		if (!source) return;
		Object.assign(source, changes);
		this.#mixer.set(id, source.gain, source.muted);
		if ('text' in changes || 'color' in changes || 'path' in changes) void this.#still(source);
		if ('device' in changes && this.streams.has(id)) void this.connect(source);
		this.save();
	}

	item(id: string): Item | undefined {
		return this.scene.items.find((i) => i.source === id);
	}

	changeItem(id: string, changes: Partial<Item>): void {
		const item = this.item(id);
		if (!item) return;
		Object.assign(item, changes);
		this.save();
	}

	/** Moves a source towards the front (1) or back (-1). */
	raise(id: string, step: number): void {
		const at = this.scene.items.findIndex((i) => i.source === id);
		this.scene.items = reorder(this.scene.items, at, at + step);
		this.save();
	}

	/** Width by height of what a source shows now. */
	aspect(id: string): number | undefined {
		const p = this.#live.get(id)?.picture;
		return p?.width ? p.width / p.height : undefined;
	}

	/** Puts a source as large as it fits, or in the middle. */
	arrange(id: string, how: 'fit' | 'fill' | 'center'): void {
		const box = this.item(id)?.box;
		if (!box) return;
		const aspect = this.aspect(id) ?? (box.w * this.frame) / box.h;
		let next: Box = { ...box, x: (1 - box.w) / 2, y: (1 - box.h) / 2 };
		if (how === 'fit') next = contain(aspect, this.frame);
		else if (how === 'fill') {
			const fit = contain(aspect, this.frame);
			const scale = Math.max(1 / fit.w, 1 / fit.h);
			next = { x: (1 - fit.w * scale) / 2, y: (1 - fit.h * scale) / 2, w: fit.w * scale, h: fit.h * scale };
		}
		this.changeItem(id, { box: next });
	}

	#set(id: string, live: Live | undefined): void {
		const old = this.#live.get(id);
		old?.picture?.close();
		if (old?.stream !== live?.stream) old?.stream?.getTracks().forEach((t) => t.stop());
		if (live) this.#live.set(id, live);
		else this.#live.delete(id);
		this.streams = new Map([...this.#live].flatMap(([key, l]) => (l.stream ? [[key, l.stream] as const] : [])));
		this.sounding = new Set([...this.#live.keys()].filter((key) => this.#mixer.has(key)));
	}

	/** Turns a source on: asks which screen, or opens the camera or microphone. False when that did not work. */
	async connect(source: Source, fresh = false): Promise<boolean> {
		const { kind, id } = source;
		if (kind === 'image' || kind === 'text' || kind === 'color') return this.#still(source);
		if (this.connecting) return false;
		this.connecting = id;
		const { settings } = this.#app;
		const devices = navigator.mediaDevices;
		// One that is not plugged in any more is left to the system.
		const deviceId = source.device && this.devices.some((d) => d.deviceId === source.device) ? { exact: source.device } : undefined;
		try {
			let stream: MediaStream;
			if (kind === 'screen') {
				const video = { frameRate: { ideal: this.#fps }, cursor: settings.get('recorder.cursor') } as MediaTrackConstraints;
				stream = await devices.getDisplayMedia({ video, audio: settings.get('recorder.computerSound') ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false });
			} else if (kind === 'camera') {
				stream = await devices.getUserMedia({ video: { deviceId, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
			} else {
				const clean = settings.get('recorder.cleanSound');
				stream = await devices.getUserMedia({ audio: { deviceId, echoCancellation: clean, noiseSuppression: clean, autoGainControl: false } });
			}
			const [picture] = stream.getVideoTracks();
			const [sound] = stream.getAudioTracks();
			if (sound) {
				this.#mixer.add(id, sound);
				this.#mixer.set(id, source.gain, source.muted);
			}
			this.#set(id, { stream, picture: picture && livePicture(picture) });
			// The name of a device says more than "Camera"; browsers give screens and windows only a number.
			const label = (picture ?? sound)?.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '');
			if (fresh && label && kind !== 'screen') source.name = freshName(label.slice(0, 80), this.setup.sources);
			else if (fresh && kind === 'screen' && (picture?.getSettings() as { displaySurface?: string }).displaySurface === 'window') source.name = freshName('Window', this.setup.sources);
			(picture ?? sound)?.addEventListener('ended', () => this.#ended(id, stream));
			void this.findDevices();
			return true;
		} catch (error) {
			const problem = captureProblem(error);
			if (problem) this.#app.notifications.warn(`${KIND_NAMES[kind]} is not on`, problem);
			else this.#app.reportError(error, `Could not open the ${KIND_NAMES[kind].toLowerCase()}`);
			return false;
		} finally {
			this.connecting = undefined;
		}
	}

	/** "Stop sharing" in the browser, or a device that was unplugged. */
	#ended(id: string, stream: MediaStream): void {
		if (this.#live.get(id)?.stream !== stream) return;
		const name = this.source(id)?.name ?? 'A source';
		this.disconnect(id);
		if (!this.running) return;
		const left = this.setup.sources.some((s) => (s.kind === 'screen' || s.kind === 'camera') && this.streams.has(s.id));
		if (left || !this.setup.sources.some(isPicture)) this.#app.notifications.warn(`"${name}" stopped`, 'The recording goes on without it.');
		else void this.stop();
	}

	disconnect(id: string): void {
		this.#mixer.remove(id);
		this.#set(id, undefined);
	}

	disconnectAll(): void {
		for (const id of [...this.#live.keys()]) this.disconnect(id);
		this.#mixer.close();
	}

	async #still(source: Source): Promise<boolean> {
		if (source.kind === 'text') this.#set(source.id, { picture: textPicture(source.text ?? '', source.color ?? '#ffffff') });
		if (source.kind !== 'image') return true;
		try {
			const bitmap = await createImageBitmap(new Blob([await readBytes(source.path ?? '')]));
			this.#set(source.id, { picture: stillPicture(bitmap) });
			return true;
		} catch {
			this.#app.notifications.warn('The image could not be opened', source.path);
			return false;
		}
	}

	async #openStills(): Promise<void> {
		for (const s of this.setup.sources) if ((s.kind === 'text' || s.kind === 'image') && !this.#live.has(s.id)) await this.#still(s);
	}

	// ---- Drawing ----

	get #fps(): number {
		return this.#app.settings.get('recorder.fps') === '60' ? 60 : 30;
	}

	/** Gives the picture its size, unless it is being recorded. */
	resize(): void {
		if (this.busy) return;
		const [w, h] = this.#app.settings.get('recorder.size').split('x').map(Number);
		const width = w && w >= 16 && w <= 7680 ? w : 1920;
		const height = h && h >= 16 && h <= 7680 ? h : 1080;
		if (this.canvas.width === width && this.canvas.height === height) return;
		this.canvas.width = this.#behind.width = width;
		this.canvas.height = this.#behind.height = height;
	}

	draw(): void {
		const pictures = new Map([...this.#live].flatMap(([id, l]) => (l.picture ? [[id, l.picture] as const] : [])));
		for (const item of this.scene.items) {
			// Its first place, once it is known how large it is.
			const kind = item.box ? undefined : this.source(item.source)?.kind;
			const aspect = kind === 'color' ? 1 : this.aspect(item.source);
			if (kind && aspect) this.changeItem(item.source, { box: firstBox(kind, aspect, this.frame, this.scene.items.length === 1) });
		}
		const background = this.#app.settings.get('recorder.background');
		drawScene(this.#ctx, this.scene.items, this.setup.sources, pictures, background);
		if (!this.#leaving) return;
		const over = (performance.now() - this.#leaving.since) / Math.max(1, this.#app.settings.get('recorder.transitionTime'));
		if (over >= 1) return void (this.#leaving = undefined);
		drawScene(this.#behind.getContext('2d', { alpha: false })!, this.#leaving.items, this.setup.sources, pictures, background);
		this.#ctx.globalAlpha = 1 - over;
		this.#ctx.drawImage(this.#behind, 0, 0);
		this.#ctx.globalAlpha = 1;
	}

	// ---- Recording ----

	#setState(state: Recorder['state']): void {
		this.state = state;
		this.#app.context.set('recording', state === 'recording' || state === 'paused');
	}

	/** In the open folder, or where the person says. */
	async #placeFile(kind: string, ext: string, label: string): Promise<string | undefined> {
		const name = recordingName(kind, new Date(), ext);
		const root = this.#app.project.root;
		if (root && !isRemotePath(root)) {
			const folder = this.#app.settings.get('recorder.folder').split(/[\\/]/).filter((p) => p && p !== '.' && p !== '..');
			let at = root;
			for (const p of folder) {
				at = join(at, p);
				if (!(await statPath(at).catch(() => null))) await createPath(at, true);
			}
			return freePath(at, name);
		}
		return pickSavePath({ title: `Save ${kind}`, defaultPath: name, filters: [{ name: label, extensions: [ext] }] });
	}

	/** The sources that take part but are not on. */
	get missing(): Source[] {
		const shown = new Set(this.scene.items.filter((i) => i.visible).map((i) => i.source));
		return this.setup.sources.filter((s) => (shown.has(s.id) || s.kind === 'microphone') && !this.isOn(s));
	}

	async connectMissing(): Promise<boolean> {
		// Screens first: browsers only show their picker right after a click.
		for (const s of this.missing.sort((a, b) => Number(b.kind === 'screen') - Number(a.kind === 'screen'))) if (!(await this.connect(s))) return false;
		return true;
	}

	/** Nothing to show in any scene: only the sound is recorded. */
	get soundOnly(): boolean {
		return !this.setup.sources.some(isPicture);
	}

	async start(): Promise<void> {
		if (this.busy || !this.setup.sources.length) return;
		this.#cancelled = false;
		this.resize();
		this.#setState('starting');
		const { settings } = this.#app;
		const fps = this.#fps;
		const quality = settings.get('recorder.quality') as Quality;
		try {
			if (!(await this.connectMissing())) return this.#reset();
			const { sources } = this.setup;
			const drawing: Drawing | undefined = this.soundOnly ? undefined : { canvas: this.canvas, width: this.canvas.width, height: this.canvas.height };
			const apartSounds = sources.filter((s) => s.apart && this.#mixer.has(s.id)).map((s) => s.id);
			const { mix, apart } = this.#mixer.tracks(drawing || apartSounds.length < this.sounding.size ? apartSounds : apartSounds.slice(1));
			const plan = await planFor(drawing, mix, fps, quality);
			const path = await this.#placeFile('Recording', plan.ext, drawing ? 'Video' : 'Sound');
			if (!path) return this.#reset();
			for (this.countdown = Number(settings.get('recorder.countdown')) || 0; this.countdown > 0 && !this.#cancelled; this.countdown--) {
				this.#setState('countdown');
				await new Promise((done) => setTimeout(done, 1000));
			}
			if (this.#cancelled) return this.#reset();
			this.draw();
			this.#began = performance.now();
			this.#pausedFor = 0;
			const stem = basename(path).slice(0, -extname(path).length - 1);
			this.#recordings.push({ main: true, recording: await startRecording(path, plan, drawing, mix, this.#began) });
			for (const s of sources) {
				const video = s.kind === 'camera' && s.apart ? this.#live.get(s.id)?.stream?.getVideoTracks()[0] : undefined;
				const audio = apart.get(s.id);
				if (!video && !audio) continue;
				const its = await planFor(video, audio, 30, quality);
				const file = await freePath(dirname(path), `${stem} ${s.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || s.id}.${its.ext}`);
				this.#recordings.push({ main: false, recording: await startRecording(file, its, video, audio, this.#began) });
			}
			for (const { recording } of this.#recordings) recording.failed.catch((error) => this.#broke(error));
			this.seconds = 0;
			this.stats = { fps: 0, dropped: 0, bytes: 0 };
			this.#setState('recording');
			this.#run(fps);
		} catch (error) {
			for (const { recording } of this.#recordings) await recording.stop().catch(() => {});
			this.#reset();
			this.#app.reportError(error, 'Could not record');
		}
	}

	/** Draws and writes frames at a steady pace, also when the window is not in view. */
	#run(fps: number): void {
		let frames = 0;
		let since = performance.now();
		const main = this.#recordings[0]!.recording;
		const ticker = (this.#ticker = new Worker(new URL('./ticker.ts', import.meta.url), { type: 'module' }));
		ticker.onmessage = () => {
			const now = performance.now();
			if (this.state === 'recording') {
				this.draw();
				const time = (now - this.#began - this.#pausedFor) / 1000;
				main.frame(time, 1 / fps);
				frames++;
				if (Math.floor(time * 4) !== Math.floor(this.seconds * 4)) this.seconds = time;
			}
			if (now - since < 1000) return;
			this.stats = { fps: Math.round((frames * 1000) / (now - since)), dropped: main.dropped(), bytes: this.#recordings.reduce((sum, r) => sum + r.recording.bytes(), 0) };
			frames = 0;
			since = now;
		};
		ticker.postMessage(fps);
	}

	togglePause(): void {
		if (this.state === 'recording') {
			this.#recordings.forEach((r) => r.recording.pause());
			this.#pausedAt = performance.now();
			this.#setState('paused');
		} else if (this.state === 'paused') {
			this.#recordings.forEach((r) => r.recording.resume());
			this.#pausedFor += performance.now() - this.#pausedAt;
			this.#setState('recording');
		}
	}

	async stop(): Promise<void> {
		if (this.state === 'countdown') return void (this.#cancelled = true);
		if (!this.running) return;
		this.#setState('saving');
		this.#ticker?.terminate();
		const recordings = this.#recordings.map((r) => r.recording);
		const sound = this.soundOnly;
		try {
			for (const r of recordings) await r.stop();
			const paths = recordings.map((r) => r.path);
			this.#reset();
			this.#app.project.notifyChanged([dirname(paths[0]!)]);
			if (this.#app.settings.get('recorder.open')) await this.#app.run(sound && paths.length === 1 ? 'file.openPath' : 'video.newEditFrom', ...(sound && paths.length === 1 ? [paths[0]!] : [paths, true]));
			else this.#app.notifications.success(`Saved "${basename(paths[0]!)}"`);
		} catch (error) {
			this.#reset();
			this.#app.reportError(error, 'Could not save the recording');
		}
	}

	async #broke(error: unknown): Promise<void> {
		if (!this.running) return;
		this.#app.reportError(error, 'Recording stopped');
		await this.stop();
	}

	#reset(): void {
		this.#ticker?.terminate();
		this.#ticker = undefined;
		this.#recordings = [];
		this.#mixer.together();
		this.countdown = 0;
		this.#setState('idle');
		if (!this.#views) this.disconnectAll();
	}

	// ---- Pictures ----

	async #savePicture(canvas: HTMLCanvasElement): Promise<void> {
		const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
		if (!png) throw new Error('The picture is empty.');
		const path = await this.#placeFile('Screenshot', 'png', 'PNG image');
		if (!path) return;
		await writeImage(path, new Uint8Array(await png.arrayBuffer()));
		this.#app.project.notifyChanged([dirname(path)]);
		if (this.running) this.#app.notifications.success(`Saved "${basename(path)}"`);
		else await this.#app.run('file.openPath', path);
	}

	/** The studio's picture as it is now. */
	async snapshot(): Promise<void> {
		this.draw();
		const copy = document.createElement('canvas');
		copy.width = this.canvas.width;
		copy.height = this.canvas.height;
		copy.getContext('2d')!.drawImage(this.canvas, 0, 0);
		await this.#savePicture(copy).catch((error) => this.#app.reportError(error, 'Could not save the picture'));
	}

	/** A picture of a screen or window, opened in the image editor. */
	async screenshot(delay = 0): Promise<void> {
		if (this.busy) return;
		this.#setState('starting');
		let stream: MediaStream | undefined;
		try {
			stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
			const video = document.createElement('video');
			video.muted = true;
			video.srcObject = stream;
			await video.play();
			// Time for the picker to disappear, or to open the menu that should be in the picture.
			await new Promise((done) => setTimeout(done, 300 + delay * 1000));
			const canvas = document.createElement('canvas');
			canvas.width = video.videoWidth;
			canvas.height = video.videoHeight;
			canvas.getContext('2d')!.drawImage(video, 0, 0);
			this.#setState('idle');
			await this.#savePicture(canvas);
		} catch (error) {
			const problem = captureProblem(error);
			if (problem) this.#app.notifications.warn('No screenshot taken', problem);
			else this.#app.reportError(error, 'Could not take a screenshot');
		} finally {
			stream?.getTracks().forEach((t) => t.stop());
			if (this.state === 'starting') this.#setState('idle');
		}
	}
}

export const recorderState = $state<{ recorder?: Recorder }>({});
