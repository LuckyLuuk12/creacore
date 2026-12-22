<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { mediaUrl } from '#lib/app/media-url.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import { nativeErrorMessage, readText, writeText } from '#lib/app/native-project.ts';
	import { dirname, join, samePath } from '#lib/core/paths/paths.ts';
	import { highlightLines } from '#lib/modules/text-files/code/highlight.ts';
	import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import DOMPurify from 'dompurify';
	import 'katex/dist/katex.min.css';
	import { mount, onDestroy, unmount } from 'svelte';
	import { NoteBindings } from './bindings.svelte';
	import './markdown.css';
	import MetaBindField from './MetaBindField.svelte';
	import { buttonsIn, display, parseButton, setFrontmatterValue, type ButtonConfig } from './meta-bind';
	import { escapeHtml, parseFrontmatter, renderMarkdown, sectionOf, slug, splitFrontmatter, toggleTask } from './render';
	import { resolveLink } from './vault';

	/**
	 * Reading view of a note. The text renders a moment after it changes;
	 * when only the front matter changed (a Meta Bind input wrote it), the
	 * page stays and only the fields and properties update, so typing in a
	 * field keeps its focus.
	 */
	interface Props {
		text: string;
		path: string | undefined;
		readOnly: boolean;
		/** Replaces the note's text (task checkboxes, Meta Bind inputs). */
		onwrite: (text: string) => void;
		/** File line to scroll to (from the source view in split mode). */
		line?: number;
		breaks: boolean;
		showProperties: boolean;
		/** Handles a link itself and returns true, or leaves it to the preview. */
		onlink?: (href: string) => boolean;
	}

	let { text, path, readOnly, onwrite, line, breaks, showProperties, onlink }: Props = $props();
	const app = getApp();

	let root = $state<HTMLDivElement>();
	let content = $state<HTMLDivElement>();
	let data = $state<Record<string, unknown>>({});
	let frontmatterError = $state<string>();
	let lastHtml: string | undefined;
	let generation = 0;
	let fields: ReturnType<typeof mount>[] = [];
	let buttons = new Map<string, ButtonConfig>();

	const notice = (title: string, message: string) => app.notifications.warn(title, message);

	const bindings = new NoteBindings({
		setOwn: (keyPath, value) => onwrite(setFrontmatterValue(text, keyPath, value)),
		readOther: async (file) => {
			const target = await resolveLink(app, path, file);
			if (!target) throw new Error('No such note');
			return parseFrontmatter(splitFrontmatter(await textOf(target)).frontmatter).data;
		},
		writeOther: async (file, keyPath, value) => {
			const target = await resolveLink(app, path, file);
			if (!target) throw new Error(`No note "${file}"`);
			const open = app.documents.all().find((d) => d.resource && samePath(d.resource, target) && d.model instanceof TextFileModel);
			if (open) {
				const model = open.model as TextFileModel;
				model.text = setFrontmatterValue(model.text, keyPath, value);
				open.dirty = true;
				app.documents.notifyContentChanged(open);
				await app.documents.save(open.id);
			} else {
				await writeText(target, setFrontmatterValue(await readText(target), keyPath, value));
			}
		},
		error: notice
	});

	/** Text of a note: from an open editor when there is one (it may be unsaved), otherwise the file. */
	async function textOf(file: string): Promise<string> {
		const open = app.documents.all().find((d) => d.resource && samePath(d.resource, file) && d.model instanceof TextFileModel);
		return open ? (open.model as TextFileModel).text : readText(file);
	}

	// ---- cleaning ------------------------------------------------------------------

	const LOCAL = /^(?!https?:|data:|blob:|#|mailto:)/i;
	let hooked = false;
	function sanitize(html: string): string {
		if (!hooked) {
			hooked = true;
			// Local pictures are loaded by the preview (they need a file URL), so their address is kept aside.
			DOMPurify.addHook('afterSanitizeAttributes', (node) => {
				if (['IMG', 'VIDEO', 'AUDIO', 'SOURCE'].includes(node.nodeName)) {
					const src = node.getAttribute('src');
					if (src && LOCAL.test(src)) {
						node.setAttribute('data-src', src);
						node.removeAttribute('src');
					}
				}
				if (node.nodeName === 'A' && node.getAttribute('target')) node.removeAttribute('target');
			});
		}
		return DOMPurify.sanitize(html, {
			FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link', 'frame', 'frameset'],
			ADD_ATTR: ['open'],
			ALLOW_DATA_ATTR: true
		});
	}

	// ---- rendering -----------------------------------------------------------------

	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const current = text;
		const options = { breaks };
		void content;
		clearTimeout(timer);
		// The first render is immediate; edits wait for a pause in typing.
		timer = setTimeout(() => update(current, options), lastHtml === undefined ? 0 : 120);
		return () => clearTimeout(timer);
	});

	function update(current: string, options: { breaks: boolean }) {
		if (!content) return;
		const rendered = renderMarkdown(current, options);
		data = rendered.data;
		bindings.data = rendered.data;
		frontmatterError = rendered.frontmatterError;
		if (rendered.html === lastHtml) return;
		lastHtml = rendered.html;
		buttons = buttonsIn(rendered.body);
		const gen = ++generation;
		clearFields();
		content.innerHTML = sanitize(rendered.html);
		void enhance(content, gen, 0);
	}

	function clearFields() {
		for (const field of fields) void unmount(field);
		fields = [];
	}

	onDestroy(() => {
		clearTimeout(timer);
		clearFields();
	});

	/** Fills in what the HTML only marks: pictures, code colours, diagrams, embeds and fields. */
	async function enhance(scope: HTMLElement, gen: number, depth: number) {
		mountFields(scope, depth);
		const jobs: Promise<unknown>[] = [];
		for (const el of scope.querySelectorAll<HTMLElement>('[data-src]')) jobs.push(loadMedia(el, gen));
		for (const pre of scope.querySelectorAll<HTMLElement>('pre.code-block[data-lang]')) jobs.push(colour(pre));
		const diagrams = [...scope.querySelectorAll<HTMLElement>('.mermaid-block')];
		if (diagrams.length) jobs.push(drawDiagrams(diagrams, gen));
		for (const embed of scope.querySelectorAll<HTMLElement>(':scope .embed[data-embed]')) jobs.push(embedNote(embed, gen, depth));
		await Promise.allSettled(jobs);
	}

	async function loadMedia(el: HTMLElement, gen: number) {
		const src = el.dataset.src ?? '';
		el.removeAttribute('data-src');
		if (!LOCAL.test(src)) {
			el.setAttribute('src', src);
			return;
		}
		let file: string | undefined;
		// "![[name.png]]" is found anywhere in the vault; "![](img/a.png)" next to the note first.
		if (el.classList.contains('embed-image') || !/[\\/]/.test(src)) file = await resolveLink(app, path, src);
		else if (path) {
			try {
				file = join(dirname(path), decodeURI(src));
			} catch {
				file = join(dirname(path), src);
			}
		}
		if (gen !== generation) return;
		if (!file) {
			el.classList.add('missing');
			el.setAttribute('title', `"${src}" was not found`);
			return;
		}
		try {
			el.setAttribute('src', await mediaUrl(file));
		} catch {
			el.classList.add('missing');
		}
	}

	const LANGUAGE_FILES: Record<string, string> = {
		javascript: 'js',
		typescript: 'ts',
		python: 'py',
		rust: 'rs',
		shell: 'sh',
		bash: 'sh',
		zsh: 'sh',
		powershell: 'ps1',
		yml: 'yaml',
		markdown: 'md',
		'c++': 'cpp',
		csharp: 'cs',
		'c#': 'cs',
		golang: 'go',
		kotlin: 'kt',
		ruby: 'rb',
		dataview: 'sql'
	};

	async function colour(pre: HTMLElement) {
		const lang = pre.dataset.lang!;
		const code = pre.textContent ?? '';
		const lines = await highlightLines(code.replace(/\n$/, ''), `code.${LANGUAGE_FILES[lang] ?? lang}`).catch(() => undefined);
		if (!lines) return;
		const html = lines.map((tokens) => tokens.map((t) => (t.cls ? `<span class="${t.cls}">${escapeHtml(t.text)}</span>` : escapeHtml(t.text))).join('')).join('\n');
		const codeEl = pre.querySelector('code');
		if (codeEl) codeEl.innerHTML = html;
	}

	let mermaidReady: Promise<typeof import('mermaid').default> | undefined;
	let diagramCount = 0;
	async function drawDiagrams(blocks: HTMLElement[], gen: number) {
		const dark = document.documentElement.dataset.theme !== 'light';
		mermaidReady ??= import('mermaid').then((m) => {
			// Labels as SVG text: HTML labels sit in <foreignObject>, whose contents
			// the sanitizer below removes (an HTML namespace inside SVG).
			m.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', htmlLabels: false, flowchart: { htmlLabels: false } });
			return m.default;
		});
		const mermaid = await mermaidReady;
		for (const block of blocks) {
			if (gen !== generation) return;
			try {
				const { svg } = await mermaid.render(`cc-mermaid-${++diagramCount}`, block.querySelector('.mermaid-source')?.textContent ?? '');
				block.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] });
			} catch (error) {
				block.innerHTML = `<pre class="diagram-error">Diagram error: ${escapeHtml(error instanceof Error ? error.message : String(error))}</pre>`;
			}
		}
	}

	async function embedNote(embed: HTMLElement, gen: number, depth: number) {
		const target = embed.dataset.embed ?? '';
		const kind = embed.dataset.embedKind;
		const file = await resolveLink(app, path, target);
		if (gen !== generation) return;
		if (!file) {
			embed.classList.add('missing');
			embed.title = `"${target}" was not found`;
			return;
		}
		if (kind === 'audio' || kind === 'video') {
			const media = document.createElement(kind);
			media.controls = true;
			media.src = await mediaUrl(file);
			embed.replaceChildren(media);
			return;
		}
		if (kind !== 'note' || depth >= 3) return;
		try {
			const section = sectionOf(await textOf(file), target.split('#')[1]);
			if (gen !== generation) return;
			const inner = document.createElement('div');
			inner.className = 'embed-content';
			inner.innerHTML = sanitize(renderMarkdown(section, { breaks }).html);
			// Fields of an embedded note would change that note; they show as written.
			for (const field of inner.querySelectorAll<HTMLElement>('.mb-field, .mb-block')) {
				const code = document.createElement('code');
				code.textContent = field.dataset.mb ?? '';
				field.replaceWith(code);
			}
			embed.classList.add('note-embed');
			embed.append(inner);
			await enhance(inner, gen, depth + 1);
		} catch (error) {
			embed.title = nativeErrorMessage(error);
		}
	}

	function mountFields(scope: HTMLElement, depth: number) {
		if (depth > 0) return;
		const props = (source: string, button?: ButtonConfig) => ({
			source,
			button,
			bindings,
			buttons,
			readOnly,
			onopen: open,
			sanitize,
			onnotice: notice
		});
		for (const el of scope.querySelectorAll<HTMLElement>('.mb-field')) {
			fields.push(mount(MetaBindField, { target: el, props: props(el.dataset.mb ?? '') }));
		}
		for (const el of scope.querySelectorAll<HTMLElement>('.mb-block')) {
			const lang = el.dataset.mbLang;
			const source = el.dataset.mb ?? '';
			if (lang === 'meta-bind-button') {
				try {
					fields.push(mount(MetaBindField, { target: el, props: props(source, parseButton(source)) }));
				} catch (error) {
					el.innerHTML = `<span class="mb-error">Meta Bind button: ${escapeHtml(error instanceof Error ? error.message : String(error))}</span>`;
				}
			} else if (lang === 'meta-bind') {
				for (const decl of source.split('\n').filter((l) => l.trim())) {
					const holder = document.createElement('div');
					holder.className = 'mb-line';
					el.append(holder);
					fields.push(mount(MetaBindField, { target: holder, props: props(decl.trim()) }));
				}
			} else {
				el.innerHTML = `<span class="mb-error">Meta Bind: ${escapeHtml(lang ?? '')} blocks need Obsidian</span>`;
			}
		}
	}

	// ---- links, checkboxes ---------------------------------------------------------

	async function open(link: string) {
		const target = link.replace(/^\[\[|\]\]$/g, '').split('|')[0]!.trim();
		if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
			if (/^(https?|mailto):/i.test(target)) await openExternalUrl(target);
			return;
		}
		const [file, sub] = target.split('#');
		if (!file) {
			scrollTo(sub ?? '');
			return;
		}
		const resolved = await resolveLink(app, path, target);
		if (resolved) await app.run('file.openPath', resolved);
		else notice(`"${file}" was not found`, 'The note or file does not exist in this folder.');
	}

	function scrollTo(anchor: string) {
		if (!content || !anchor) return;
		const wanted = decodeURIComponent(anchor).replace(/^#/, '');
		// Footnotes and block ids by id; headings by their text (Obsidian) or their id (GitHub).
		const byId = content.querySelector(`[id="${CSS.escape(wanted)}"]`) ?? content.querySelector(`[id="${CSS.escape(slug(wanted))}"]`);
		const byHeading = [...content.querySelectorAll<HTMLElement>('[data-heading]')].find((h) => h.dataset.heading?.toLowerCase() === wanted.toLowerCase());
		(byId ?? byHeading)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}

	function onclick(event: MouseEvent) {
		const a = (event.target as HTMLElement).closest('a');
		if (!a || !content?.contains(a)) return;
		event.preventDefault();
		if (onlink?.(a.classList.contains('internal-link') ? (a.dataset.href ?? '') : (a.getAttribute('href') ?? ''))) return;
		if (a.classList.contains('internal-link')) {
			void open(a.dataset.href ?? '');
			return;
		}
		if (a.classList.contains('tag')) return;
		const href = a.getAttribute('href') ?? '';
		if (href.startsWith('#')) scrollTo(href.slice(1));
		else if (/^(https?|mailto):/i.test(href)) void openExternalUrl(href);
		else if (href) void open(href);
	}

	function onchange(event: Event) {
		const box = event.target as HTMLInputElement;
		if (!box.classList.contains('task-checkbox')) return;
		const taskLine = Number(box.dataset.taskLine);
		if (readOnly) {
			box.checked = !box.checked;
			notice('This note cannot be changed', 'It is read-only.');
			return;
		}
		onwrite(toggleTask(text, taskLine, box.checked));
	}

	// Follows the source view in split mode.
	$effect(() => {
		if (line === undefined || !content || !root) return;
		const blocks = [...content.querySelectorAll<HTMLElement>(':scope > [data-line]')];
		let best: HTMLElement | undefined;
		for (const block of blocks) {
			if (Number(block.dataset.line) <= line) best = block;
			else break;
		}
		root.scrollTo({ top: best ? best.offsetTop - 12 : 0 });
	});

	const properties = $derived(Object.entries(data));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="markdown-preview" bind:this={root}>
	<article class="markdown-body" {onclick} {onchange}>
		{#if frontmatterError}
			<p class="frontmatter-error">The properties at the top of this note are not valid YAML: {frontmatterError}</p>
		{/if}
		{#if showProperties && properties.length}
			<details class="properties" open>
				<summary>Properties</summary>
				<dl>
					{#each properties as [key, value] (key)}
						<dt>{key}</dt>
						<dd>
							{#if Array.isArray(value)}
								{#each value as item, i (i)}<span class="chip" class:tag-chip={key === 'tags'}>{display(item)}</span>{/each}
							{:else if typeof value === 'boolean'}
								<input type="checkbox" checked={value} disabled />
							{:else}
								{display(value)}
							{/if}
						</dd>
					{/each}
				</dl>
			</details>
		{/if}
		<div bind:this={content}></div>
	</article>
</div>

<style>
	.markdown-preview {
		height: 100%;
		overflow: auto;
		background: var(--cc-bg-editor);
	}

	.properties {
		margin-bottom: 1.2em;
		padding: 6px 10px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		font-size: 0.9em;
	}

	.properties summary {
		cursor: pointer;
		color: var(--cc-fg-muted);
		font-weight: 600;
	}

	.properties dl {
		display: grid;
		grid-template-columns: minmax(80px, max-content) 1fr;
		gap: 4px 14px;
		margin: 8px 0 2px;
	}

	.properties dt {
		color: var(--cc-fg-muted);
	}

	.properties dd {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
		word-break: break-word;
	}

	.chip {
		padding: 0 8px;
		border-radius: 10px;
		background: var(--cc-bg-hover);
	}

	.tag-chip {
		color: var(--cc-accent);
		background: color-mix(in srgb, var(--cc-accent) 14%, transparent);
	}

	.frontmatter-error {
		padding: 6px 10px;
		border-radius: var(--cc-radius-sm);
		background: color-mix(in srgb, #e5484d 15%, transparent);
		color: #e5484d;
	}
</style>
