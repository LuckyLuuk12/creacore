import { parse, stringify } from 'yaml';
import type { Application } from '#lib/app/application.svelte.ts';
import { openTextFile, saveTextFile } from '#lib/app/native.ts';
import type { ColorScheme, ThemeDefinition } from '#lib/core/theme/theme-service.ts';

/**
 * Theme file format (YAML; JSON is accepted too because it is valid YAML):
 *
 *   name: Midnight
 *   kind: dark            # base scheme: dark | light
 *   tokens:               # only the tokens that differ from the base
 *     accent: "#ff7a59"   # short name, or the full "--cc-accent"
 *     bg-app: "#101114"
 */
export interface ThemeFile {
	name: string;
	kind: ColorScheme;
	tokens: Record<string, string>;
}

export const THEME_FILE_FILTERS = [
	{ name: 'CreaCore Theme', extensions: ['yaml', 'yml', 'json'] },
	{ name: 'All Files', extensions: ['*'] }
];

export function serializeTheme(theme: ThemeDefinition): string {
	const tokens: Record<string, string> = {};
	for (const [name, value] of Object.entries(theme.tokens ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
		tokens[name.replace(/^--cc-/, '')] = value;
	}
	const file: ThemeFile = { name: theme.label, kind: theme.kind, tokens };
	return `# CreaCore theme\n${stringify(file, { lineWidth: 0 })}`;
}

/** Parses a theme file. Throws with a readable message when it is invalid. */
export function parseTheme(text: string): ThemeFile {
	let data: unknown;
	try {
		data = parse(text);
	} catch (error) {
		throw new Error(`The file is not valid YAML or JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!data || typeof data !== 'object') throw new Error('The file does not contain a theme.');
	const d = data as Record<string, unknown>;
	const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim() : typeof d.label === 'string' ? d.label : '';
	if (!name) throw new Error('The theme has no "name".');
	const kind = d.kind ?? d.base ?? 'dark';
	if (kind !== 'dark' && kind !== 'light') throw new Error('"kind" must be "dark" or "light".');
	const tokens: Record<string, string> = {};
	if (d.tokens !== undefined) {
		if (!d.tokens || typeof d.tokens !== 'object' || Array.isArray(d.tokens)) throw new Error('"tokens" must be a mapping of token names to values.');
		for (const [key, value] of Object.entries(d.tokens as Record<string, unknown>)) {
			if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`Token "${key}" must be a string.`);
			const name = key.startsWith('--') ? key : `--cc-${key}`;
			if (!/^--cc-[a-z0-9-]+$/.test(name)) throw new Error(`"${key}" is not a valid token name.`);
			tokens[name] = String(value);
		}
	}
	return { name, kind, tokens };
}

export async function importThemeFromFile(app: Application): Promise<ThemeDefinition | undefined> {
	const file = await openTextFile({ title: 'Import Theme', filters: THEME_FILE_FILTERS });
	if (!file) return undefined;
	let parsed: ThemeFile;
	try {
		parsed = parseTheme(file.text);
	} catch (error) {
		app.reportError(error, `Could not import "${file.name}"`);
		return undefined;
	}
	const known = new Set(app.theme.catalog().map((t) => t.name));
	const unknown = Object.keys(parsed.tokens).filter((name) => !known.has(name));
	const theme = app.theme.saveCustom({ label: parsed.name, kind: parsed.kind, tokens: parsed.tokens });
	app.settings.set('workbench.colorTheme', theme.id);
	app.notifications.success(
		`Imported theme "${theme.label}"`,
		unknown.length ? `Ignored unknown tokens: ${unknown.join(', ')}` : undefined
	);
	return theme;
}

export async function exportThemeToFile(app: Application, theme: ThemeDefinition): Promise<void> {
	const slug = theme.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
	const path = await saveTextFile({
		title: 'Export Theme',
		defaultName: `${slug}.theme.yaml`,
		filters: THEME_FILE_FILTERS,
		text: serializeTheme(theme)
	});
	if (path) app.notifications.success(`Exported theme "${theme.label}"`, path);
}
