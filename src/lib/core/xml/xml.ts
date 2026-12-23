/**
 * A small reader for XML data (book contents, diagrams). Not for documents
 * that are shown: those go through the browser's own parser and are cleaned.
 * It knows no DTDs, so nothing in a file can make it fetch or expand things.
 */
export interface XmlElement {
	/** With its prefix, as written. */
	name: string;
	attributes: Record<string, string>;
	children: XmlElement[];
	/** The text directly in it. */
	text: string;
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: '\u00a0' };
export const decodeEntities = (text: string): string =>
	text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex?: string, dec?: string, name?: string) => {
		if (name) return NAMED[name] ?? whole;
		const code = hex ? parseInt(hex, 16) : Number(dec);
		return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});

export function parseXml(source: string): XmlElement {
	const top: XmlElement = { name: '', attributes: {}, children: [], text: '' };
	const open = [top];
	const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/gi;
	let at = 0;
	for (let m = token.exec(source); m; m = token.exec(source)) {
		if (m.index !== at) throw new Error(`The XML is not valid near "${source.slice(at, at + 30)}"`);
		at = token.lastIndex;
		const parent = open.at(-1)!;
		if (m[1] !== undefined) parent.text += m[1];
		else if (m[2]) {
			if (open.length < 2 || open.pop()!.name !== m[2]) throw new Error(`The XML is not valid: </${m[2]}> closes nothing`);
		} else if (m[3]) {
			const attributes: Record<string, string> = {};
			for (const a of m[4]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '');
			const el: XmlElement = { name: m[3], attributes, children: [], text: '' };
			parent.children.push(el);
			if (!m[5]) open.push(el);
		} else if (!m[0].startsWith('<')) parent.text += decodeEntities(m[0]);
	}
	if (at !== source.length || open.length > 1 || !top.children.length) throw new Error('The XML is not complete');
	return top.children.at(-1)!;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);
/** Every element inside with a name, whatever its prefix. */
export function findAll(el: XmlElement, name: string): XmlElement[] {
	const out: XmlElement[] = [];
	const walk = (e: XmlElement) => {
		for (const child of e.children) {
			if (local(child.name) === name) out.push(child);
			walk(child);
		}
	};
	walk(el);
	return out;
}
export const findFirst = (el: XmlElement, name: string): XmlElement | undefined => findAll(el, name)[0];
