/** The columns of the board. Each stands for one character between the brackets of a task. */

export interface Column {
	/** What is between the brackets: " ", "/", "x". */
	status: string;
	name: string;
	color: string;
	/** Tasks in it are finished. */
	done?: boolean;
	/** Only its name is shown. */
	folded?: boolean;
}

/** All that is ready to use; the ones with `shown` make the first board. */
export const KNOWN: readonly (Column & { shown?: boolean })[] = [
	{ status: '<', name: 'Backlog', color: '#8b949e' },
	{ status: ' ', name: 'To Do', color: '#3fb950', shown: true },
	{ status: '/', name: 'Doing', color: '#d9a33f', shown: true },
	{ status: '!', name: 'Blocked', color: '#e5534b' },
	{ status: 'r', name: 'Reviewing', color: '#4c8dff', shown: true },
	{ status: 'x', name: 'Done', color: '#a371f7', done: true, shown: true },
	{ status: '-', name: 'Cancelled', color: '#6e7681', done: true }
];
export const COLORS = ['#8b949e', '#3fb950', '#2bb3a3', '#4c8dff', '#a371f7', '#db61a2', '#e5534b', '#e0823d', '#d9a33f'];

const plain = ({ status, name, color, done }: Column): Column => (done ? { status, name, color, done } : { status, name, color });
export const defaultColumns = (): Column[] => KNOWN.filter((c) => c.shown).map(plain);

/** Columns as saved in the settings; the first board when they make no sense. */
export function readColumns(raw: unknown): Column[] {
	const out: Column[] = [];
	for (const c of Array.isArray(raw) ? (raw as Partial<Column>[]) : []) {
		const status = typeof c?.status === 'string' && [...c.status].length === 1 && !/[\]\r\n\t]/.test(c.status) ? c.status.replace('X', 'x') : undefined;
		if (!status || out.some((o) => o.status === status)) continue;
		const known = KNOWN.find((k) => k.status === status);
		out.push({
			status,
			name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 60) : (known?.name ?? `[${status}]`),
			color: typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : (known?.color ?? '#8b949e'),
			...(c.done === true || status === 'x' ? { done: true } : {}),
			...(c.folded === true ? { folded: true } : {})
		});
	}
	return out.length ? out : defaultColumns();
}

export const sameStatus = (a: string, b: string) => a.replace('X', 'x') === b.replace('X', 'x');
export const isDone = (status: string, columns: readonly Column[]) => /[xX-]/.test(status) || !!columns.find((c) => sameStatus(c.status, status))?.done;

/** The column of a status, also one that is not on the board. */
export function columnOf(status: string, columns: readonly Column[]): Column {
	return columns.find((c) => sameStatus(c.status, status)) ?? KNOWN.find((c) => sameStatus(c.status, status)) ?? { status, name: `[${status}]`, color: '#8b949e' };
}

/** A character for a column of one's own that nothing uses yet. */
export function freeStatus(name: string, columns: readonly Column[]): string {
	const taken = (s: string) => columns.some((c) => sameStatus(c.status, s)) || KNOWN.some((c) => sameStatus(c.status, s));
	return [...name.toLowerCase().replace(/[^a-z0-9]/g, ''), ...'abcdefghijklmnopqrstuvwyz0123456789'].find((s) => !taken(s)) ?? '~';
}

/** A color for a tag that is always the same. */
export function tagHue(tag: string): number {
	let hash = 7;
	for (const c of tag) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
	return (hash * 137) % 360;
}
