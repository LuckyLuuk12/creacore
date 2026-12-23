/** Reads saved messages (.eml): headers, the text, and the files in them. */

export interface Part {
	type: string;
	name?: string;
	/** Content-ID, by which the text refers to it. */
	id?: string;
	bytes: Uint8Array;
	/** Belongs in the text rather than beside it. */
	inline: boolean;
}
export interface Mail {
	headers: [name: string, value: string][];
	subject: string;
	from: string;
	to: string;
	cc: string;
	date?: Date;
	html?: string;
	text?: string;
	files: Part[];
}

const latin = (bytes: Uint8Array): string => {
	let out = '';
	for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return out;
};
const toBytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

function decode(bytes: Uint8Array, charset?: string): string {
	try {
		return new TextDecoder(charset?.trim() || 'utf-8', { fatal: !charset }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}
const quoted = (text: string): Uint8Array => toBytes(text.replace(/[ \t]+(?=\r?\n|$)/g, '').replace(/=\r?\n/g, '').replace(/=([\da-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
function base64(text: string): Uint8Array {
	const clean = text.replace(/[^A-Za-z\d+/]/g, '');
	return toBytes(atob(clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0))));
}

/** Words such as `=?utf-8?B?...?=` in a header, and plain UTF-8. */
export function decodeWords(value: string): string {
	const plain = /[\x80-\xff]/.test(value) ? decode(toBytes(value)) : value;
	return plain
		.replace(/(\?=)\s+(?==\?)/g, '$1')
		.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=)+/gi, (run) => {
			// A letter can be split over two words, so those in one charset are put together first.
			const parts: { charset: string; bytes: number[] }[] = [];
			for (const [, charset, kind, body] of run.matchAll(/=\?([^?\s*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)) {
				const bytes = kind!.toLowerCase() === 'b' ? base64(body!) : quoted(body!.replace(/_/g, ' '));
				const last = parts.at(-1);
				if (last?.charset === charset!.toLowerCase()) last.bytes.push(...bytes);
				else parts.push({ charset: charset!.toLowerCase(), bytes: [...bytes] });
			}
			return parts.map((p) => decode(Uint8Array.from(p.bytes), p.charset)).join('');
		});
}

/** A header such as `text/plain; charset="utf-8"`. */
export function parameters(value: string): { value: string; params: Record<string, string> } {
	const [first = '', ...rest] = value.match(/(?:"(?:\\.|[^"\\])*"|[^;"])+/g) ?? [];
	const raw: Record<string, string> = {};
	for (const part of rest) {
		const at = part.indexOf('=');
		if (at > 0) raw[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1');
	}
	const params: Record<string, string> = {};
	const pieces = new Map<string, [number, string, boolean][]>();
	for (const [key, v] of Object.entries(raw)) {
		// name*=utf-8''a%20b, and name*0*=, name*1= for long ones.
		const m = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec(key);
		if (!m || !key.includes('*')) params[key] = decodeWords(v);
		else pieces.set(m[1]!, [...(pieces.get(m[1]!) ?? []), [Number(m[2] ?? 0), v, !!m[3]]]);
	}
	for (const [name, list] of pieces) {
		list.sort((a, b) => a[0] - b[0]);
		let charset = 'utf-8';
		const bytes = list.flatMap(([n, v, coded], i) => {
			let body = v;
			if (i === 0 && coded && n === 0) {
				const m = /^([^']*)'[^']*'([\s\S]*)$/.exec(v);
				if (m) [charset, body] = [m[1] || 'utf-8', m[2]!];
			}
			return [...toBytes(coded ? body.replace(/%([\da-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : body)];
		});
		params[name] = decode(Uint8Array.from(bytes), charset);
	}
	return { value: first.trim().toLowerCase(), params };
}

function split(source: string): { headers: [string, string][]; body: string } {
	const m = /\r?\n\r?\n/.exec(source);
	const lead = /^\r?\n/.exec(source);
	const head = lead ? '' : m ? source.slice(0, m.index) : source;
	const headers: [string, string][] = [];
	for (const line of head.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
		const at = line.indexOf(':');
		if (at > 0 && !/\s/.test(line.slice(0, at))) headers.push([line.slice(0, at), line.slice(at + 1).trim()]);
	}
	return { headers, body: lead ? source.slice(lead[0].length) : m ? source.slice(m.index + m[0].length) : '' };
}
const get = (headers: [string, string][], name: string) => headers.find(([n]) => n.toLowerCase() === name)?.[1] ?? '';

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function parseMail(bytes: Uint8Array): Mail {
	// Mail programs of Apple put the length on a line before it.
	const { headers, body } = split(latin(bytes).replace(/^\s*\d+\s*\r?\n(?=[\w-]+:)/, '').replace(/^From [^\n]*\n/, ''));
	if (!headers.length) throw new Error('This is not a saved message');
	const mail: Mail = { headers: headers.map(([n, v]) => [n, decodeWords(v)]), subject: decodeWords(get(headers, 'subject')), from: decodeWords(get(headers, 'from')), to: decodeWords(get(headers, 'to')), cc: decodeWords(get(headers, 'cc')), files: [] };
	const date = new Date(get(headers, 'date').replace(/\([^)]*\)/g, ''));
	if (!isNaN(+date)) mail.date = date;

	const read = (heads: [string, string][], content: string, depth: number, related: boolean) => {
		const { value: kind, params } = parameters(get(heads, 'content-type') || 'text/plain');
		if (kind.startsWith('multipart/') && params.boundary && depth < 20) {
			const line = `--${params.boundary}`;
			let part: string[] | undefined;
			const parts: string[] = [];
			for (const l of content.split('\n')) {
				const t = l.trimEnd();
				if (t === line || t === `${line}--`) {
					if (part) parts.push(part.join('\n').replace(/\r$/, ''));
					part = t === line ? [] : undefined;
					if (t !== line) break;
				} else part?.push(l);
			}
			if (part) parts.push(part.join('\n'));
			for (const p of parts) {
				const inner = split(p);
				read(inner.headers, inner.body, depth + 1, related || kind === 'multipart/related');
			}
			return;
		}
		const coding = get(heads, 'content-transfer-encoding').trim().toLowerCase();
		const data = coding === 'base64' ? base64(content) : coding === 'quoted-printable' ? quoted(content) : toBytes(content);
		const place = parameters(get(heads, 'content-disposition'));
		const name = place.params.filename ?? params.name;
		const attached = place.value === 'attachment' || (!!name && !kind.startsWith('text/'));
		if (!attached && kind === 'text/html') mail.html = (mail.html ? `${mail.html}<hr>` : '') + decode(data, params.charset);
		else if (!attached && kind === 'text/plain' && !name) {
			const words = decode(data, params.charset);
			mail.text = mail.text ? `${mail.text}\n${words}` : words;
		} else {
			const id = get(heads, 'content-id').replace(/^<|>$/g, '');
			mail.files.push({ type: kind, bytes: data, inline: !!id && (related || place.value === 'inline') && kind.startsWith('image/'), ...((name || kind === 'message/rfc822') && { name: name ?? 'message.eml' }), ...(id && { id }) });
		}
	};
	read(headers, body, 0, false);
	return mail;
}

/** Plain text with its addresses as links and quotes set apart. */
export function textPage(text: string): string {
	return text
		.replace(/\r/g, '')
		.split('\n')
		.map((line) => {
			const linked = escape(line).replace(/\b(https?:\/\/(?:(?!&(?:lt|gt|quot);)[^\s<])+[^\s<.,;:!?)\]'])/g, '<a href="$1">$1</a>');
			return /^>/.test(line) ? `<span class="quote">${linked}</span>` : linked;
		})
		.join('\n');
}

const ENDINGS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'text/calendar': 'ics', 'text/html': 'html', 'text/plain': 'txt', 'application/pdf': 'pdf' };
/** A name to save a file under, whatever the message calls it. */
export function fileName(part: Part, index: number): string {
	const name = (part.name ?? '').split(/[\\/]/).at(-1)!.replace(/[<>:"|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\.+|[. ]+$/g, '');
	return name.slice(-150) || `file ${index + 1}.${ENDINGS[part.type] ?? 'bin'}`;
}
