/** Text as programs print it to a terminal: colours, and lines that are written over. */

export interface AnsiRun {
	text: string;
	/** CSS for the run; empty for plain text. */
	style: string;
}

const COLOURS = ['#3b3b45', '#e0565b', '#4caf6a', '#d3a13b', '#4c8dff', '#c568d8', '#3fb3bd', '#c9c9d1', '#76768a', '#ff7b80', '#6fd58b', '#f0c661', '#7eb0ff', '#e08bf0', '#68d5de', '#ffffff'];

function indexed(n: number): string | undefined {
	if (!(n >= 0 && n < 256)) return undefined;
	if (n < 16) return COLOURS[n];
	if (n >= 232) return `rgb(${Array(3).fill(8 + (n - 232) * 10)})`;
	const part = (v: number) => (v ? 55 + v * 40 : 0);
	return `rgb(${part(Math.floor((n - 16) / 36))},${part(Math.floor((n - 16) / 6) % 6)},${part((n - 16) % 6)})`;
}

/** Removes everything a terminal would act on. */
// eslint-disable-next-line no-control-regex
export const plainText = (text: string): string => text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g, '');

/** A carriage return starts the line again, as progress bars do. */
export function overwritten(text: string): string {
	if (!/[\r\b]/.test(text)) return text;
	return text
		.replace(/\r+\n/g, '\n')
		.split('\n')
		.map((line) => {
			if (!/[\r\b]/.test(line)) return line;
			const parts = line.replace(/[^\b]\x08/g, '').split('\r');
			// Colours make the lengths differ from what is seen, so then the last one counts.
			if (line.includes('\x1b')) return parts.findLast((p) => p !== '') ?? '';
			return parts.reduce((shown, part) => part + shown.slice(part.length), '');
		})
		.join('\n');
}

export function ansiRuns(input: string): AnsiRun[] {
	const text = overwritten(input);
	if (!text.includes('\x1b')) return text ? [{ text, style: '' }] : [];
	const runs: AnsiRun[] = [];
	const state: { fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; under?: boolean; swap?: boolean } = {};
	const push = (part: string) => {
		const clean = plainText(part);
		if (!clean) return;
		const [fg, bg] = state.swap ? [state.bg ?? 'var(--cc-bg-editor)', state.fg ?? 'var(--cc-fg)'] : [state.fg, state.bg];
		const style = [fg && `color:${fg}`, bg && `background:${bg}`, state.bold && 'font-weight:600', state.dim && 'opacity:.7', state.italic && 'font-style:italic', state.under && 'text-decoration:underline'].filter(Boolean).join(';');
		const last = runs.at(-1);
		if (last?.style === style) last.text += clean;
		else runs.push({ text: clean, style });
	};
	let from = 0;
	// eslint-disable-next-line no-control-regex
	for (const m of text.matchAll(/\x1b\[([\d;:]*)m/g)) {
		push(text.slice(from, m.index));
		from = m.index + m[0].length;
		const codes = (m[1] || '0').split(/[;:]/).map(Number);
		for (let i = 0; i < codes.length; i++) {
			const c = codes[i]!;
			if (c === 0) for (const key of Object.keys(state)) delete state[key as keyof typeof state];
			else if (c === 1) state.bold = true;
			else if (c === 2) state.dim = true;
			else if (c === 3) state.italic = true;
			else if (c === 4) state.under = true;
			else if (c === 7) state.swap = true;
			else if (c === 22) state.bold = state.dim = undefined;
			else if (c === 23) state.italic = undefined;
			else if (c === 24) state.under = undefined;
			else if (c === 27) state.swap = undefined;
			else if (c >= 30 && c <= 37) state.fg = COLOURS[c - 30];
			else if (c >= 90 && c <= 97) state.fg = COLOURS[c - 82];
			else if (c >= 40 && c <= 47) state.bg = COLOURS[c - 40];
			else if (c >= 100 && c <= 107) state.bg = COLOURS[c - 92];
			else if (c === 39) state.fg = undefined;
			else if (c === 49) state.bg = undefined;
			else if (c === 38 || c === 48) {
				let colour: string | undefined;
				if (codes[i + 1] === 5) {
					colour = indexed(codes[i + 2]!);
					i += 2;
				} else if (codes[i + 1] === 2) {
					colour = `rgb(${codes.slice(i + 2, i + 5).map((n) => Math.min(255, n || 0))})`;
					i += 4;
				}
				state[c === 38 ? 'fg' : 'bg'] = colour;
			}
		}
	}
	push(text.slice(from));
	return runs;
}
