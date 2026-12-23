const unescape = (css: string): string =>
	css
		.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
		.replace(/\\(?:([\da-f]{1,6})\s?|([^\n]))/gi, (_, code?: string, char?: string) => (code ? String.fromCodePoint(Math.min(parseInt(code, 16) || 0xfffd, 0x10ffff)) : char!));

/** Ways for a style to load something. */
const LOADS = /\burl\s*\(|\bimage(?:-set)?\s*\(|\bsrc\s*\(|\bcross-fade\s*\(|@import/i;

/**
 * Styles out of a book or a message, with nothing in them that loads from
 * elsewhere. `resolve` gives the address to use for one in the style, if any.
 */
export function cleanCss(css: string, resolve: (url: string) => string | undefined = () => undefined): string {
	const kept: string[] = [];
	const out = css
		.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
		.replace(/@import[^;{}]*;?/gi, '')
		.replace(/@font-face\s*\{[^}]*\}/gi, '')
		.replace(/url\(\s*(?:"([^"\\]*)"|'([^'\\]*)'|([^\s"'()\\]*))\s*\)/gi, (_, a?: string, b?: string, c?: string) => {
			const url = resolve(a ?? b ?? c ?? '');
			if (!url || /["\\\n]/.test(url)) return 'none';
			kept.push(url);
			return `\u0001${kept.length - 1}\u0001`;
		});
	// What is left of these was written to be overlooked.
	if (LOADS.test(unescape(out)) || LOADS.test(out)) return '';
	return out.replace(/\u0001(\d+)\u0001/g, (_, n: string) => (kept[Number(n)] ? `url("${kept[Number(n)]}")` : 'none'));
}
