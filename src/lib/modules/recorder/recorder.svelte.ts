import type { Application } from '#lib/app/application.svelte.ts';
import { pickSavePath } from '#lib/app/native.ts';
import { freePath, writeImage } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename, dirname, extname } from '#lib/core/paths/paths.ts';
import { mixSounds, planFor, recordingName, startRecording, type Recording } from './recording';

export type Picture = 'screen' | 'camera' | 'none';

const stopTracks = (streams: MediaStream[]) => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));

/** What the browser says when a person closes the picker or blocks a device, in words that help. */
export function captureProblem(error: unknown): string | undefined {
	const name = error instanceof DOMException ? error.name : '';
	if (name === 'NotAllowedError') return 'Not allowed. If you did not cancel it yourself, allow it in the settings of your system or browser.';
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'The microphone or camera was not found.';
	if (name === 'NotReadableError') return 'The microphone, camera or screen is in use by another program.';
	return undefined;
}

/** The recorder's state and work; one recording at a time. */
export class Recorder {
	picture = $state<Picture>('screen');
	microphone = $state(true);
	computerSound = $state(true);
	/** The camera next to the screen, as a file of its own. */
	cameraToo = $state(false);
	state = $state<'idle' | 'starting' | 'recording' | 'paused' | 'saving'>('idle');
	seconds = $state(0);
	/** What the camera or screen shows now. */
	preview = $state.raw<MediaStream>();

	#app: Application;
	#streams: MediaStream[] = [];
	#recordings: Recording[] = [];
	#closeSound = () => {};
	#clock: ReturnType<typeof setInterval> | undefined;

	constructor(app: Application) {
		this.#app = app;
	}

	get busy(): boolean {
		return this.state !== 'idle';
	}

	#set(state: Recorder['state']): void {
		this.state = state;
		this.#app.context.set('recording', state === 'recording' || state === 'paused');
	}

	/** In the open folder, or where the person says. */
	async #place(kind: string, ext: string, label: string): Promise<string | undefined> {
		const name = recordingName(kind, new Date(), ext);
		const root = this.#app.project.root;
		if (root && !isRemotePath(root)) return freePath(root, name);
		return pickSavePath({ title: `Save ${kind}`, defaultPath: name, filters: [{ name: label, extensions: [ext] }] });
	}

	async start(): Promise<void> {
		if (this.busy) return;
		this.#set('starting');
		const devices = navigator.mediaDevices;
		const fps = this.#app.settings.get('recorder.fps') === '60' ? 60 : 30;
		try {
			// The screen first: browsers only show its picker right after a click.
			let picture: MediaStreamTrack | undefined;
			let camera: MediaStreamTrack | undefined;
			const sounds: MediaStreamTrack[] = [];
			if (this.picture === 'screen') {
				const screen = await devices.getDisplayMedia({ video: { frameRate: { ideal: fps } }, audio: this.computerSound });
				this.#streams.push(screen);
				picture = screen.getVideoTracks()[0];
				sounds.push(...screen.getAudioTracks());
			}
			if (this.picture === 'camera' || (this.picture === 'screen' && this.cameraToo)) {
				const stream = await devices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
				this.#streams.push(stream);
				if (this.picture === 'camera') picture = stream.getVideoTracks()[0];
				else camera = stream.getVideoTracks()[0];
			}
			if (this.microphone || this.picture === 'none') {
				const stream = await devices.getUserMedia({ audio: { echoCancellation: this.picture === 'screen' && this.computerSound, noiseSuppression: true } });
				this.#streams.push(stream);
				sounds.push(...stream.getAudioTracks());
			}
			const mixed = mixSounds(sounds);
			this.#closeSound = mixed.close;
			const plan = await planFor(picture, mixed.track, fps);
			const path = await this.#place('Recording', plan.ext, picture ? 'Video' : 'Sound');
			if (!path) return this.#release();
			this.#recordings.push(await startRecording(path, plan, picture, mixed.track));
			if (camera) {
				const beside = await planFor(camera, undefined, 30);
				const name = basename(path);
				this.#recordings.push(await startRecording(await freePath(dirname(path), `${name.slice(0, -extname(name).length - 1)} camera.${beside.ext}`), beside, camera, undefined));
			}
			// "Stop sharing" in the browser, or a camera that is unplugged.
			picture?.addEventListener('ended', () => void this.stop());
			for (const r of this.#recordings) r.failed.catch((error) => this.#broke(error));
			const shown = camera ?? picture;
			this.preview = shown && new MediaStream([shown]);
			this.seconds = 0;
			let last = performance.now();
			this.#clock = setInterval(() => {
				const now = performance.now();
				if (this.state === 'recording') this.seconds += (now - last) / 1000;
				last = now;
			}, 250);
			this.#set('recording');
			if (picture?.readyState === 'ended') void this.stop();
		} catch (error) {
			const problem = captureProblem(error);
			for (const r of this.#recordings) await r.stop().catch(() => {});
			this.#release();
			if (problem) this.#app.notifications.warn('Not recording', problem);
			else this.#app.reportError(error, 'Could not record');
		}
	}

	togglePause(): void {
		if (this.state === 'recording') {
			this.#recordings.forEach((r) => r.pause());
			this.#set('paused');
		} else if (this.state === 'paused') {
			this.#recordings.forEach((r) => r.resume());
			this.#set('recording');
		}
	}

	async stop(): Promise<void> {
		if (this.state !== 'recording' && this.state !== 'paused') return;
		this.#set('saving');
		const recordings = this.#recordings;
		try {
			for (const r of recordings) await r.stop();
			const paths = recordings.map((r) => r.path);
			const sound = this.picture === 'none';
			this.#release();
			this.#app.project.notifyChanged([dirname(paths[0]!)]);
			if (this.#app.settings.get('recorder.open')) await this.#app.run(sound ? 'file.openPath' : 'video.newEditFrom', ...(sound ? [paths[0]!] : [paths, true]));
			else this.#app.notifications.success(`Saved "${basename(paths[0]!)}"`);
		} catch (error) {
			this.#release();
			this.#app.reportError(error, 'Could not save the recording');
		}
	}

	async #broke(error: unknown): Promise<void> {
		if (this.state !== 'recording' && this.state !== 'paused') return;
		this.#app.reportError(error, 'Recording stopped');
		await this.stop();
	}

	#release(): void {
		clearInterval(this.#clock);
		stopTracks(this.#streams);
		this.#closeSound();
		this.#closeSound = () => {};
		this.#streams = [];
		this.#recordings = [];
		this.preview = undefined;
		this.#set('idle');
	}

	/** A picture of a screen or window, opened in the image editor. */
	async screenshot(delay = 0): Promise<void> {
		if (this.busy) return;
		this.#set('starting');
		try {
			const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
			this.#streams.push(stream);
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
			this.#release();
			const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
			if (!png) throw new Error('The picture is empty.');
			const path = await this.#place('Screenshot', 'png', 'PNG image');
			if (!path) return;
			await writeImage(path, new Uint8Array(await png.arrayBuffer()));
			this.#app.project.notifyChanged([dirname(path)]);
			await this.#app.run('file.openPath', path);
		} catch (error) {
			this.#release();
			const problem = captureProblem(error);
			if (problem) this.#app.notifications.warn('No screenshot taken', problem);
			else this.#app.reportError(error, 'Could not take a screenshot');
		}
	}
}

export const recorderState = $state<{ recorder?: Recorder }>({});
