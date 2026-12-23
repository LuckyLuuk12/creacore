import { readBytes } from './native-project.ts';
import { pickOpenPath } from './native.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { basename } from '#lib/core/paths/paths.ts';

/** Lets the user pick a file; its bytes and name, or undefined when cancelled. */
export async function pickFile(title: string, filter: { name: string; extensions: string[] }): Promise<{ bytes: Uint8Array<ArrayBuffer>; name: string } | undefined> {
	if (isTauri()) {
		const path = await pickOpenPath({ title, filters: [filter] });
		return path ? { bytes: new Uint8Array(await readBytes(path)), name: basename(path) } : undefined;
	}
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = filter.extensions.map((e) => `.${e}`).join(',');
		input.onchange = async () => {
			const file = input.files?.[0];
			resolve(file ? { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name } : undefined);
		};
		input.oncancel = () => resolve(undefined);
		input.click();
	});
}
