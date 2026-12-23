<script lang="ts">
	import DOMPurify from 'dompurify';
	import { cleanCss } from '#lib/core/html/clean-css.ts';

	/**
	 * Shows a page out of a file (a book, a message) apart from the app: it
	 * runs nothing, loads nothing from the internet unless `remote`, and its
	 * styles stay inside.
	 */
	interface Props {
		html: string;
		/** Styles of the page itself. */
		css?: string;
		/** Styles of ours, after those. */
		own?: string;
		/** The address of a file that the page names (a blob URL), if there is one. */
		resolve?: (url: string) => string | undefined;
		/** Pictures from the internet too. */
		remote?: boolean;
		/** Tells that the page has pictures that were left out. */
		onblocked?: () => void;
		onlink?: (href: string) => void;
		onready?: (page: HTMLElement) => void;
	}
	let { html, css = '', own = '', resolve, remote = false, onblocked, onlink, onready }: Props = $props();

	let blocked = false;
	const address = (url: string): string | undefined => {
		const text = url.trim();
		if (/^(data:image\/(?!svg)|blob:)/i.test(text)) return text;
		const found = resolve?.(text);
		if (found) return found;
		if (/^(https?:)?\/\//i.test(text)) {
			if (remote) return text.replace(/^(http:)?\/\//i, 'https://');
			blocked = true;
		}
		return undefined;
	};
	const scoped = (text: string) => cleanCss(text, address).replace(/(^|[\s,{}>;])(?:html|body)(?=[\s,.{:#[>+~])/gi, '$1.page');

	const purify = DOMPurify(window);
	purify.addHook('uponSanitizeElement', (node, data) => {
		if (data.tagName === 'style' && node.textContent) node.textContent = scoped(node.textContent);
	});
	purify.addHook('afterSanitizeAttributes', (node) => {
		for (const { name, value } of [...node.attributes]) {
			const set = (next: string | undefined) => (next ? node.setAttribute(name, next) : node.removeAttribute(name));
			if (name === 'style') set(cleanCss(value, address));
			else if (name === 'src' || name === 'background' || name === 'poster') set(address(value));
			else if (name === 'srcset' || name === 'ping' || name === 'target' || name === 'autoplay') node.removeAttribute(name);
			else if ((name === 'href' || name === 'xlink:href') && node.nodeName.toLowerCase() !== 'a' && !value.startsWith('#')) set(address(value));
			else if (/\\|url\s*\((?!\s*["']?#)/i.test(value) && node.namespaceURI !== 'http://www.w3.org/1999/xhtml') node.removeAttribute(name);
		}
	});

	function draw(host: HTMLElement) {
		const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
		blocked = false;
		const body = purify.sanitize(html, {
			ADD_TAGS: ['style'],
			FORCE_BODY: true,
			FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'base', 'meta', 'link', 'frame', 'frameset', 'title', 'dialog', 'feimage'],
			RETURN_DOM_FRAGMENT: true
		});
		const page = document.createElement('div');
		page.className = 'page';
		if (body) page.append(body);
		const sheet = (text: string) => Object.assign(document.createElement('style'), { textContent: text });
		root.replaceChildren(sheet(':host{display:block;contain:content}.page{overflow-wrap:break-word}img,svg,video{max-width:100%;height:auto}'), sheet(scoped(css)), sheet(own), page);
		if (blocked) onblocked?.();
		onready?.(page);
	}
	function click(event: MouseEvent) {
		const link = event.composedPath().find((n): n is Element => n instanceof Element && n.nodeName.toLowerCase() === 'a');
		if (!link) return;
		event.preventDefault();
		const href = link.getAttribute('href') ?? link.getAttribute('xlink:href');
		if (href) onlink?.(href);
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="clean" {@attach draw} onclick={click} onauxclick={click}></div>
