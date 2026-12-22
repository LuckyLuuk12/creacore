/** Conflict markers in a file that git could not merge, as pieces of the text. */

export interface TextPiece {
	kind: 'text';
	/** Zero-based first line. */
	line: number;
	lines: string[];
}
export interface ConflictPiece {
	kind: 'conflict';
	line: number;
	/** Lines it takes in the file, markers included. */
	length: number;
	ours: string[];
	theirs: string[];
	/** The text before both changes, with `merge.conflictStyle` diff3 or zdiff3. */
	base?: string[];
	oursName: string;
	theirsName: string;
}
export type Piece = TextPiece | ConflictPiece;

export function parseConflicts(text: string): Piece[] {
	const lines = text.split('\n');
	const pieces: Piece[] = [];
	let plain: TextPiece = { kind: 'text', line: 0, lines: [] };
	const flush = (next: number) => {
		if (plain.lines.length) pieces.push(plain);
		plain = { kind: 'text', line: next, lines: [] };
	};
	const clean = (l: string) => l.replace(/\r$/, '');
	for (let i = 0; i < lines.length; i++) {
		const start = /^<{7}(?: (.*))?$/.exec(clean(lines[i]!));
		if (start) {
			let base = -1;
			let middle = -1;
			let end = -1;
			for (let j = i + 1; j < lines.length; j++) {
				const l = clean(lines[j]!);
				if (/^<{7}( |$)/.test(l)) break;
				if (middle < 0 && base < 0 && /^\|{7}( |$)/.test(l)) base = j;
				else if (middle < 0 && /^={7}$/.test(l)) middle = j;
				else if (middle >= 0 && /^>{7}( |$)/.test(l)) {
					end = j;
					break;
				}
			}
			if (end > 0) {
				flush(end + 1);
				pieces.push({
					kind: 'conflict',
					line: i,
					length: end - i + 1,
					ours: lines.slice(i + 1, base > 0 ? base : middle),
					base: base > 0 ? lines.slice(base + 1, middle) : undefined,
					theirs: lines.slice(middle + 1, end),
					oursName: start[1] || 'Ours',
					theirsName: clean(lines[end]!).slice(8) || 'Theirs'
				});
				i = end;
				continue;
			}
		}
		plain.lines.push(lines[i]!);
	}
	flush(lines.length);
	return pieces;
}

/** The text with one conflict replaced by `lines`. */
export function resolveConflict(text: string, conflict: ConflictPiece, lines: readonly string[]): string {
	const all = text.split('\n');
	all.splice(conflict.line, conflict.length, ...lines);
	return all.join('\n');
}
