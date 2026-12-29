export interface HtmlTextOptions {
	/** What stands in the place of a tag (its name in small letters); nothing by default. */
	tag?: (name: string, closing: boolean) => string;
	/** Elements that are left out with everything inside. */
	without?: readonly string[];
}

/**
 * HTML as plain text, read once from start to end. The result is only for
 * places that show text: it can hold a "<" and is not safe as HTML (use
 * `cleanHtml` for that). Entities stay as they are.
 */
export function htmlText(html: string, { tag, without = [] }: HtmlTextOptions = {}): string {
	let out = '';
	let at = 0;
	/** Elements without a closing tag further on, so that each is looked for once. */
	const open = new Set<string>();
	while (at < html.length) {
		const start = html.indexOf('<', at);
		if (start < 0) break;
		out += html.slice(at, start);
		at = start;
		if (html.startsWith('<!--', start)) {
			const end = html.indexOf('-->', start + 4);
			at = end < 0 ? html.length : end + 3;
			continue;
		}
		// "a < b" is no tag.
		if (!/[\w/!?]/.test(html[start + 1] ?? '')) {
			out += '<';
			at++;
			continue;
		}
		const end = html.indexOf('>', start);
		if (end < 0) break;
		at = end + 1;
		const [, slash, written] = /^<(\/?)([a-z][\w:-]*)/i.exec(html.slice(start, Math.min(end, start + 80))) ?? [];
		if (!written) continue;
		const name = written.toLowerCase();
		if (!slash && without.includes(name) && html[end - 1] !== '/' && !open.has(name)) {
			const closing = new RegExp(`</${name}(?=[\\s/>])[^<>]*>`, 'gi');
			closing.lastIndex = at;
			if (closing.exec(html)) {
				at = closing.lastIndex;
				out += ' ';
				continue;
			}
			open.add(name);
		}
		out += tag?.(name, !!slash) ?? '';
	}
	return out + html.slice(at);
}
