/** Automations: steps for many files, as a small JSON file, and the plan of what a run makes. */
import { t } from '#lib/i18n/index.ts';
import { DEFAULT_RULE, planNames, type RenameRule } from '#lib/modules/file-tools/rename.ts';
import { basename, dirname, extname, join } from '#lib/core/paths/paths.ts';

export type Step =
	/** Leaves out files whose name does not match, such as `*.png, *.jpg`. */
	| { type: 'only'; match: string }
	/** Makes pictures fit in a size; smaller ones stay as they are. 0: no limit. */
	| { type: 'resize'; width: number; height: number }
	| { type: 'convert'; to: string; quality: number }
	| { type: 'rename'; pattern: string; find: string; replace: string; letters: RenameRule['letters']; start: number };

export interface Automation {
	steps: Step[];
	/** Where results go: a path from each file's own folder, or a whole path. `{type}`, `{year}`, `{month}`, `{folder}` are filled in. */
	folder: string;
	originals: 'keep' | 'trash';
}

export const STEP_NAMES: Record<Step['type'], string> = { only: 'Only These Files', resize: 'Resize Pictures', convert: 'Convert', rename: 'Rename' };

export const newStep = (type: Step['type']): Step => {
	switch (type) {
		case 'only':
			return { type, match: '*.jpg, *.png' };
		case 'resize':
			return { type, width: 1920, height: 1920 };
		case 'convert':
			return { type, to: 'webp', quality: 85 };
		case 'rename':
			return { type, pattern: '{name}-{n:3}', find: '', replace: '', letters: 'keep', start: 1 };
	}
};

export const EMPTY_AUTOMATION: Automation = { steps: [], folder: 'output', originals: 'keep' };

const isAbsolute = (path: string) => /^([a-z]:[\\/]|[\\/])/i.test(path);
const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback);

function readStep(value: unknown): Step {
	const s = (value ?? {}) as Record<string, unknown>;
	switch (s.type) {
		case 'only':
			return { type: 'only', match: text(s.match) };
		case 'resize':
			return { type: 'resize', width: whole(s.width, 0, 30_000, 0), height: whole(s.height, 0, 30_000, 0) };
		case 'convert':
			return { type: 'convert', to: text(s.to).toLowerCase().replace(/^\./, ''), quality: whole(s.quality, 1, 100, 85) };
		case 'rename':
			return {
				type: 'rename',
				pattern: text(s.pattern, '{name}'),
				find: text(s.find),
				replace: text(s.replace),
				letters: s.letters === 'lower' || s.letters === 'upper' || s.letters === 'title' ? s.letters : 'keep',
				start: whole(s.start, 0, 1_000_000_000, 1)
			};
	}
	// Skipping a step would give other results than the file asks for.
	throw new Error(`This version of CreaCore does not know the step "${String(s.type)}"`);
}

/** Reads an automation file; an empty one has no steps yet. */
export function parseAutomation(source: string): Automation {
	if (!source.trim()) return structuredClone(EMPTY_AUTOMATION);
	const value = JSON.parse(source) as Record<string, unknown> | null;
	if (!value || typeof value !== 'object' || !Array.isArray(value.steps)) throw new Error('This is not an automation: it has no steps');
	return { steps: value.steps.map(readStep), folder: text(value.folder, EMPTY_AUTOMATION.folder), originals: value.originals === 'trash' ? 'trash' : 'keep' };
}

export const writeAutomation = (automation: Automation) => `${JSON.stringify({ automation: 1, ...automation }, null, '\t')}\n`;

/** Picture types that can be written here; other conversions need the converter. */
export const PICTURE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
/** Picture types that can be read here. */
const READABLE = new Set(['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'ico', 'svg']);
export const isPicture = (path: string) => READABLE.has(extname(path).toLowerCase());

/** What happens to one file. */
export interface Job {
	from: string;
	to: string;
	/** Fits the picture in this size (0: no limit). */
	resize?: { width: number; height: number };
	/** Written again as this type. Without it and `resize` the file is copied as it is. */
	convert?: { to: string; quality: number };
	error?: string;
}
export interface Plan {
	jobs: Job[];
	/** Files the "only" steps leave out. */
	skipped: string[];
}
export interface Input {
	path: string;
	modified?: number;
}

/** `*.png, photo?.jpg`: any of these, whatever their letters. */
export function nameMatcher(match: string): (name: string) => boolean {
	const patterns = match
		.split(',')
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'iu'));
	return (name) => !patterns.length || patterns.some((p) => p.test(name));
}

/** The folder a result goes to. */
function targetFolder(folder: string, input: Input, ext: string): string {
	const own = dirname(input.path);
	const date = new Date(input.modified ?? 0);
	const values: Record<string, string> = { type: ext.toLowerCase() || 'other', folder: basename(own), year: input.modified ? String(date.getFullYear()) : 'undated', month: input.modified ? String(date.getMonth() + 1).padStart(2, '0') : 'undated' };
	const filled = folder.trim().replace(/\{(type|folder|year|month)\}/g, (_, key: string) => values[key]!);
	if (isAbsolute(filled)) return filled;
	const parts = filled.split(/[\\/]+/).filter((p) => p && p !== '.');
	return parts.reduce((at, part) => (part === '..' ? dirname(at) : join(at, part)), own);
}

/**
 * What a run makes of each file. `taken` tells which paths exist: a result
 * never replaces a file but gets a number behind its name.
 */
export function planRun(automation: Automation, inputs: readonly Input[], taken: (path: string) => boolean = () => false): Plan {
	const skipped: string[] = [];
	const jobs: Job[] = [];
	const used = new Set<string>();
	let index = 0;
	for (const input of inputs) {
		const name = basename(input.path);
		// As it is written: `extname` gives lower case.
		let ext = extname(name) && name.slice(name.lastIndexOf('.') + 1);
		let stem = ext ? name.slice(0, -ext.length - 1) : name;
		const job: Job = { from: input.path, to: '' };
		let left = false;
		for (const step of automation.steps) {
			if (step.type === 'only') {
				if (!nameMatcher(step.match)(ext ? `${stem}.${ext}` : stem)) left = true;
			} else if (step.type === 'resize') {
				if (!isPicture(name)) job.error ??= 'Only pictures can be resized';
				// Two of these: the smaller of each side counts.
				const least = (a = 0, b = 0) => (a && b ? Math.min(a, b) : a || b);
				job.resize = { width: least(job.resize?.width, step.width), height: least(job.resize?.height, step.height) };
			} else if (step.type === 'convert') {
				if (!step.to) job.error ??= 'The Convert step has no type';
				else if (step.to !== ext.toLowerCase() || (PICTURE_TYPES[step.to] && step.to !== 'png')) job.convert = { to: step.to, quality: step.quality };
				if (step.to && step.to !== ext.toLowerCase()) ext = step.to;
			} else {
				const rule: RenameRule = { ...DEFAULT_RULE, ...step, start: step.start + index };
				const planned = planNames([{ dir: `${dirname(input.path)}/`, name: `${stem}.x`, modified: input.modified }], rule, new Map())[0]!;
				if (planned.error) job.error ??= planned.error;
				stem = planned.name.slice(0, -2);
			}
			if (left) break;
		}
		if (left) {
			skipped.push(input.path);
			continue;
		}
		index++;
		if (job.resize && !job.resize.width && !job.resize.height) job.resize = undefined;
		if (job.resize && !job.convert && !PICTURE_TYPES[ext.toLowerCase()]) job.error ??= t(`A ${ext.toUpperCase()} cannot be written here. Add a Convert step`);
		const folder = targetFolder(automation.folder, input, ext);
		// With its original gone, a file may keep its own place.
		const free = (path: string) => !used.has(path.toLowerCase()) && (path === input.path ? automation.originals === 'trash' : !taken(path));
		for (let n = 1; ; n++) {
			job.to = join(folder, `${stem}${n > 1 ? ` ${n}` : ''}${ext ? `.${ext}` : ''}`);
			if (free(job.to)) break;
		}
		used.add(job.to.toLowerCase());
		jobs.push(job);
	}
	return { jobs, skipped };
}
