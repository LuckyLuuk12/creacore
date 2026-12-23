import { parseIconRef, type IconCollection, type IconRef } from './collections.ts';
import { drawnId, drawnSvg } from './drawn-icons.ts';
import { materialIconFile, materialIconId } from './material-icons.ts';
import type { OwnIcons } from './own-icons.svelte.ts';

/** The icon a collection has for a file name. */
export function collectionIcon(collection: IconCollection, name: string): IconRef {
	return `${collection}:${collection.startsWith('material') ? materialIconId({ name }) : drawnId({ name })}`;
}

/** The same drawing without color, for programs that know no CSS. */
export function graySvg(svg: string): string {
	return svg.replace(
		/(<svg\b[^>]*>)([\s\S]*)<\/svg>/,
		'$1<filter id="cc-gray" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter><g filter="url(#cc-gray)">$2</g></svg>'
	);
}

/** An icon as SVG, to draw it outside the webview. */
export async function iconSvg(ref: IconRef, own: OwnIcons): Promise<string | undefined> {
	const icon = parseIconRef(ref);
	if (!icon) return undefined;
	if (icon.from === 'own') {
		await own.load();
		const png = own.url(icon.id);
		return png && `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><image width="256" height="256" href="${png}"/></svg>`;
	}
	if (!icon.from.startsWith('material')) return drawnSvg(icon.from as Exclude<IconCollection, 'material' | 'material-gray'>, icon.id);
	const url = materialIconFile(icon.id);
	const svg = url && (await fetch(url).then((r) => (r.ok ? r.text() : undefined), () => undefined));
	return svg && icon.from === 'material-gray' ? graySvg(svg) : svg;
}

/** Name of the file an icon is drawn into: another icon never has the same one. */
export const iconFileName = (ref: IconRef) => ref.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
