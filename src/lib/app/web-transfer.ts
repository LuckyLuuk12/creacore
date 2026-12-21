/**
 * Moving files into and out of the web version (docs/decisions/0044):
 * uploading from the device into browser storage or a picked folder, and
 * downloading files back. Nothing is sent anywhere; "upload" only copies
 * between the device and the page.
 */
import { basename, join } from '#lib/core/paths/paths.ts';
import { readBytes, statPath, writeBytes } from './native-project';

/**
 * Files the person chooses; a whole folder (with relative paths) when
 * `folder` is set. `accept` limits the choice (".png,.jpg"). Empty when cancelled.
 */
export function chooseFiles(folder = false, accept?: string, multiple = true): Promise<File[]> {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.multiple = multiple;
		if (folder) input.webkitdirectory = true;
		if (accept) input.accept = accept;
		input.style.display = 'none';
		const done = (files: File[]) => {
			input.remove();
			resolve(files);
		};
		input.addEventListener('change', () => done([...(input.files ?? [])]));
		input.addEventListener('cancel', () => done([]));
		document.body.append(input);
		input.click();
	});
}

/** A free "name", "name 2"... in `parent`. */
async function freeName(parent: string, name: string): Promise<string> {
	for (let i = 1; ; i++) {
		const candidate = i === 1 ? name : `${name} ${i}`;
		if (!(await statPath(join(parent, candidate)).catch(() => null))) return candidate;
	}
}

/**
 * Writes a chosen folder's files into `parent`, under a free name of the
 * folder. Returns the folder written, or undefined when nothing was chosen.
 */
export async function writeFolderUpload(files: File[], parent: string, progress?: (done: number, total: number) => void): Promise<string | undefined> {
	const top = files[0]?.webkitRelativePath.split('/')[0];
	if (!top) return undefined;
	const target = join(parent, await freeName(parent, top));
	let done = 0;
	for (const file of files) {
		const rest = file.webkitRelativePath.split('/').slice(1).join('/');
		await writeBytes(join(target, rest), new Uint8Array(await file.arrayBuffer()));
		progress?.(++done, files.length);
	}
	return target;
}

/** Saves a file to the device through the browser's downloads. */
export async function downloadFile(path: string): Promise<void> {
	const blob = new Blob([await readBytes(path)]);
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = basename(path);
	link.style.display = 'none';
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
