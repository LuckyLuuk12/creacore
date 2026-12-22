/** Live pictures of the studio's sources, and drawing them as one. */
import { contain, type Item, type Source } from './scenes';

/** Something that can be drawn at any moment. */
export interface Picture {
	readonly width: number;
	readonly height: number;
	image(): CanvasImageSource | undefined;
	close(): void;
}

interface Processor {
	readable: ReadableStream<VideoFrame>;
}

/** The newest frame of a track. Read as frames where possible: a video element may stand still while the window is not in view. */
export function livePicture(track: MediaStreamTrack): Picture {
	const Reader = (globalThis as { MediaStreamTrackProcessor?: new (o: { track: MediaStreamTrack; maxBufferSize?: number }) => Processor }).MediaStreamTrackProcessor;
	if (!Reader) {
		const video = document.createElement('video');
		video.muted = true;
		video.playsInline = true;
		video.srcObject = new MediaStream([track]);
		void video.play().catch(() => {});
		return {
			get width() {
				return video.videoWidth;
			},
			get height() {
				return video.videoHeight;
			},
			image: () => (video.readyState >= 2 ? video : undefined),
			close: () => (video.srcObject = null)
		};
	}
	// A copy, so that ending the reader does not end the track for others.
	const own = track.clone();
	const reader = new Reader({ track: own, maxBufferSize: 1 }).readable.getReader();
	let frame: VideoFrame | undefined;
	let closed = false;
	void (async () => {
		for (;;) {
			const { value, done } = await reader.read();
			if (done || closed) return void value?.close();
			frame?.close();
			frame = value;
		}
	})().catch(() => {});
	return {
		get width() {
			return frame?.displayWidth ?? 0;
		},
		get height() {
			return frame?.displayHeight ?? 0;
		},
		image: () => frame,
		close: () => {
			closed = true;
			void reader.cancel().catch(() => {});
			own.stop();
			frame?.close();
			frame = undefined;
		}
	};
}

export function stillPicture(bitmap: ImageBitmap): Picture {
	return { width: bitmap.width, height: bitmap.height, image: () => bitmap, close: () => bitmap.close() };
}

const LINE = 120;

/** A text in white or another color, with a shadow so that it can be read on anything. */
export function textPicture(text: string, color: string): Picture {
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d')!;
	const font = `600 ${LINE * 0.78}px system-ui, sans-serif`;
	ctx.font = font;
	const lines = (text || ' ').split('\n').slice(0, 20);
	canvas.width = Math.min(8000, Math.max(20, ...lines.map((l) => Math.ceil(ctx.measureText(l).width) + 24)));
	canvas.height = lines.length * LINE;
	ctx.font = font;
	ctx.fillStyle = color;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.shadowColor = 'rgb(0 0 0 / 70%)';
	ctx.shadowBlur = 8;
	ctx.shadowOffsetY = 2;
	lines.forEach((l, i) => ctx.fillText(l, canvas.width / 2, (i + 0.5) * LINE));
	return { width: canvas.width, height: canvas.height, image: () => canvas, close: () => {} };
}

/** Draws the items of a scene over each other. */
export function drawScene(ctx: CanvasRenderingContext2D, items: readonly Item[], sources: readonly Source[], pictures: ReadonlyMap<string, Picture>, background: string): void {
	const { width: W, height: H } = ctx.canvas;
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, W, H);
	for (const item of items) {
		if (!item.visible || !item.box) continue;
		const source = sources.find((s) => s.id === item.source);
		if (!source) continue;
		const picture = pictures.get(source.id);
		const image = picture?.image();
		if (source.kind !== 'color' && (!image || !picture!.width)) continue;
		// A window that changed its shape is not stretched.
		const box = image ? contain(picture!.width / picture!.height, W / H, item.box) : item.box;
		const [x, y, w, h] = [box.x * W, box.y * H, box.w * W, box.h * H];
		ctx.save();
		if (item.round) {
			ctx.beginPath();
			// A circle in the middle, not an oval.
			ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
			ctx.clip();
		}
		if (item.mirror) {
			ctx.translate(2 * x + w, 0);
			ctx.scale(-1, 1);
		}
		if (image) ctx.drawImage(image, x, y, w, h);
		else {
			ctx.fillStyle = source.color ?? '#1e1e2e';
			ctx.fillRect(x, y, w, h);
		}
		ctx.restore();
	}
}
