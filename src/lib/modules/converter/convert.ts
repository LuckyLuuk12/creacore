import type { Application } from '#lib/app/application.svelte.ts';
import { converter, deletePaths, nativeErrorMessage, statPath, type ConvertFormat, type ConvertStep } from '#lib/app/native-project.ts';
import { basename, dirname, extname, join, stem } from '#lib/core/paths/paths.ts';

let formatsCache: Promise<ConvertFormat[]> | undefined;

/** All formats the converter knows, cached for the session. */
export function knownFormats(): Promise<ConvertFormat[]> {
	formatsCache ??= converter
		.catalog()
		.then((c) => c.formats)
		.catch(() => {
			formatsCache = undefined;
			return [];
		});
	return formatsCache;
}

export function resetFormats(): void {
	formatsCache = undefined;
}

export async function formatOf(path: string): Promise<ConvertFormat | undefined> {
	const ext = extname(path);
	if (!ext) return undefined;
	return (await knownFormats()).find((f) => f.extensions.includes(ext));
}

/** Short description of a conversion path, such as "with ffmpeg" or "PNG > PDF with ImageMagick, pandoc". */
export function describeSteps(steps: ConvertStep[]): string {
	const tools = [...new Set(steps.map((s) => s.handlerLabel))].join(', ');
	if (steps.length <= 1) return `with ${tools}`;
	const chain = [steps[0]!.from, ...steps.map((s) => s.to)].join(' > ');
	return `${chain} with ${tools}`;
}

/** `name.ext` next to `source`, or `name (2).ext` and so on when taken. */
export async function freeTarget(source: string, ext: string): Promise<string> {
	const folder = dirname(source);
	const name = stem(source);
	for (let n = 1; ; n++) {
		const candidate = join(folder, `${name}${n > 1 ? ` (${n})` : ''}.${ext}`);
		if (!(await statPath(candidate))) return candidate;
	}
}

/** Converts with a progress notification. Throws with a readable message on failure. */
export async function runConversion(app: Application, source: string, target: string): Promise<string> {
	return app.notifications.withProgress({ title: `Converting ${basename(source)} to ${basename(target)}`, source: 'Converter' }, async () => {
		try {
			const result = await converter.convert(source, target, false);
			app.project.notifyChanged([dirname(target)]);
			return result.output;
		} catch (error) {
			throw new Error(nativeErrorMessage(error));
		}
	});
}

/**
 * Rename participant: a rename that changes the extension to another
 * known format converts the file. When that is impossible or fails, the
 * user decides whether to rename without converting.
 */
export async function convertOnRename(app: Application, from: string, to: string): Promise<'handled' | 'continue' | 'cancel'> {
	if (!app.settings.get('converter.convertOnRename') || !converter.available()) return 'continue';
	const fromExt = extname(from).toLowerCase();
	const toExt = extname(to).toLowerCase();
	if (!toExt || fromExt === toExt) return 'continue';
	const entry = await statPath(from);
	if (!entry || entry.isDir) return 'continue';
	const [source, target] = await Promise.all([formatOf(from), formatOf(to)]);
	// Not a conversion we know about (for example .ts to .js): a plain rename.
	if (!target || source?.id === target.id) return 'continue';
	if (await statPath(to)) return 'continue'; // the rename reports that the name is taken

	let reason: string;
	if (!source) {
		reason = `The converter does not know the format of "${basename(from)}".`;
	} else {
		const route = (await converter.targets(from)).find((t) => t.format.id === target.id);
		if (!route) {
			reason = `There is no way to convert ${source.label} to ${target.label} with the installed tools. Run "Converter: Show Conversion Tools" to see what can be added.`;
		} else {
			try {
				await runConversion(app, from, to);
				if (!app.settings.get('converter.keepOriginal')) await deletePaths([from], false);
				app.notifications.success(`Converted to ${target.label}`, `${basename(to)} (${describeSteps(route.steps)})`);
				return 'handled';
			} catch (error) {
				reason = error instanceof Error ? error.message : String(error);
			}
		}
	}

	const choice = await app.dialogs.confirm({
		title: `Could not convert "${basename(from)}" to ${target.label}`,
		message: `${reason}\n\nRename the file without converting it? Its content stays ${source?.label ?? 'as it is'}, so apps may not open it as ${target.label}.`,
		buttons: [
			{ id: 'rename', label: 'Rename Without Converting', kind: 'primary' },
			{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
		],
		cancelId: 'cancel'
	});
	return choice === 'rename' ? 'continue' : 'cancel';
}
