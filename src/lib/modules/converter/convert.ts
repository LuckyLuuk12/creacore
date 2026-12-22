import type { Application } from '#lib/app/application.svelte.ts';
import { OperationCancelledError } from '#lib/core/notifications/notification-service.ts';
import {
	converter,
	createPath,
	deletePaths,
	nativeErrorMessage,
	readBytes,
	readHead,
	statPath,
	writeBytes,
	type ConvertFormat,
	type ConvertStep
} from '#lib/app/native-project.ts';
import { basename, dirname, extname, join, stem } from '#lib/core/paths/paths.ts';
import { webConvert, webFormats, webTargets, type WebFormat } from './p2r3/client';

/**
 * Conversion goes through p2r3/convert ("Convert to it!", see p2r3/client.ts)
 * first. The native converter (installed programs such as FFmpeg and
 * LibreOffice, see docs/decisions/0016) is the fallback when the setting
 * allows it: for formats p2r3/convert does not know and when its route
 * fails (FFmpeg, for one, cannot run inside the app's webview).
 */

/** A format a file can be converted to, by p2r3/convert, the installed programs, or both. */
export interface Target {
	key: string;
	label: string;
	extension: string;
	category: string;
	/** p2r3/convert: format id and cost of the cheapest route. */
	web?: { format: WebFormat; cost: number };
	/** The native converter's route. */
	native?: { format: ConvertFormat; steps: ConvertStep[] };
}

export interface ConversionResult {
	/** Files written: one, or several in a new folder. */
	outputs: string[];
	/** Readable route, such as "PNG > JPEG with ImageMagick". */
	via: string;
}

const nativeEnabled = (app: Application) => converter.available() && app.settings.get('converter.useNativeTools') !== false;

let nativeFormatsCache: Promise<ConvertFormat[]> | undefined;

/** Formats the native converter knows, cached for the session. */
function nativeFormats(): Promise<ConvertFormat[]> {
	if (!converter.available()) return Promise.resolve([]);
	nativeFormatsCache ??= converter
		.catalog()
		.then((c) => c.formats)
		.catch(() => {
			nativeFormatsCache = undefined;
			return [];
		});
	return nativeFormatsCache;
}

export function resetFormats(): void {
	nativeFormatsCache = undefined;
}

const category = (format: WebFormat) => capitalize(format.categories[0] ?? 'other');
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The p2r3/convert format a file name most likely is: one with this
 * extension that tools can read (or write), preferring the plain format
 * named after the extension or the MIME type (PNG over APNG for `.png`,
 * Markdown over CommonMark for `.md`).
 */
export async function webFormatOf(path: string, direction: 'from' | 'to'): Promise<WebFormat | undefined> {
	const ext = extname(path).toLowerCase();
	if (!ext) return undefined;
	let formats: WebFormat[];
	try {
		formats = (await webFormats()).filter((f) => f[direction] && f.extension.toLowerCase() === ext);
	} catch {
		return undefined;
	}
	return (
		formats.find((f) => f.format.toLowerCase() === ext) ??
		formats.find((f) => f.format.toLowerCase() === f.mime.split('/')[1]?.toLowerCase()) ??
		formats[0]
	);
}

/** Categories whose files can be plain text. */
const TEXTUAL = new Set(['text', 'code', 'data', 'document', 'vector', 'spreadsheet', 'presentation', 'model', 'database']);

/** Whether the first bytes of a file look like text: no NUL bytes, valid UTF-8. */
async function looksLikeText(path: string): Promise<boolean> {
	try {
		const head = await readHead(path, 4096);
		if (head.includes(0)) return false;
		new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.max(0, head.length - 4)));
		return true;
	} catch {
		return false;
	}
}

/**
 * The p2r3/convert format of an existing file. A text file whose extension
 * names a binary format (TypeScript `.ts` is also MPEG-TS video) has none.
 */
export async function sourceFormatOf(path: string): Promise<WebFormat | undefined> {
	const format = await webFormatOf(path, 'from');
	if (!format || format.categories.some((c) => TEXTUAL.has(c))) return format;
	return (await looksLikeText(path)) ? undefined : format;
}

async function nativeFormatOf(path: string): Promise<ConvertFormat | undefined> {
	const ext = extname(path).toLowerCase();
	if (!ext) return undefined;
	return (await nativeFormats()).find((f) => f.extensions.includes(ext));
}

/** Label of the format of `path`, if either converter knows it. */
export async function formatLabel(path: string): Promise<string | undefined> {
	return (await sourceFormatOf(path))?.name ?? (await nativeFormatOf(path))?.label;
}

/** Short description of a native route, such as "with ffmpeg" or "PNG > PDF with ImageMagick, pandoc". */
export function describeSteps(steps: ConvertStep[]): string {
	const tools = [...new Set(steps.map((s) => s.handlerLabel))].join(', ');
	if (steps.length <= 1) return `with ${tools}`;
	const chain = [steps[0]!.from, ...steps.map((s) => s.to)].join(' > ');
	return `${chain} with ${tools}`;
}

/** What a target's route will use, for the quick pick. */
export function describeTarget(target: Target): string {
	if (target.web) return target.native ? `with convert.to.it, or ${describeSteps(target.native.steps).replace(/^with /, '')}` : 'with convert.to.it';
	return target.native ? describeSteps(target.native.steps) : '';
}

/** Every format `source` converts to, best known routes first within each category. */
export async function listTargets(app: Application, source: string): Promise<Target[]> {
	const targets = new Map<string, Target>();
	const errors: unknown[] = [];

	const from = await sourceFormatOf(source).catch(() => undefined);
	if (from) {
		try {
			const formats = new Map((await webFormats()).map((f) => [f.id, f]));
			for (const { id, cost } of await webTargets(from.id)) {
				const format = formats.get(id);
				if (!format) continue;
				targets.set(`web:${id}`, { key: `web:${id}`, label: format.name, extension: format.extension, category: category(format), web: { format, cost } });
			}
		} catch (error) {
			errors.push(error);
		}
	}

	if (nativeEnabled(app)) {
		try {
			for (const route of await converter.targets(source)) {
				const ext = route.format.extensions[0]!;
				// The same file type through p2r3/convert: keep the native route as its fallback.
				const web = [...targets.values()].find((t) => t.web && t.extension.toLowerCase() === ext && t.web.format.format.toLowerCase() === ext) ??
					[...targets.values()].find((t) => t.web && t.extension.toLowerCase() === ext && !t.native);
				if (web) web.native = route;
				else targets.set(`native:${route.format.id}`, { key: `native:${route.format.id}`, label: route.format.label, extension: ext, category: route.format.category, native: route });
			}
		} catch (error) {
			errors.push(error);
		}
	}

	if (!targets.size && errors.length) throw errors[0];
	return [...targets.values()].sort((a, b) => a.category.localeCompare(b.category) || (a.web?.cost ?? 1e9) - (b.web?.cost ?? 1e9) || a.label.localeCompare(b.label));
}

/** The target for converting `from` into the type `to`'s extension names, if any route exists. */
export async function targetFor(app: Application, from: string, to: string): Promise<Target | undefined> {
	const ext = extname(to).toLowerCase();
	const targets = await listTargets(app, from);
	const wanted = await webFormatOf(to, 'to');
	return (
		(wanted && targets.find((t) => t.web?.format.id === wanted.id)) ??
		targets.find((t) => t.extension.toLowerCase() === ext && t.web?.format.format.toLowerCase() === ext) ??
		targets.find((t) => t.extension.toLowerCase() === ext)
	);
}

/** `name.ext` next to `source`, or `name (2).ext` and so on when taken. */
export async function freeTarget(source: string, ext: string): Promise<string> {
	const folder = dirname(source);
	const name = stem(basename(source));
	for (let n = 1; ; n++) {
		const candidate = join(folder, `${name}${n > 1 ? ` (${n})` : ''}${ext ? `.${ext}` : ''}`);
		if (!(await statPath(candidate))) return candidate;
	}
}

async function ensureFolder(path: string): Promise<void> {
	if (await statPath(path)) return;
	await ensureFolder(dirname(path));
	await createPath(path, true);
}

/** Writes p2r3/convert's output: one file at `target`, several in a new folder named after it. */
async function writeOutputs(target: string, files: { name: string; path?: string; bytes: Uint8Array }[]): Promise<string[]> {
	if (files.length === 1) {
		await writeBytes(target, files[0]!.bytes);
		return [target];
	}
	const folder = await freeTarget(target, '');
	await createPath(folder, true);
	const written: string[] = [];
	for (const file of files) {
		const dir = file.path ? join(folder, ...file.path.split('/').filter((p) => p && p !== '..' && p !== '.')) : folder;
		if (dir !== folder) await ensureFolder(dir);
		const path = join(dir, basename(file.name.replace(/\\/g, '/')) || `file ${written.length + 1}`);
		await writeBytes(path, file.bytes);
		written.push(path);
	}
	return written;
}

async function convertWeb(source: string, target: string, format: WebFormat, signal: AbortSignal): Promise<ConversionResult> {
	const from = await sourceFormatOf(source);
	if (!from) throw new Error(`convert.to.it does not know the format of "${basename(source)}".`);
	const bytes = await readBytes(source);
	const result = await webConvert(basename(source), bytes, from.id, format.id, signal);
	const outputs = await writeOutputs(target, result.files);
	const chain = result.path.map((n) => n.format.toUpperCase()).join(' > ');
	const tools = [...new Set(result.path.slice(1).map((n) => n.handler))].join(', ');
	return { outputs, via: `${chain} with ${tools}` };
}

async function convertNative(source: string, target: string, steps: ConvertStep[]): Promise<ConversionResult> {
	try {
		const result = await converter.convert(source, target, false);
		return { outputs: [result.output], via: describeSteps(result.steps.length ? result.steps : steps) };
	} catch (error) {
		throw new Error(nativeErrorMessage(error));
	}
}

/**
 * Converts `source` to `target` (a path). Tries p2r3/convert first and the
 * native converter when that fails. Throws with a readable message on failure.
 */
export async function convertFile(app: Application, source: string, target: string, route: Target, signal: AbortSignal): Promise<ConversionResult> {
	let result: ConversionResult;
	if (route.web) {
		try {
			result = await convertWeb(source, target, route.web.format, signal);
		} catch (error) {
			if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw new OperationCancelledError();
			if (!route.native || !nativeEnabled(app)) throw error;
			app.log.warn(`convert.to.it failed, trying the installed programs: ${error instanceof Error ? error.message : String(error)}`);
			result = await convertNative(source, target, route.native.steps);
		}
	} else if (route.native) {
		result = await convertNative(source, target, route.native.steps);
	} else {
		throw new Error('There is no way to make this conversion.');
	}
	app.project.notifyChanged([dirname(target)]);
	return result;
}

/** {@link convertFile} with a progress notification that can be cancelled. */
export async function runConversion(app: Application, source: string, target: string, route: Target): Promise<ConversionResult> {
	return app.notifications.withProgress(
		{ title: `Converting ${basename(source)} to ${basename(target)}`, source: 'Converter', cancellable: !!route.web },
		(_progress, signal) => convertFile(app, source, target, route, signal)
	);
}

/**
 * Rename participant: a rename that changes the extension to another
 * known format converts the file. When that is impossible or fails, the
 * user decides whether to rename without converting.
 */
export async function convertOnRename(app: Application, from: string, to: string): Promise<'handled' | 'continue' | 'cancel'> {
	if (!app.settings.get('converter.convertOnRename')) return 'continue';
	const fromExt = extname(from).toLowerCase();
	const toExt = extname(to).toLowerCase();
	if (!toExt || fromExt === toExt) return 'continue';
	const entry = await statPath(from);
	if (!entry || entry.isDir) return 'continue';
	const targetLabel = (await webFormatOf(to, 'to'))?.name ?? (await nativeFormatOf(to))?.label;
	// Not a conversion we know about (for example .ts to .js): a plain rename.
	if (!targetLabel) return 'continue';
	// A text file under a binary format's extension (such as TypeScript's .ts): a plain rename.
	if ((await webFormatOf(from, 'from')) && !(await sourceFormatOf(from))) return 'continue';
	const sourceLabel = await formatLabel(from);
	if (await statPath(to)) return 'continue'; // the rename reports that the name is taken

	let reason: string;
	if (!sourceLabel) {
		reason = `The converter does not know the format of "${basename(from)}".`;
	} else {
		const route = await targetFor(app, from, to).catch(() => undefined);
		if (!route) {
			reason = `There is no way to convert ${sourceLabel} to ${targetLabel}.`;
		} else {
			try {
				const result = await runConversion(app, from, to, route);
				if (!app.settings.get('converter.keepOriginal')) await deletePaths([from], false);
				app.notifications.success(`Converted to ${targetLabel}`, `${result.outputs.length > 1 ? `${result.outputs.length} files` : basename(result.outputs[0]!)} (${result.via})`);
				return 'handled';
			} catch (error) {
				if (error instanceof OperationCancelledError) return 'cancel';
				reason = error instanceof Error ? error.message : String(error);
			}
		}
	}

	const choice = await app.dialogs.confirm({
		title: `Could not convert "${basename(from)}" to ${targetLabel}`,
		message: `${reason}\n\nRename the file without converting it? Its content stays ${sourceLabel ?? 'as it is'}, so apps may not open it as ${targetLabel}.`,
		buttons: [
			{ id: 'rename', label: 'Rename Without Converting', kind: 'primary' },
			{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
		],
		cancelId: 'cancel'
	});
	return choice === 'rename' ? 'continue' : 'cancel';
}
