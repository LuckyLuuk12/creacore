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

/** An element that can be written back as it was: what is not changed keeps its spaces, comments and order. */
export interface KeptElement extends XmlElement {
	children: KeptElement[];
	/** What stands before it. */
	gap: string;
	/** Its opening tag as written; without one it is made from the attributes. */
	tag?: string;
	/** It closes itself with a space before the slash. */
	spaced?: boolean;
	/** What stands before its closing tag. */
	tail: string;
}

export const parseXml = (source: string): XmlElement => read(source, false).children.at(-1)!;
/** The whole file, as an element without a name around it. */
export const parseKept = (source: string): KeptElement => read(source, true) as KeptElement;

const escaped = (value: string) => value.replace(/[&<>"\n\r\t]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? `&#${c.charCodeAt(0)};`);
export function writeKept(el: KeptElement): string {
	const inside = el.children.map(writeKept).join('') + el.tail;
	if (!el.name) return el.gap + inside;
	if (el.tag && !(inside && el.tag.endsWith('/>'))) return el.gap + el.tag + (el.tag.endsWith('/>') ? '' : `${inside}</${el.name}>`);
	const tag = `<${el.name}${Object.entries(el.attributes).map(([k, v]) => ` ${k}="${escaped(v)}"`).join('')}`;
	return el.gap + (inside ? `${tag}>${inside}</${el.name}>` : `${tag}${el.spaced ? ' ' : ''}/>`);
}

function read(source: string, keep: boolean): XmlElement {
	const top: XmlElement = { name: '', attributes: {}, children: [], text: '' };
	const kept = (el: XmlElement, more: Partial<KeptElement>) => keep && Object.assign(el, more);
	kept(top, { gap: '', tail: '' });
	let gap = '';
	const open = [top];
	const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/gi;
	let at = 0;
	for (let m = token.exec(source); m; m = token.exec(source)) {
		if (m.index !== at) throw new Error(`The XML is not valid near "${source.slice(at, at + 30)}"`);
		at = token.lastIndex;
		const parent = open.at(-1)!;
		const before = gap;
		gap = m[2] || m[3] ? '' : keep ? gap + m[0] : '';
		if (m[1] !== undefined) parent.text += m[1];
		else if (m[2]) {
			if (open.length < 2 || open.pop()!.name !== m[2]) throw new Error(`The XML is not valid: </${m[2]}> closes nothing`);
			kept(parent, { tail: before });
		} else if (m[3]) {
			const attributes: Record<string, string> = {};
			for (const a of m[4]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '');
			const el: XmlElement = { name: m[3], attributes, children: [], text: '' };
			kept(el, { gap: before, tag: m[0], tail: '', spaced: m[0].endsWith(' />') });
			parent.children.push(el);
			if (!m[5]) open.push(el);
		} else if (!m[0].startsWith('<')) parent.text += decodeEntities(m[0]);
	}
	if (at !== source.length || open.length > 1 || !top.children.length) throw new Error('The XML is not complete');
	kept(top, { tail: gap });
	return top;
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
