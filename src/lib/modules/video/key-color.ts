/** Reads colours from a frame of a clip, to choose what a green screen effect makes transparent. */

const SIZE = 160;

/** A small copy of the frame `time` seconds into the source. */
export async function frameOf(url: string, kind: 'image' | 'video', time: number): Promise<ImageData> {
	let element: HTMLImageElement | HTMLVideoElement;
	if (kind === 'image') {
		element = new Image();
		element.crossOrigin = 'anonymous';
		element.src = url;
		await element.decode();
	} else {
		const video = document.createElement('video');
		video.crossOrigin = 'anonymous';
		video.muted = true;
		video.preload = 'auto';
		const happened = (name: string) =>
			new Promise<void>((resolve, reject) => {
				video.addEventListener(name, () => resolve(), { once: true });
				video.addEventListener('error', () => reject(new Error('This video cannot be read here.')), { once: true });
			});
		const loaded = happened('loadeddata');
		video.src = url;
		await loaded;
		const sought = happened('seeked');
		video.currentTime = Math.max(0.001, Math.min(time, (video.duration || time) - 0.01));
		await sought;
		element = video;
	}
	const [w, h] = element instanceof HTMLVideoElement ? [element.videoWidth, element.videoHeight] : [element.naturalWidth, element.naturalHeight];
	const scale = Math.min(1, SIZE / Math.max(w, h, 1));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(w * scale));
	canvas.height = Math.max(1, Math.round(h * scale));
	const g = canvas.getContext('2d', { willReadFrequently: true })!;
	g.drawImage(element, 0, 0, canvas.width, canvas.height);
	if (element instanceof HTMLVideoElement) {
		element.removeAttribute('src');
		element.load();
	}
	return g.getImageData(0, 0, canvas.width, canvas.height);
}

type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>;

const hex = (sum: readonly number[], n: number) => `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')}`;

/** The colour around a point, given as fractions of the picture. */
export function colorAt({ width, height, data }: Pixels, u: number, v: number): string {
	const cx = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
	const cy = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
	const sum = [0, 0, 0];
	let n = 0;
	for (let y = Math.max(0, cy - 1); y <= Math.min(height - 1, cy + 1); y++)
		for (let x = Math.max(0, cx - 1); x <= Math.min(width - 1, cx + 1); x++, n++) for (let c = 0; c < 3; c++) sum[c]! += data[(y * width + x) * 4 + c]!;
	return hex(sum, n);
}

/** The colour that is most of the top and the sides, where the backdrop usually shows. */
export function backdropColor({ width, height, data }: Pixels): string {
	const buckets = new Map<number, { sum: number[]; n: number }>();
	const edge = Math.max(1, Math.round(Math.min(width, height) * 0.06));
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			if (y >= edge && x >= edge && x < width - edge) continue;
			const i = (y * width + x) * 4;
			const id = ((data[i]! >> 5) << 6) | ((data[i + 1]! >> 5) << 3) | (data[i + 2]! >> 5);
			const b = buckets.get(id) ?? { sum: [0, 0, 0], n: 0 };
			for (let c = 0; c < 3; c++) b.sum[c]! += data[i + c]!;
			b.n++;
			buckets.set(id, b);
		}
	const best = [...buckets.values()].reduce((a, b) => (b.n > a.n ? b : a));
	return hex(best.sum, best.n);
}
