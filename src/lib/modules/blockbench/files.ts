import { readImage, writeBytes, writeText } from '#lib/app/native-project.ts';
import { pickOpenPath, pickSavePath } from '#lib/app/native.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

export const TEXTURE_FILTER = { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tga'] };

/** Lets the user pick an image; its bytes (PNG for formats the webview cannot show), name and path. */
export async function pickImage(title: string): Promise<{ bytes: ArrayBuffer | Blob; name: string; path?: string } | undefined> {
	if (isTauri()) {
		const path = await pickOpenPath({ title, filters: [TEXTURE_FILTER] });
		return path ? { bytes: await readImage(path), name: basename(path), path } : undefined;
	}
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = TEXTURE_FILTER.extensions.map((e) => `.${e}`).join(',');
		input.onchange = () => {
			const file = input.files?.[0];
			resolve(file ? { bytes: file, name: file.name } : undefined);
		};
		input.oncancel = () => resolve(undefined);
		input.click();
	});
}

/**
 * Asks where to save and writes `contents` there. In the browser preview,
 * where there is no save dialog, the file downloads instead. Returns the
 * path written, or undefined when cancelled.
 */
export async function saveFile(title: string, defaultPath: string, filter: { name: string; extensions: string[] }, contents: Blob | string): Promise<string | undefined> {
	if (!isTauri()) {
		const blob = typeof contents === 'string' ? new Blob([contents], { type: 'application/json' }) : contents;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = basename(defaultPath);
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		return basename(defaultPath);
	}
	const path = await pickSavePath({ title, defaultPath, filters: [filter] });
	if (!path) return undefined;
	if (typeof contents === 'string') await writeText(path, contents);
	else await writeBytes(path, new Uint8Array(await contents.arrayBuffer()));
	return path;
}

/** Bytes of a data URL. */
export function dataUrlBlob(url: string): Blob {
	const [head, body = ''] = url.split(',', 2);
	const type = /data:([^;]+)/.exec(head ?? '')?.[1] ?? 'image/png';
	const binary = atob(body);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return new Blob([bytes], { type });
}
