<script lang="ts" module>
	import DOMPurify from 'dompurify';

	/**
	 * Its own cleaner: what an AI writes may load nothing. A picture from the
	 * internet could carry what it read in its address.
	 */
	const cleaner = DOMPurify(window);
	cleaner.addHook('uponSanitizeAttribute', (node, data) => {
		if (data.attrName === 'style' && /url|image|\\|@|\/\*|position\s*:\s*fixed/i.test(data.attrValue)) data.keepAttr = false;
		if (data.attrName === 'href' && !(node.nodeName === 'A' && /^https?:\/\//i.test(data.attrValue))) data.keepAttr = false;
	});
	const clean = (html: string) =>
		cleaner.sanitize(html, {
			USE_PROFILES: { html: true, mathMl: true, svg: true },
			FORBID_TAGS: ['style', 'img', 'picture', 'source', 'video', 'audio', 'track', 'image', 'use', 'feImage', 'form', 'input', 'button', 'select', 'textarea', 'dialog'],
			FORBID_ATTR: ['src', 'srcset', 'poster', 'background', 'action', 'formaction', 'xlink:href', 'ping', 'target', 'id', 'name']
		});
</script>

<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { t } from '#lib/i18n/index.ts';
	import { renderMarkdown } from '#lib/modules/markdown/render.ts';

	let { text }: { text: string } = $props();
	const app = getApp();
	const html = $derived(clean(renderMarkdown(text, { breaks: true }).html));

	async function click(event: MouseEvent) {
		const link = (event.target as Element).closest('a');
		if (!link) return;
		event.preventDefault();
		const address = link.getAttribute('href');
		if (!address) return;
		const choice = await app.dialogs.confirm({
			title: 'Open this address?',
			message: t('{0}\n\nIt comes from the AI. An address can carry along what the AI read, so look at all of it.', address),
			buttons: [
				{ id: 'open', label: 'Open', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'open') await openExternalUrl(address);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="answer" onclick={click}>{@html html}</div>

<style>
	.answer {
		line-height: 1.5;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.answer :global {
		> :first-child {
			margin-top: 0;
		}
		> :last-child {
			margin-bottom: 0;
		}
		p,
		ul,
		ol,
		pre,
		table,
		blockquote {
			margin: 0 0 var(--cc-space-2);
		}
		ul,
		ol {
			padding-left: 1.4em;
		}
		h1,
		h2,
		h3,
		h4 {
			margin: var(--cc-space-3) 0 var(--cc-space-1);
			font-size: 1.05em;
		}
		pre {
			overflow-x: auto;
			padding: var(--cc-space-2);
			border-radius: var(--cc-radius-sm);
			background: var(--cc-bg);
			font: var(--cc-font-size-sm) / 1.45 var(--cc-font-mono, monospace);
		}
		:not(pre) > code {
			padding: 0 3px;
			border-radius: 3px;
			background: var(--cc-bg);
			font-family: var(--cc-font-mono, monospace);
			font-size: 0.92em;
		}
		table {
			display: block;
			overflow-x: auto;
			border-collapse: collapse;
		}
		th,
		td {
			padding: 2px 8px;
			border: var(--cc-border-width) solid var(--cc-border);
			text-align: left;
		}
		blockquote {
			padding-left: var(--cc-space-2);
			border-left: 3px solid var(--cc-border-strong);
			color: var(--cc-fg-muted);
		}
		a {
			color: var(--cc-accent);
		}
	}
</style>
