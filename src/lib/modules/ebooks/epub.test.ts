import { expect, it } from 'vitest';
import { zip } from '#lib/modules/resource-pack/zip.ts';
import { chapterPage, openEpub, pathOf, searchBook } from './epub';

const make = async (files: Record<string, string>) => new Uint8Array(await (await zip(Object.entries(files).map(([name, text]) => ({ name, bytes: async () => new TextEncoder().encode(text) })))).arrayBuffer());
const book = (extra: Record<string, string> = {}, toc = '') => ({
	'META-INF/container.xml': '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
	'OPS/book.opf': `<package><metadata xmlns:dc="x"><dc:title>The &amp; Book</dc:title><dc:creator>A. Writer</dc:creator></metadata><manifest><item id="a" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/two%20b.xhtml"/><item id="n" href="nav.xhtml" properties="nav"/><item id="x" href="toc.ncx"/></manifest><spine toc="x"><itemref idref="a"/><itemref idref="b"/><itemref idref="gone"/></spine></package>`,
	'OPS/text/one.xhtml': '<html><head><title>No</title><link rel="stylesheet" href="../s.css"/></head><body><p>Hello <b>big</b> world</p><a id="x"/><br/></body></html>',
	'OPS/text/two b.xhtml': '<html><body><h1>Two</h1><p>Big &#233;nd</p></body></html>',
	'OPS/s.css': 'p { margin: 0 }',
	'OPS/toc.ncx': '<ncx><navMap><navPoint><navLabel><text>First</text></navLabel><content src="text/one.xhtml"/><navPoint><navLabel><text>Inner</text></navLabel><content src="text/two%20b.xhtml#q"/></navPoint></navPoint></navMap></ncx>',
	'OPS/nav.xhtml': toc,
	...extra
});

it('reads a book', async () => {
	const b = await openEpub(await make(book()));
	expect([b.title, b.author, b.chapters.map((c) => c.path)]).toEqual(['The & Book', 'A. Writer', ['OPS/text/one.xhtml', 'OPS/text/two b.xhtml']]);
	expect(b.contents).toEqual([
		{ title: 'First', chapter: 0, level: 0 },
		{ title: 'Inner', chapter: 1, anchor: 'q', level: 1 }
	]);
	expect(chapterPage(b, 0)).toEqual({ html: '<p>Hello <b>big</b> world</p><a id="x"></a><br/>', css: 'p { margin: 0 }\n' });
	expect(searchBook(b, 'BIG').map((h) => [h.chapter, h.nth, h.before, h.match, h.after])).toEqual([
		[0, 0, 'Hello ', 'big', ' world'],
		[1, 0, 'Two ', 'Big', ' énd']
	]);
});
it('prefers the newer contents and refuses protected books', async () => {
	const nav = '<html><body><nav epub:type="toc"><ol><li><a href="text/two%20b.xhtml"><i>Second</i></a></li></ol></nav></body></html>';
	expect((await openEpub(await make(book({}, nav)))).contents).toEqual([{ title: 'Second', chapter: 1, level: 0 }]);
	await expect(openEpub(await make(book({ 'META-INF/encryption.xml': '<encryption><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></encryption>' })))).rejects.toThrow('DRM');
	await expect(openEpub(new Uint8Array(40))).rejects.toThrow('not an e-book');
	expect(pathOf('a/b/c.html', '../d.html#e')).toEqual({ path: 'a/d.html', anchor: 'e' });
});
