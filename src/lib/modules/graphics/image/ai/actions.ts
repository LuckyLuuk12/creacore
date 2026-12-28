import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { graphicsCard } from '#lib/core/ml/gpu.ts';
import { fileDocument } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { ImageModel } from '../image-model.svelte';

/** Above this many pixels, enlarging takes too long and the result too much memory. */
const MAX_PIXELS = 2_400_000;
/** Without the graphics card a fast computer needs about this many milliseconds per pixel (measured). */
const SLOW_MS = 1.1;
const AGREED = 'creacore.upscale.agreed';

/** Reads the text in the selection, or the whole picture, into a new text file. */
export async function readTextOf(app: Application, model: ImageModel): Promise<void> {
	if (model.floating) model.commitFloating();
	const from = model.selection ? model.copySelection() : model.merged();
	const { prepare, textReader } = await import('./ocr');
	await app.notifications.withProgress({ title: 'Reading the text' }, async (progress) => {
		const reader = await textReader(app.settings.get('graphics.ocrLanguage'), (fraction) => progress.report({ fraction }));
		try {
			openText(app, await reader.read(prepare(from, from.width, from.height)));
		} finally {
			await reader.close();
		}
	}).catch((error) => app.reportError(error, 'Could not read the text'));
}

export function openText(app: Application, text: string): void {
	if (!text) return void app.notifications.info('No text found', 'Select only the part with text, or choose another language under Settings, Graphics.');
	app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), 'Text from picture', true));
}

/** "about 3 minutes", "less than a minute". */
export function roughly(ms: number): string {
	const minutes = Math.round(ms / 60_000);
	return minutes < 1 ? t('less than a minute') : t(`about ${minutes} minute${minutes === 1 ? '' : 's'}`);
}

/** Transparent pixels hold black, which would darken the edges next to them. */
function fillTransparent(d: Uint8ClampedArray): void {
	const sum = [0, 0, 0];
	let n = 0;
	for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 128) (n++, (sum[0]! += d[i]!), (sum[1]! += d[i + 1]!), (sum[2]! += d[i + 2]!));
	if (!n || n * 4 === d.length) return;
	for (let i = 0; i < d.length; i += 4) if (!d[i + 3]) for (let c = 0; c < 3; c++) d[i + c] = sum[c]! / n;
}

/** Makes the picture twice as large and sharper than stretching it does. */
export async function upscale(app: Application, model: ImageModel): Promise<void> {
	if (model.floating) model.commitFloating();
	if (model.width * model.height > MAX_PIXELS) return void app.notifications.info('This picture is large enough already', `Enlarging works up to ${(MAX_PIXELS / 1e6).toFixed(1)} million pixels, such as 1920 × 1250. Use Resize for this one.`);
	if (!localStorage.getItem(AGREED)) {
		const answer = await app.dialogs.confirm({
			title: 'Enlarge on this device',
			message: 'The first time, CreaCore downloads a model from huggingface.co (Swin2SR, about 20 to 60 MB) and keeps it. Your picture is not sent anywhere. It can take a minute or more, and layers are merged.',
			buttons: [
				{ id: 'ok', label: 'Download and Enlarge', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'ok') return;
	}
	const expected = model.width * model.height * SLOW_MS;
	if (expected > 120_000 && !(await graphicsCard())) {
		const answer = await app.dialogs.confirm({
			title: 'This will take a while',
			message: `Enlarging runs on the processor here, not on the graphics card. This picture takes ${roughly(expected)} on a fast computer and longer on others. You can go on working and cancel it any time. Selecting and cropping to the part you need makes it faster.`,
			buttons: [
				{ id: 'ok', label: 'Enlarge Anyway', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'ok') return;
	}
	const { width, height, revision } = model;
	const flat = model.merged();
	const source = flat.getContext('2d')!.getImageData(0, 0, width, height);
	fillTransparent(source.data);
	const worker = new Worker(new URL('./upscale-worker.ts', import.meta.url), { type: 'module' });
	try {
		let started = 0;
		await app.notifications.withProgress({ title: 'Enlarging the picture', cancellable: true }, async (progress, signal) => {
			const pixels = await new Promise<Uint8ClampedArray<ArrayBuffer> | undefined>((resolve, reject) => {
				signal.addEventListener('abort', () => resolve(undefined));
				worker.onerror = (e) => reject(new Error(e.message || 'The model stopped'));
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') {
						// The small files come first and would show as finished. Starting takes a while on some graphics cards.
						const fraction = data.loaded / data.total;
						if (data.total > 5e6) progress.report({ fraction, message: fraction < 1 ? 'Loading the model' : 'Starting the model' });
					}
					else if (data.type === 'part') {
						localStorage.setItem(AGREED, '1');
						if (!data.done) started = performance.now();
						const left = data.done ? t(`, ${roughly(((performance.now() - started) / data.done) * (data.count - data.done))} left`) : '';
						progress.report({ fraction: data.done / data.count, message: `Part ${Math.min(data.done + 1, data.count)} of ${data.count}${left}` });
					} else if (data.type === 'done') resolve(data.pixels);
					else reject(new Error(data.message));
				};
				worker.postMessage({ width, height, pixels: source.data });
			});
			if (!pixels) return;
			if (model.revision !== revision) throw new Error('The picture was changed in the meantime. Try again.');
			model.enlarge(new ImageData(pixels, width * 2, height * 2));
		});
	} catch (error) {
		app.reportError(error, 'Could not enlarge the picture');
	} finally {
		worker.terminate();
	}
}
