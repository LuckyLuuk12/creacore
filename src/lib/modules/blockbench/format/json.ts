/**
 * JSON as model files are usually written: indented with tabs, with arrays
 * of numbers, texts and such kept on one line (`"from": [0, 0, 0]`).
 */
export function stringify(value: unknown): string {
	// First as plain data: without `undefined` and with `toJSON` applied.
	return write(JSON.parse(JSON.stringify(value)), '\n');
}

function write(value: unknown, line: string): string {
	if (typeof value !== 'object' || value === null) return JSON.stringify(value);
	const inner = `${line}\t`;
	if (Array.isArray(value)) {
		if (value.every((v) => typeof v !== 'object' || v === null)) return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
		return `[${value.map((v) => inner + write(v, inner)).join(',')}${line}]`;
	}
	const entries = Object.entries(value);
	return entries.length ? `{${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${write(v, inner)}`).join(',')}${line}}` : '{}';
}
