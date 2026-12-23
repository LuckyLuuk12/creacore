import DOMPurify from 'dompurify';

let library: Promise<typeof import('mermaid').default> | undefined;
let count = 0;

/** Draws a Mermaid diagram as a cleaned SVG. Fails with what is wrong in the text. */
export async function drawMermaid(text: string, theme?: string): Promise<string> {
	library ??= import('mermaid').then((m) => m.default);
	const mermaid = await library;
	theme ??= document.documentElement.dataset.theme !== 'light' ? 'dark' : 'default';
	// Labels as SVG text: HTML labels sit in <foreignObject>, whose contents
	// the sanitizer below removes (an HTML namespace inside SVG).
	mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: theme as 'dark', htmlLabels: false, flowchart: { htmlLabels: false } });
	const { svg } = await mermaid.render(`cc-mermaid-${++count}`, text);
	return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] });
}
