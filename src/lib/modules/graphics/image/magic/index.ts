import type { Aim } from './cut';

let worker: Worker | undefined;
let nextId = 1;
const jobs = new Map<number, { resolve: (mask: Uint8Array) => void; reject: (error: Error) => void }>();

/** Finds the object in a box or at a point, without holding up the window. */
export function magicSelect(image: ImageData, aim: Aim): Promise<Uint8Array> {
	if (!worker) {
		worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<{ id: number; mask?: Uint8Array; message?: string }>) => {
			const job = jobs.get(data.id);
			jobs.delete(data.id);
			if (data.mask) job?.resolve(data.mask);
			else job?.reject(new Error(data.message ?? 'Nothing was found.'));
		};
		worker.onerror = (event) => {
			for (const job of jobs.values()) job.reject(new Error(event.message || 'The selection stopped.'));
			jobs.clear();
			worker?.terminate();
			worker = undefined;
		};
	}
	const id = nextId++;
	const { width, height, data } = image;
	return new Promise((resolve, reject) => {
		jobs.set(id, { resolve, reject });
		worker!.postMessage({ id, picture: { width, height, data }, aim }, [data.buffer]);
	});
}
