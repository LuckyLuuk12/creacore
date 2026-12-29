/** Changing texts as a model asks for it. Pure functions. */

export interface Change {
	old: string;
	new: string;
	all?: boolean;
}

const lf = (text: string) => text.replace(/\r\n/g, '\n');

/** Line breaks as the text already has them. */
export const likeBefore = (before: string, after: string) => (before.includes('\r\n') ? lf(after).replace(/\n/g, '\r\n') : after);

/** Each `old` has to be there exactly once, so that nothing else changes than what was meant. */
export function applyChanges(before: string, changes: readonly Change[]): string {
	if (!changes.length) throw new Error('There are no changes.');
	let text = lf(before);
	changes.forEach((c, i) => {
		const old = lf(c.old);
		const nth = changes.length > 1 ? ` of change ${i + 1}` : '';
		if (!old) throw new Error(`The old text${nth} is empty. Use write_file for a new file.`);
		const count = text.split(old).length - 1;
		if (!count) throw new Error(`The old text${nth} is not in the file. Read the file again and copy it exactly, with its spaces and tabs. Nothing was changed.`);
		if (count > 1 && !c.all) throw new Error(`The old text${nth} is in the file ${count} times. Add lines around it, or set all to true. Nothing was changed.`);
		// Not `replace` with a text: "$&" in it would mean something.
		text = text.split(old).join(lf(c.new));
	});
	return likeBefore(before, text);
}

/** The part that differs, as one edit: lines and columns from 0, columns in the old text. */
export function smallestEdit(before: string, after: string): { range: [number, number, number, number]; newText: string } | undefined {
	const [a, b] = [lf(before), lf(after)];
	if (a === b) return undefined;
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let end = 0;
	while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
	const at = (offset: number): [number, number] => {
		const head = a.slice(0, offset);
		return [head.split('\n').length - 1, offset - (head.lastIndexOf('\n') + 1)];
	};
	return { range: [...at(start), ...at(a.length - end)], newText: b.slice(start, b.length - end) };
}

/** Lines `from` to `to` (from 1), with what they are of. */
export function linesOf(text: string, from: number | undefined, to: number | undefined, most: number): string {
	const lines = lf(text).split('\n');
	const first = Math.max(1, Math.floor(from ?? 1));
	const last = Math.min(lines.length, Math.floor(to ?? lines.length));
	if (first > lines.length) return `[The file has only ${lines.length} lines.]`;
	let size = 0;
	let end = first - 1;
	while (end < last && size + lines[end]!.length + 1 <= most) size += lines[end++]!.length + 1;
	if (end < first) return `[Line ${first} is too long to show: ${lines[first - 1]!.length} characters. It starts with:]\n${lines[first - 1]!.slice(0, most)}`;
	const shown = lines.slice(first - 1, end).join('\n');
	return first === 1 && end === lines.length ? shown : `[Lines ${first} to ${end} of ${lines.length}]\n${shown}`;
}
