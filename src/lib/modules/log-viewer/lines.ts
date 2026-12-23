/** Finds the lines of a log, with how serious each is. */

/** Bytes that can grow at the end. */
export interface Source {
	size(): Promise<number>;
	read(at: number, length: number): Promise<Uint8Array>;
}

export const LEVELS = ['Other', 'Trace', 'Debug', 'Info', 'Warning', 'Error'] as const;
const NAMES: Record<string, number> = { trace: 1, verbose: 1, finest: 1, finer: 1, debug: 2, fine: 2, info: 3, notice: 3, information: 3, warn: 4, warning: 4, error: 5, err: 5, severe: 5, fatal: 5, critical: 5, crit: 5, emerg: 5, alert: 5, panic: 5 };
const LOUD = /\b(TRACE|VERBOSE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|SEVERE|FATAL|CRITICAL|CRIT|EMERG|ALERT|PANIC)\b/;
// In small letters only where a level stands: `[error]`, `level=error`, `"level":"error"`, `error:` at the start.
const QUIET = /(?:\blevel["']?\s*[=:]\s*["']?|\[|\|\s*|^\s*|:\d\d(?:[.,]\d+)?Z?\s+)(trace|verbose|finest|finer|fine|debug|info|information|notice|warn|warning|error|err|severe|fatal|critical|crit|emerg|alert|panic)(?=[\]"':|\s]|$)/i;

/** The level of a line; 0 when it does not say one. */
export function levelOf(line: string): number {
	const found = LOUD.exec(line)?.[1] ?? QUIET.exec(line)?.[1];
	return found ? NAMES[found.toLowerCase()]! : 0;
}
/** Lines that go on with the one before, such as those of a stack trace. */
const goesOn = (line: string): boolean => /^(\s|at |Caused by|\.\.\. |Traceback|[\w.$]+(Exception|Error)\b|\}|\))/.test(line);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export interface Stamp {
	/** `2026-01-31`; empty when the log only has times. */
	day: string;
	/** `14:05:09.123` */
	time: string;
}
/** When a line was written, as the log says it. */
export function stampOf(line: string): Stamp | undefined {
	const head = line.slice(0, 200);
	const iso = /(\d{4})[-/](\d\d)[-/](\d\d)[T ,]+(\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?)/.exec(head);
	if (iso) return { day: `${iso[1]}-${iso[2]}-${iso[3]}`, time: iso[4]!.replace(',', '.') };
	const web = /(\d\d)\/?([A-Z][a-z]{2})\/?(\d{4})[: ](\d\d:\d\d:\d\d(?:\.\d+)?)/.exec(head);
	if (web && MONTHS.includes(web[2]!.toLowerCase())) return { day: `${web[3]}-${String(MONTHS.indexOf(web[2]!.toLowerCase()) + 1).padStart(2, '0')}-${web[1]}`, time: web[4]! };
	const time = /(?:^|[[\s(])(\d\d:\d\d:\d\d(?:[.,]\d+)?)/.exec(head);
	return time ? { day: '', time: time[1]!.replace(',', '.') } : undefined;
}
/** What is typed for a time: `14:30`, `2026-01-31` or both. */
export function readStamp(text: string): Stamp | undefined {
	const m = /^\s*(\d{4}-\d\d-\d\d)?[T ]*(\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?)?\s*$/.exec(text);
	if (!m || (!m[1] && !m[2])) return undefined;
	return { day: m[1] ?? '', time: m[2] ? m[2].padStart(m[2].indexOf(':') === 1 ? m[2].length + 1 : 0, '0') : '' };
}
export function inRange(at: Stamp, from: Stamp | undefined, until: Stamp | undefined): boolean {
	const key = (s: Stamp, limit: Stamp) => (limit.day && at.day ? s.day + (limit.time ? ` ${s.time}` : '') : s.time);
	if (from && (from.time || at.day) && key(at, from) < key(from, from)) return false;
	// `until 14:30` takes in all of that minute.
	if (until && (until.time || at.day)) {
		const limit = key(until, until);
		if (key(at, until).slice(0, limit.length) > limit) return false;
	}
	return true;
}

export interface Filter {
	/** Which of `LEVELS` show. */
	levels: boolean[];
	test?: (line: string) => boolean;
	from?: Stamp;
	until?: Stamp;
}
export const isFilter = (f: Filter): boolean => !!f.test || !!f.from || !!f.until || f.levels.includes(false);

const CHUNK = 4 * 1024 * 1024;

export class LineIndex {
	count = 0;
	/** How far the file is read. */
	size = 0;
	#starts = new Float64Array(4096);
	#levels = new Uint8Array(4096);
	/** The last line has no end yet, so it can go on. */
	#open = false;
	#cache = new Map<number, string>();

	constructor(readonly source: Source) {}

	level(line: number): number {
		return this.#levels[line] ?? 0;
	}
	start(line: number): number {
		return line < this.count ? this.#starts[line]! : this.size;
	}
	#add(start: number, level: number): void {
		if (this.count === this.#starts.length) {
			const starts = new Float64Array(this.count * 2);
			starts.set(this.#starts);
			this.#starts = starts;
			const levels = new Uint8Array(this.count * 2);
			levels.set(this.#levels);
			this.#levels = levels;
		}
		this.#starts[this.count] = start;
		this.#levels[this.count++] = level;
	}
	/** Reads on from where it was. Returns false when the file was started again. */
	async update(progress?: (part: number) => void, signal?: AbortSignal): Promise<boolean> {
		const size = await this.source.size();
		const again = size < this.size;
		if (again) {
			this.count = this.size = 0;
			this.#open = false;
			this.#cache.clear();
		}
		// One letter for each byte, so that places in the text are those in the file.
		const decoder = new TextDecoder('latin1');
		while (this.size < size && !signal?.aborted) {
			if (this.#open) {
				this.size = this.#starts[--this.count]!;
				this.#cache.delete(this.count);
				this.#open = false;
			}
			const base = this.size;
			let bytes = await this.source.read(base, Math.min(CHUNK, size - base));
			if (signal?.aborted || !bytes.length) break;
			let end = bytes.lastIndexOf(10) + 1;
			// Without any line end in it, the chunk is one piece of a very long line.
			if (!end || base + bytes.length >= size) end = bytes.length;
			bytes = bytes.subarray(0, end);
			const text = decoder.decode(bytes);
			for (let at = 0; at < text.length; ) {
				const next = text.indexOf('\n', at);
				const line = text.slice(at, Math.min(at + 300, next < 0 ? text.length : next));
				this.#add(base + at, levelOf(line) || (this.count && goesOn(line) ? this.#levels[this.count - 1]! : 0));
				if (next < 0) {
					this.#open = base + end >= size;
					break;
				}
				at = next + 1;
			}
			this.size = base + end;
			progress?.(this.size / size);
		}
		return !again;
	}

	/** The text of a line when it is known; otherwise it is read, and `ready` called. */
	text(line: number, ready: () => void): string | undefined {
		const known = this.#cache.get(line);
		if (known === undefined && !this.#asked.has(line)) {
			this.#asked.add(line);
			this.#wanted ??= setTimeout(() => void this.#load(ready), 0);
		}
		return known;
	}
	#asked = new Set<number>();
	#wanted: ReturnType<typeof setTimeout> | undefined;
	async #load(ready: () => void): Promise<void> {
		this.#wanted = undefined;
		const lines = [...this.#asked].sort((a, b) => a - b);
		try {
			if (this.#cache.size > 20_000) this.#cache.clear();
			// Lines near each other in one go; when filtered they can be far apart.
			for (let i = 0; i < lines.length; ) {
				let j = i;
				while (j + 1 < lines.length && this.start(lines[j + 1]! + 1) - this.start(lines[i]!) < 256 * 1024) j++;
				const base = this.start(lines[i]!);
				const bytes = await this.source.read(base, Math.min(CHUNK, this.start(lines[j]! + 1) - base));
				for (; i <= j; i++) this.#cache.set(lines[i]!, decode(bytes, this.start(lines[i]!) - base, this.start(lines[i]! + 1) - base));
			}
		} catch {
			for (const line of lines) this.#cache.set(line, '');
		}
		for (const line of lines) this.#asked.delete(line);
		ready();
	}

	/** The lines from `first` on that pass, given in parts. */
	async filter(filter: Filter, first: number, found: (lines: number[], part: number) => void, signal: AbortSignal): Promise<void> {
		const { count } = this;
		const reads = !!(filter.test || filter.from || filter.until);
		// Lines without a time have that of the line before.
		let inside = !filter.from && !filter.until;
		for (let line = first; line < count && !signal.aborted; ) {
			const out: number[] = [];
			if (!reads) {
				for (const end = Math.min(count, line + 500_000); line < end; line++) if (filter.levels[this.#levels[line]!]) out.push(line);
				await new Promise((done) => setTimeout(done));
			} else {
				const base = this.start(line);
				let end = line + 1;
				while (end < count && this.start(end + 1) - base <= CHUNK) end++;
				const bytes = await this.source.read(base, Math.min(CHUNK, this.start(end) - base));
				for (; line < end; line++) {
					if (!filter.levels[this.#levels[line]!] && !filter.from && !filter.until) continue;
					const text = decode(bytes, this.start(line) - base, this.start(line + 1) - base);
					if (filter.from || filter.until) {
						const at = stampOf(text);
						if (at) inside = inRange(at, filter.from, filter.until);
					}
					if (inside && filter.levels[this.#levels[line]!] && (!filter.test || filter.test(text))) out.push(line);
				}
			}
			if (!signal.aborted) found(out, line / count);
		}
	}
	async textOf(lines: number[]): Promise<string[]> {
		const out: string[] = [];
		for (const line of lines) {
			const from = this.start(line);
			const bytes = await this.source.read(from, Math.min(CHUNK, this.start(line + 1) - from));
			out.push(decode(bytes, 0, bytes.length, Infinity));
		}
		return out;
	}
}

const utf8 = new TextDecoder();
function decode(bytes: Uint8Array, from: number, to: number, most = 20_000): string {
	const text = utf8.decode(bytes.subarray(from, Math.min(to, from + most)));
	return text.replace(/\r?\n$/, '');
}

/** Text that is kept as a whole: unpacked, or in another encoding. */
export function memorySource(bytes: Uint8Array): Source {
	return { size: async () => bytes.length, read: async (at, length) => bytes.subarray(at, at + length) };
}
