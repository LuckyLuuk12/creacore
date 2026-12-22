/** `.http` files: requests separated by `###`, as VS Code's REST Client and JetBrains write them. */

export interface HttpRequest {
	name: string;
	/** Zero-based lines of the request in the file; `end` is not part of it. */
	line: number;
	start: number;
	end: number;
	method: string;
	url: string;
	headers: [string, string][];
	body?: string;
	/** `< file`: the body is the contents of this file. */
	bodyFile?: string;
	noRedirect: boolean;
}
export interface HttpFile {
	/** `@name = value` lines. */
	variables: Record<string, string>;
	requests: HttpRequest[];
}

const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|TRACE|CONNECT|PROPFIND|PROPPATCH|MKCOL|COPY|MOVE|LOCK|UNLOCK|REPORT|SEARCH|QUERY)\s+(.+)$/;

export function parseHttpFile(text: string): HttpFile {
	const lines = text.split(/\r?\n/);
	const file: HttpFile = { variables: {}, requests: [] };
	const starts = [-1, ...lines.flatMap((l, i) => (/^#{3,}/.test(l) ? [i] : []))];
	starts.forEach((start, i) => {
		const end = starts[i + 1] ?? lines.length;
		let name = start >= 0 ? lines[start]!.replace(/^#+\s*/, '').trim() : '';
		let noRedirect = false;
		let at = start + 1;
		for (; at < end; at++) {
			const line = lines[at]!.trim();
			const variable = /^@([\w.-]+)\s*=\s*(.*)$/.exec(line);
			if (variable) file.variables[variable[1]!] = variable[2]!;
			else if (/^(#|\/\/)/.test(line)) {
				const option = /^(?:#|\/\/)\s*@([\w-]+)\s*=?\s*(.*)$/.exec(line);
				if (option?.[1] === 'name') name = option[2]!.trim();
				if (option?.[1] === 'no-redirect') noRedirect = true;
			} else if (line) break;
		}
		if (at >= end) return;
		const line = at;
		const first = lines[at]!.trim().replace(/\s+HTTP\/[\d.]+$/, '');
		const match = METHOD.exec(first);
		if (!match && !/^(https?:\/\/|\{\{)/i.test(first)) return;
		let url = match ? match[2]!.trim() : first;
		// The address can go on over the next lines: "  ?a=b" and "  &c=d".
		while (at + 1 < end && /^\s*[?&]/.test(lines[at + 1]!)) url += lines[++at]!.trim();
		const headers: [string, string][] = [];
		for (at++; at < end && lines[at]!.trim(); at++) {
			const l = lines[at]!;
			if (/^\s*(#|\/\/)/.test(l)) continue;
			const colon = l.indexOf(':');
			if (colon > 0) headers.push([l.slice(0, colon).trim(), l.slice(colon + 1).trim()]);
		}
		// Response scripts and references of other tools end the body.
		const rest: string[] = [];
		for (at++; at < end; at++) {
			if (/^(>\s*\{%|>\s+\S+\.js|>>!?\s|<>\s)/.test(lines[at]!)) break;
			rest.push(lines[at]!);
		}
		const body = rest.join('\n').replace(/\s+$/, '');
		const fromFile = /^<\s+(\S.*)$/.exec(body);
		file.requests.push({
			name: name || `${match?.[1] ?? 'GET'} ${url}`,
			line,
			start: Math.max(0, start),
			end,
			method: match?.[1] ?? 'GET',
			url,
			headers,
			...(fromFile && !body.includes('\n') ? { bodyFile: fromFile[1]!.trim() } : body ? { body } : {}),
			noRedirect
		});
	});
	return file;
}

/** The request the cursor is in. */
export function requestAt(file: HttpFile, line: number): HttpRequest | undefined {
	return file.requests.find((r) => line >= r.start && line < r.end) ?? file.requests.at(-1);
}

/** An earlier answer, for `{{login.response.body.token}}`. */
export interface Answer {
	headers: [string, string][];
	text?: string;
}

/** Replaces `{{...}}`. Values can use other variables. Throws for one that is not known. */
export function fill(text: string, variables: Readonly<Record<string, string>>, answers: ReadonlyMap<string, Answer> = new Map(), depth = 0): string {
	return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name: string) => {
		if (depth > 10) throw new Error(`The variable ${name} refers to itself`);
		if (Object.hasOwn(variables, name)) return fill(variables[name]!, variables, answers, depth + 1);
		const [key, ...args] = name.split(/\s+/);
		if (key === '$guid' || key === '$uuid' || key === '$random.uuid') return crypto.randomUUID();
		if (key === '$timestamp') return String(Math.floor(Date.now() / 1000));
		if (key === '$isoTimestamp') return new Date().toISOString();
		if (key === '$randomInt') {
			const [min, max] = [Number(args[0] ?? 0), Number(args[1] ?? 1000)];
			return String(min + Math.floor(Math.random() * (max - min)));
		}
		const answer = /^([\w-]+)\.response\.(body|headers)\.?(.*)$/.exec(name);
		if (answer) {
			const found = answers.get(answer[1]!);
			if (!found) throw new Error(`Send "${answer[1]}" first: its answer is used here`);
			const value = answer[2] === 'headers' ? found.headers.find(([h]) => h.toLowerCase() === answer[3]!.toLowerCase())?.[1] : pick(found.text ?? '', answer[3]!);
			if (value === undefined) throw new Error(`The answer has no ${answer[3]}`);
			return value;
		}
		throw new Error(`The variable ${name} is not set`);
	});
}

function pick(text: string, path: string): string | undefined {
	const steps = path.replace(/^\$\.?/, '').split(/[.[\]]+/).filter(Boolean);
	if (!steps.length || path === '*') return text;
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	for (const s of steps) value = value !== null && typeof value === 'object' && Object.hasOwn(value, s) ? (value as Record<string, unknown>)[s] : undefined;
	return value === undefined ? undefined : typeof value === 'string' ? value : JSON.stringify(value);
}

/** The same request for a terminal (bash). */
export function toCurl(request: { method: string; url: string; headers: [string, string][]; body?: string }): string {
	const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
	return [`curl -X ${request.method} ${quote(request.url)}`, ...request.headers.map(([k, v]) => `-H ${quote(`${k}: ${v}`)}`), ...(request.body ? [`--data-raw ${quote(request.body)}`] : [])].join(' \\\n  ');
}

/** The named sets of variables in `http-client.env.json` (and its private twin, which wins). */
export function mergeEnvironments(...texts: (string | undefined)[]): Record<string, Record<string, string>> {
	// Without a prototype: a name like "__proto__" in the file is only a name.
	const out: Record<string, Record<string, string>> = Object.create(null);
	for (const text of texts) {
		if (!text) continue;
		for (const [name, values] of Object.entries(JSON.parse(text) as Record<string, unknown>)) {
			if (!values || typeof values !== 'object') continue;
			const set = (out[name] ??= Object.create(null) as Record<string, string>);
			for (const [k, v] of Object.entries(values)) if (typeof v !== 'object') set[k] = String(v);
		}
	}
	return out;
}
