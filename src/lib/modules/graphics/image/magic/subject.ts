import type { Application } from '#lib/app/application.svelte.ts';
import { segment } from '../background/segment';
import type { ImageModel } from '../image-model.svelte';
import { selectionFrom } from '../selection';

/** Selects what the picture is of, with the model that Remove Background uses (fetched the first time). */
export async function selectSubject(app: Application, model: ImageModel): Promise<void> {
	model.finishAdjust(true);
	if (model.floating) model.commitFloating();
	const { revision, width, height } = model;
	const files = new Map<string, { loaded: number; total: number }>();
	const mask = await app.notifications.withProgress({ title: 'Selecting the subject' }, (progress) =>
		segment(model.imageData(), (p) => {
			if (p.stage === 'running') return progress.report({ message: 'Finding the subject…' });
			files.set(p.file, p);
			const [loaded, total] = [...files.values()].reduce(([l, t], f) => [l + f.loaded, t + f.total], [0, 0]);
			progress.report({ message: `Downloading the model (first time only): ${(loaded / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB`, fraction: total ? loaded / total : undefined });
		})
	);
	// Painted on in the meantime: the mask may no longer fit.
	if (model.revision !== revision) return;
	const found = selectionFrom(mask.map((v) => (v > 127 ? 1 : 0)), width, height);
	if (found) model.selection = found;
	else app.notifications.info('No subject was found', 'Magic Select can select an object you point at.');
}
