import { htmlText } from '#lib/core/html/html-text.ts';
import { findAll, findFirst, parseXml, type XmlElement } from '#lib/core/xml/xml.ts';
import { unzip } from '#lib/modules/vscode/unzip.ts';

/** Reads EPUB books: a zip file with a web page for each chapter. */

export interface Heading {
	title: string;
	/** Number of the chapter it is in. */
	chapter: number;
	/** Place in that chapter. */
	anchor?: string;
	level: number;
}
export interface Chapter {
	path: string;
	/** Length of the text, to say how far one is. */
	size: number;
}
export interface Book {
	title: string;
	author: string;
	chapters: Chapter[];
	contents: Heading[];
	files: Map<string, Uint8Array>;
	types: Map<string, string>;
}

const text = (el: XmlElement): string => (el.text + el.children.map(text).join('')).replace(/\s+/g, ' ').trim();
const utf8 = (bytes: Uint8Array): string => {
	const order = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
	return new TextDecoder(order).decode(bytes);
};

/** The path in the book of an address in one of its files. */
export function pathOf(from: string, href: string): { path: string; anchor?: string } {
	const [file = '', anchor] = href.split('#', 2);
	const safe = (s: string) => {
		try {
			return decodeURIComponent(s);
		} catch {
			return s;
		}
	};
	const parts = file.startsWith('/') ? [] : from.split('/').slice(0, -1);
	if (!file) return { path: from, ...(anchor && { anchor: safe(anchor) }) };
	for (const part of safe(file.split('?')[0]!).split('/')) {
		if (part === '..') parts.pop();
		else if (part && part !== '.') parts.push(part);
	}
	return { path: parts.join('/'), ...(anchor && { anchor: safe(anchor) }) };
}

/** Only the visible words of a page. */
export function plain(html: string): string {
	return htmlText(html, { without: ['head', 'script', 'style'], tag: (name) => (/^(p|div|h\d|li|br|tr|blockquote|section)$/.test(name) ? '\n' : '') })
		.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (_, x?: string, d?: string, n?: string) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[n.toLowerCase()]! : String.fromCodePoint(Math.min(x ? parseInt(x, 16) : Number(d), 0x10ffff))))
		.replace(/[^\S\n]+/g, ' ')
		.replace(/\s*\n\s*/g, '\n')
		.trim();
}

export async function openEpub(bytes: Uint8Array): Promise<Book> {
	const files = await unzip(bytes).catch((error: Error) => {
		throw new Error(`This is not an e-book, or it is damaged (${error.message})`);
	});
	const read = (path: string): string => {
		const found = files.get(path);
		if (!found) throw new Error(`The book misses its file "${path}"`);
		return utf8(found);
	};
	const locked = files.get('META-INF/encryption.xml');
	// Fonts are often scrambled, which is no protection of the book.
	if (locked && findAll(parseXml(utf8(locked)), 'EncryptionMethod').some((m) => !/obfuscation|RC$/i.test(m.attributes.Algorithm ?? ''))) throw new Error('This book has copy protection (DRM). It opens only in the app of the shop it came from.');

	const root = findFirst(parseXml(read('META-INF/container.xml')), 'rootfile')?.attributes['full-path'];
	if (!root) throw new Error('The book does not say what is in it');
	const opf = parseXml(read(root));
	const items = new Map<string, { path: string; properties: string }>();
	const types = new Map<string, string>();
	for (const { attributes: a } of findAll(findFirst(opf, 'manifest') ?? opf, 'item')) {
		if (!a.id || !a.href) continue;
		const { path } = pathOf(root, a.href);
		items.set(a.id, { path, properties: a.properties ?? '' });
		types.set(path, a['media-type'] ?? '');
	}
	const spine = findFirst(opf, 'spine');
	const chapters: Chapter[] = findAll(spine ?? opf, 'itemref')
		.map((r) => items.get(r.attributes.idref ?? '')?.path)
		.filter((p): p is string => !!p && files.has(p))
		.map((path) => ({ path, size: 0 }));
	if (!chapters.length) throw new Error('The book has no pages');
	for (const c of chapters) c.size = plain(utf8(files.get(c.path)!)).length + 1;
	const numbers = new Map(chapters.map((c, i) => [c.path, i] as const).reverse());

	const contents: Heading[] = [];
	const add = (from: string, title: string, href: string | undefined, level: number) => {
		const to = href ? pathOf(from, href) : undefined;
		const chapter = to && numbers.get(to.path);
		if (title && chapter !== undefined) contents.push({ title, chapter, level, ...(to!.anchor && { anchor: to!.anchor }) });
	};
	// A broken list of contents is passed over: the chapters then get their number.
	const attempt = (run: () => void) => {
		try {
			run();
		} catch {
			contents.length = 0;
		}
	};
	attempt(() => {
		const nav = [...items.values()].find((i) => /\bnav\b/.test(i.properties))?.path;
		if (nav && files.has(nav)) {
			const navs = findAll(parseXml(read(nav)), 'nav');
			const list = (navs.find((n) => /\btoc\b/.test(n.attributes['epub:type'] ?? '')) ?? navs[0])?.children.find((c) => c.name === 'ol');
			const walk = (ol: XmlElement, level: number) => {
				for (const li of ol.children) {
					const label = li.children.find((c) => c.name === 'a' || c.name === 'span');
					if (label) add(nav, text(label), label.attributes.href, level);
					for (const inner of li.children) if (inner.name === 'ol') walk(inner, level + 1);
				}
			};
			if (list) walk(list, 0);
		}
	});
	attempt(() => {
		const ncx = items.get(spine?.attributes.toc ?? '')?.path ?? [...items.values()].find((i) => /\.ncx$/i.test(i.path))?.path;
		if (!contents.length && ncx && files.has(ncx)) {
			const walk = (el: XmlElement, level: number) => {
				for (const point of el.children) {
					if (!/(^|:)navPoint$/.test(point.name)) continue;
					const label = point.children.find((c) => /(^|:)navLabel$/.test(c.name));
					add(ncx, label ? text(label) : '', point.children.find((c) => /(^|:)content$/.test(c.name))?.attributes.src, level);
					walk(point, level + 1);
				}
			};
			const map = findFirst(parseXml(read(ncx)), 'navMap');
			if (map) walk(map, 0);
		}
	});
	if (!contents.length) chapters.forEach((_, chapter) => contents.push({ title: `Part ${chapter + 1}`, chapter, level: 0 }));

	const meta = findFirst(opf, 'metadata') ?? opf;
	return { title: text(findFirst(meta, 'title') ?? opf.children[0]!) || 'Book', author: findAll(meta, 'creator').map(text).filter(Boolean).join(', '), chapters, contents, files, types };
}

const EMPTY = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;

export interface Page {
	html: string;
	css: string;
}

/** A chapter as HTML, with the styles it names. */
export function chapterPage(book: Book, index: number): Page {
	const { path } = book.chapters[index]!;
	const source = utf8(book.files.get(path)!);
	const head = /<head\b[\s\S]*?<\/head\s*>/i.exec(source)?.[0] ?? '';
	let css = '';
	for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
		const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
		const sheet = /stylesheet/i.test(tag) && href && book.files.get(pathOf(path, href[1] ?? href[2] ?? '').path);
		if (sheet) css += `${utf8(sheet)}\n`;
	}
	for (const [, inner] of head.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) css += `${inner!.replace(/<!\[CDATA\[|\]\]>/g, '')}\n`;
	const body = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(source)?.[1] ?? source.replace(head, '').replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, '');
	// In XML every element can close itself, in HTML it would stay open.
	const html = body.replace(/<([a-z][\w:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*\/>/gi, (whole, name: string, rest: string) => (EMPTY.test(name) ? whole : `<${name}${rest}></${name}>`));
	return { html, css };
}

export interface Hit {
	chapter: number;
	/** Which one in the chapter. */
	nth: number;
	before: string;
	match: string;
	after: string;
}

export function searchBook(book: Book, query: string, most = 200): Hit[] {
	const needle = query.trim().replace(/\s+/g, ' ').toLowerCase();
	const hits: Hit[] = [];
	if (!needle) return hits;
	for (let chapter = 0; chapter < book.chapters.length; chapter++) {
		const words = plain(utf8(book.files.get(book.chapters[chapter]!.path)!)).replace(/\s+/g, ' ');
		const lower = words.toLowerCase();
		let nth = 0;
		for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
			hits.push({ chapter, nth: nth++, before: words.slice(Math.max(0, at - 40), at), match: words.slice(at, at + needle.length), after: words.slice(at + needle.length, at + needle.length + 60) });
			if (hits.length >= most) return hits;
		}
	}
	return hits;
}
