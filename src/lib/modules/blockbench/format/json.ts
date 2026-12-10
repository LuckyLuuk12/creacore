/**
 * JSON as model files are usually written: indented with tabs, with short
 * arrays of numbers or strings kept on one line (`"from": [0, 0, 0]`).
 */
export function stringify(value: unknown): string {
	return JSON.stringify(value, null, '\t').replace(/\[\s*((?:-?[\d.e+-]+|"[^"\n]*"|true|false|null)(?:,\s*(?:-?[\d.e+-]+|"[^"\n]*"|true|false|null))*)\s*\]/g, (_, items: string) => `[${items.split(/,\s*/).join(', ')}]`);
}
