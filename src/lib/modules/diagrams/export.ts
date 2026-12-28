import { t } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { saveFile } from '#lib/modules/blockbench/files.ts';
import { svgToPng } from '#lib/modules/vector/png.ts';

/** A drawing that stands on its own: with a size, and written as XML. */
export function standalone(svg: string): { text: string; width: number; height: number } {
	const holder = document.createElement('div');
	holder.innerHTML = svg;
	const el = holder.querySelector('svg')!;
	const box = el.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
	const [width, height] = [box?.[2] || parseFloat(el.getAttribute('width') ?? '') || 300, box?.[3] || parseFloat(el.getAttribute('height') ?? '') || 150];
	el.setAttribute('width', String(width));
	el.setAttribute('height', String(height));
	el.style.maxWidth = '';
	if (!el.getAttribute('style')) el.removeAttribute('style');
	return { text: `${new XMLSerializer().serializeToString(el)}\n`, width, height };
}

export async function saveDiagram(app: Application, svg: string, name: string, kind: 'svg' | 'png', background?: string): Promise<void> {
	try {
		const { text, width, height } = standalone(svg);
		const data = kind === 'svg' ? text : await svgToPng(text, width, height, 3, background);
		const path = await saveFile(`Save as ${kind.toUpperCase()}`, `${name}.${kind}`, { name: t(`${kind.toUpperCase()} image`), extensions: [kind] }, data);
		if (path) app.notifications.success('Saved the diagram', path);
	} catch (error) {
		app.reportError(error, 'Could not save the diagram');
	}
}
