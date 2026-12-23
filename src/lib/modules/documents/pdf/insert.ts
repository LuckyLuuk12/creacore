import { pickFile } from '#lib/app/pick-file.ts';
import type { DocumentModel } from '../document-model.svelte';
import { base64Of, newId, type ImageObject } from './objects';
import { pdfTools } from './tools.svelte';

export { pickFile };

export const IMAGE_FILTER = { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg'] };

/** PNG or JPEG bytes of an image (other formats are converted to PNG), with its size in pixels. */
async function pdfImage(blob: Blob): Promise<{ data: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number }> {
	const bitmap = await createImageBitmap(blob);
	const { width, height } = bitmap;
	if (blob.type === 'image/png' || blob.type === 'image/jpeg') {
		bitmap.close();
		return { data: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, width, height };
	}
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
	bitmap.close();
	const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
	if (!png) throw new Error('Could not convert the image');
	return { data: new Uint8Array(await png.arrayBuffer()), mime: 'image/png', width, height };
}

function sniff(bytes: Uint8Array, name: string): string {
	if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
	const ext = name.split('.').pop()?.toLowerCase();
	return ext === 'svg' ? 'image/svg+xml' : `image/${ext ?? 'png'}`;
}

/** Puts an image in the middle of a page, at most 60% of its size; returns the new object. */
export async function insertImage(model: DocumentModel, pageIndex: number, source: Blob | { bytes: Uint8Array; name: string }): Promise<ImageObject | undefined> {
	const info = model.pageInfo[pageIndex];
	const page = model.pageIds[pageIndex];
	if (!info || !page) return undefined;
	const blob = source instanceof Blob ? source : new Blob([source.bytes as BlobPart], { type: sniff(source.bytes, source.name) });
	const image = await pdfImage(blob);
	// 96 pixels per inch on screen, 72 points per inch in a PDF.
	let w = image.width * 0.75;
	let h = image.height * 0.75;
	const turned = info.rotation % 180 !== 0;
	const fit = Math.min(1, ((turned ? info.h : info.w) * 0.6) / w, ((turned ? info.w : info.h) * 0.6) / h);
	w *= fit;
	h *= fit;
	const object: ImageObject = {
		id: newId(),
		page,
		kind: 'image',
		cx: info.w / 2,
		cy: info.h / 2,
		w,
		h,
		angle: (360 - info.rotation) % 360,
		opacity: pdfTools.opacity,
		data: base64Of(image.data),
		mime: image.mime
	};
	model.add(object, 'Insert Image');
	return object;
}
