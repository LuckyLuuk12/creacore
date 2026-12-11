/**
 * Runs the background removal model (remove-worker.ts) on a picture and
 * returns its foreground mask: one byte per pixel, 255 is foreground.
 */

export type SegmentProgress =
	| { stage: 'download'; file: string; loaded: number; total: number }
	| { stage: 'running' };

let worker: Worker | undefined;
let nextId = 1;
const jobs = new Map<number, { resolve: (mask: Uint8Array) => void; reject: (error: Error) => void; progress?: (p: SegmentProgress) => void }>();

function getWorker(): Worker {
	if (worker) return worker;
	worker = new Worker(new URL('./remove-worker.ts', import.meta.url), { type: 'module' });
	worker.onmessage = (event: MessageEvent) => {
		const data = event.data as { id: number; type: string; file?: string; loaded?: number; total?: number; mask?: Uint8Array; message?: string };
		const job = jobs.get(data.id);
		if (!job) return;
		if (data.type === 'progress') job.progress?.({ stage: 'download', file: data.file ?? '', loaded: data.loaded ?? 0, total: data.total ?? 0 });
		else if (data.type === 'running') job.progress?.({ stage: 'running' });
		else {
			jobs.delete(data.id);
			if (data.type === 'done') job.resolve(data.mask!);
			else job.reject(new Error(data.message ?? 'Background removal failed.'));
		}
	};
	worker.onerror = (event) => {
		for (const job of jobs.values()) job.reject(new Error(event.message || 'The background removal worker stopped.'));
		jobs.clear();
		worker?.terminate();
		worker = undefined;
	};
	return worker;
}

/** The foreground mask of `image`. */
export function segment(image: ImageData, progress?: (p: SegmentProgress) => void): Promise<Uint8Array> {
	const id = nextId++;
	return new Promise((resolve, reject) => {
		jobs.set(id, { resolve, reject, progress });
		const pixels = new Uint8ClampedArray(image.data);
		getWorker().postMessage({ id, width: image.width, height: image.height, pixels }, [pixels.buffer]);
	});
}
