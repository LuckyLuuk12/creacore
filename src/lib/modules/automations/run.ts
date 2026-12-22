import type { Application } from '#lib/app/application.svelte.ts';
import { copyPath, createPath, deletePaths, listDir, readBytes, statPath, writeBytes } from '#lib/app/native-project.ts';
import { basename, dirname, extname, join } from '#lib/core/paths/paths.ts';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import { isPicture, PICTURE_TYPES, planRun, type Automation, type Input, type Job, type Plan } from './automation';

/** The web version and phones have no trash: what is replaced is gone. */
export const noTrash = isMobile || !isTauri();

/** The plan with the names that are in use already. */
export async function plan(automation: Automation, inputs: readonly Input[]): Promise<Plan> {
	const folders = new Set(planRun(automation, inputs).jobs.map((j) => dirname(j.to)));
	const names = new Set<string>();
	await Promise.all(
		[...folders].map(async (folder) => {
			for (const entry of await listDir(folder, { showHidden: true }).catch(() => [])) names.add(join(folder, entry.name).toLowerCase());
		})
	);
	return planRun(automation, inputs, (path) => names.has(path.toLowerCase()));
}

/** The picture's own size made to fit; never larger. */
export function fit(width: number, height: number, limit?: { width: number; height: number }): { width: number; height: number } {
	const scale = Math.min(1, limit?.width ? limit.width / width : 1, limit?.height ? limit.height / height : 1);
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function loadPicture(bytes: ArrayBuffer, ext: string): Promise<{ image: CanvasImageSource; width: number; height: number; close(): void }> {
	if (ext !== 'svg') {
		const bitmap = await createImageBitmap(new Blob([bytes]));
		return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
	}
	const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml' }));
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
	return { image, width: image.naturalWidth || 512, height: image.naturalHeight || 512, close: () => URL.revokeObjectURL(url) };
}

async function writePicture(from: string, to: string, type: string, quality: number, resize: Job['resize']): Promise<void> {
	let picture;
	try {
		picture = await loadPicture(await readBytes(from), extname(from).toLowerCase());
	} catch {
		throw new Error('This picture could not be read');
	}
	const size = fit(picture.width, picture.height, resize);
	const canvas = document.createElement('canvas');
	Object.assign(canvas, size);
	const context = canvas.getContext('2d');
	if (!context) throw new Error('This picture is too large');
	if (type === 'image/jpeg') {
		// A JPEG has no transparency: white instead of black.
		context.fillStyle = '#fff';
		context.fillRect(0, 0, size.width, size.height);
	}
	context.imageSmoothingQuality = 'high';
	context.drawImage(picture.image, 0, 0, size.width, size.height);
	picture.close();
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality / 100));
	canvas.width = canvas.height = 0;
	if (!blob) throw new Error('This picture is too large');
	if (blob.type !== type) throw new Error(`${extname(to).toUpperCase()} pictures cannot be written here`);
	await writeBytes(to, new Uint8Array(await blob.arrayBuffer()));
}

/** Makes one result and gives the files it wrote. The original stays. */
async function make(app: Application, job: Job, target: string, signal: AbortSignal): Promise<string[]> {
	const ext = extname(target).toLowerCase();
	if (!job.convert && !job.resize) {
		await copyPath(job.from, target);
		return [target];
	}
	if (isPicture(job.from) && PICTURE_TYPES[ext]) {
		await writePicture(job.from, target, PICTURE_TYPES[ext]!, job.convert?.quality ?? 90, job.resize);
		return [target];
	}
	if (!app.context.get('converterAvailable')) throw new Error(`Converting to ${ext.toUpperCase()} needs the desktop app`);
	const { convertFile, targetFor } = await import('#lib/modules/converter/convert.ts');
	let source = job.from;
	if (job.resize) {
		source = join(dirname(target), `.${basename(target)}.${crypto.randomUUID().slice(0, 8)}.png`);
		await writePicture(job.from, source, 'image/png', 100, job.resize);
	}
	try {
		const route = await targetFor(app, source, target);
		if (!route) throw new Error(`Nothing here converts ${extname(source).toUpperCase()} to ${ext.toUpperCase()}`);
		return (await convertFile(app, source, target, route, signal)).outputs;
	} finally {
		if (source !== job.from) await deletePaths([source], true).catch(() => undefined);
	}
}

export interface Outcome {
	job: Job;
	outputs: string[];
	error?: string;
	/** The file itself moved: its contents did not change. */
	moved?: boolean;
	/** The original went to the trash (or is gone where there is none). */
	trashed?: boolean;
}

async function makeFolder(path: string): Promise<void> {
	if (await statPath(path).catch(() => null)) return;
	if (dirname(path) !== path) await makeFolder(dirname(path));
	await createPath(path, true);
}

/** Runs the jobs one after another. A file that fails keeps its original and the rest goes on. */
export async function run(app: Application, automation: Automation, jobs: readonly Job[], onDone: (outcome: Outcome) => void, signal: AbortSignal): Promise<void> {
	const changed = new Set<string>();
	for (const job of jobs) {
		if (signal.aborted) break;
		const outcome: Outcome = { job, outputs: [] };
		try {
			if (job.error) throw new Error(job.error);
			await makeFolder(dirname(job.to));
			const replace = automation.originals === 'trash';
			if (replace && !job.convert && !job.resize) {
				if (job.to !== job.from) await app.files.rename(job.from, job.to, { participants: false });
				outcome.outputs = [job.to];
				outcome.moved = true;
			} else {
				// Names can be taken since the plan was made.
				if (job.to !== job.from && (await statPath(job.to).catch(() => null))) throw new Error('A file with this name exists by now');
				// In its own place the result waits under another name until the original is gone.
				const target = job.to === job.from ? join(dirname(job.to), `.${crypto.randomUUID().slice(0, 8)}.${basename(job.to)}`) : job.to;
				outcome.outputs = await make(app, job, target, signal);
				if (replace) {
					await deletePaths([job.from], noTrash);
					outcome.trashed = true;
					if (target !== job.to) {
						await app.files.rename(target, job.to, { participants: false }).catch(() => {
							throw new Error(`The result is ready but could not get its name: it is in "${basename(target)}"`);
						});
						outcome.outputs = [job.to];
					}
				}
			}
			for (const path of [job.from, ...outcome.outputs]) changed.add(dirname(path));
		} catch (error) {
			if (signal.aborted) break;
			outcome.error = error instanceof Error ? error.message : String(error);
		}
		onDone(outcome);
	}
	if (changed.size) app.project.notifyChanged([...changed]);
}

/** Whether a run can be taken back: originals in the trash cannot be brought back from here. */
export const canUndo = (outcomes: readonly Outcome[]) => outcomes.some((o) => !o.error && o.outputs.length) && !outcomes.some((o) => o.trashed);

/** Moves files back and removes the results (to the trash, where there is one). */
export async function undo(app: Application, outcomes: readonly Outcome[]): Promise<void> {
	const changed = new Set<string>();
	for (const o of [...outcomes].reverse()) {
		if (o.error || !o.outputs.length) continue;
		if (o.moved) {
			if (o.outputs[0] !== o.job.from) await app.files.rename(o.outputs[0]!, o.job.from, { participants: false });
		} else await deletePaths(o.outputs, noTrash);
		for (const path of [o.job.from, ...o.outputs]) changed.add(dirname(path));
	}
	app.project.notifyChanged([...changed]);
}
