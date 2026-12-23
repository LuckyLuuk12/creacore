<script lang="ts">
	import AArrowDown from '@lucide/svelte/icons/a-arrow-down';
	import AArrowUp from '@lucide/svelte/icons/a-arrow-up';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import List from '@lucide/svelte/icons/list';
	import { onDestroy, untrack } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { nativeErrorMessage, readBytes } from '#lib/app/native-project.ts';
	import { openExternalUrl } from '#lib/app/native.ts';
	import CleanPage from '#lib/components/ui/CleanPage.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { isMobile } from '#lib/core/platform/platform.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { placesOf } from './places';
	import { chapterPage, openEpub, pathOf, searchBook, type Book, type Hit } from './epub';

	let { editor }: EditorProps = $props();
	const app = getApp();
	const path = untrack(() => editor.document.resource!);

	const store = placesOf(app);

	let book = $state.raw<Book>();
	let error = $state<string>();
	let chapter = $state(0);
	let part = $state(0);
	let query = $state('');
	let narrow = $state(isMobile);
	let sideOpen = $state(false);
	let width = $state(0);
	let scroller = $state<HTMLElement>();
	/** Where to go once the page is drawn. */
	let goal: { part?: number; anchor?: string; hit?: Hit } = {};
	let page: HTMLElement | undefined;
	const urls = new Map<string, string>();
	const setting = <K extends 'ebooks.fontSize' | 'ebooks.font' | 'ebooks.colors' | 'ebooks.width' | 'ebooks.contents'>(key: K) => app.settings.get(key);

	void (async () => {
		try {
			const [bytes] = await Promise.all([readBytes(path), store.load()]);
			const opened = await openEpub(new Uint8Array(bytes));
			const [at, how] = store.value.places[path] ?? [0, 0];
			chapter = Math.min(Math.max(0, Math.trunc(at) || 0), opened.chapters.length - 1);
			goal = { part: how };
			book = opened;
		} catch (e) {
			error = nativeErrorMessage(e);
		}
	})();
	onDestroy(() => {
		for (const url of urls.values()) URL.revokeObjectURL(url);
		void store.flush().catch(() => undefined);
	});

	$effect(() => {
		narrow = width > 0 && width < 640;
	});
	const side = $derived(narrow ? sideOpen : setting('ebooks.contents'));
	const toggleSide = () => (narrow ? (sideOpen = !sideOpen) : app.settings.set('ebooks.contents', !side));

	const shown = $derived(book && chapterPage(book, chapter));
	const from = $derived(book?.chapters[chapter]?.path ?? '');
	const total = $derived(book?.chapters.reduce((n, c) => n + c.size, 0) ?? 1);
	const done = $derived(book ? (book.chapters.slice(0, chapter).reduce((n, c) => n + c.size, 0) + book.chapters[chapter]!.size * part) / total : 0);
	/** The heading one is at. */
	let heading = $state(-1);
	function findHeading(): number {
		const root = page?.getRootNode() as ShadowRoot | undefined;
		const line = (scroller?.getBoundingClientRect().top ?? 0) + 80;
		return book!.contents.findLastIndex((h) => h.chapter < chapter || (h.chapter === chapter && (!h.anchor || (root?.getElementById(h.anchor)?.getBoundingClientRect().top ?? -Infinity) <= line)));
	}
	const hits = $derived(book && query.trim().length > 1 ? searchBook(book, query) : undefined);

	function resolve(url: string): string | undefined {
		if (/^[a-z][\w+.-]*:/i.test(url)) return undefined;
		const target = pathOf(from, url).path;
		const bytes = book?.files.get(target);
		if (!bytes) return undefined;
		let made = urls.get(target);
		if (!made) {
			const type = book!.types.get(target) || (/\.svg$/i.test(target) ? 'image/svg+xml' : /\.png$/i.test(target) ? 'image/png' : 'image/jpeg');
			if (!type.startsWith('image/')) return undefined;
			made = URL.createObjectURL(new Blob([bytes.slice()], { type }));
			urls.set(target, made);
		}
		return made;
	}
	/** Rules of the book are for its own colours; in others only the shape counts. */
	const own = $derived.by(() => {
		const colors = setting('ebooks.colors');
		const font = setting('ebooks.font');
		const inks = { app: ['var(--cc-fg)', 'var(--cc-accent)'], paper: ['#111', '#0b57d0'], sepia: ['#4b3621', '#8a4b08'] }[colors];
		return `${colors === 'app' ? '' : ':host{color-scheme:light}'}.page{font-size:${setting('ebooks.fontSize')}px;line-height:1.6;color:${inks[0]};margin:0!important;padding:0!important;${font === 'book' ? 'font-family:Georgia,serif;' : ''}}
a{color:${inks[1]}}
${colors === 'paper' ? '' : `.page{background:none!important}.page *:not(svg *){color:inherit!important;background-color:transparent!important;border-color:currentColor!important}.page a[href]{color:${inks[1]}!important}`}
${font === 'book' ? '' : `.page,.page *:not(pre,code,pre *){font-family:${font === 'serif' ? 'Georgia,"Times New Roman",serif' : 'var(--cc-font-ui, system-ui, sans-serif)'}!important}`}
pre{white-space:pre-wrap}`;
	});

	function go(to: number, at: typeof goal = { part: 0 }) {
		if (!book || to < 0 || to >= book.chapters.length) return;
		sideOpen = false;
		goal = at;
		if (to === chapter) arrive();
		else chapter = to;
	}
	function ready(next: HTMLElement) {
		page = next;
		// Pictures move what is below them, so the place is found again when they are there.
		const pictures = [...next.querySelectorAll('img')].filter((i) => !i.complete);
		const wanted = goal;
		arrive();
		if (pictures.length) void Promise.allSettled(pictures.map((i) => i.decode())).then(() => page === next && goal === wanted && arrive());
	}
	function arrive() {
		if (!scroller || !page) return;
		if (goal.hit) return showHit(goal.hit);
		const root = page.getRootNode() as ShadowRoot;
		const target = goal.anchor && (root.getElementById(goal.anchor) ?? root.querySelector(`[name="${CSS.escape(goal.anchor)}"]`));
		if (target) target.scrollIntoView({ block: 'start' });
		else scroller.scrollTop = (goal.part ?? 0) * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
		scrolled();
	}
	/** Finds the words again in the page that is drawn, and marks them. */
	function showHit(hit: Hit) {
		const texts: Text[] = [];
		const walker = document.createTreeWalker(page!, NodeFilter.SHOW_TEXT, (n) => (n.parentElement?.closest('style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
		while (walker.nextNode()) texts.push(walker.currentNode as Text);
		let all = '';
		const places: [Text, number][] = [];
		for (const node of texts)
			for (let i = 0; i < node.data.length; i++) {
				const space = /\s/.test(node.data[i]!);
				if (space && /\s$/.test(all)) continue;
				all += space ? ' ' : node.data[i]!.toLowerCase().slice(0, 1);
				places.push([node, i]);
			}
		const needle = hit.match.toLowerCase();
		let at = -1;
		for (let n = 0; n <= hit.nth; n++) {
			const next = all.indexOf(needle, at < 0 ? 0 : at + needle.length);
			if (next < 0) break;
			at = next;
		}
		const [first, last] = [places[at], places[at + needle.length - 1]];
		if (at < 0 || !first || !last) return;
		const range = document.createRange();
		range.setStart(...first);
		range.setEnd(last[0], last[1] + 1);
		const box = range.getBoundingClientRect();
		scroller!.scrollTop += box.top - scroller!.getBoundingClientRect().top - scroller!.clientHeight / 3;
		getSelection()?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
		scrolled();
	}

	function scrolled() {
		if (!scroller || !book) return;
		heading = findHeading();
		const room = scroller.scrollHeight - scroller.clientHeight;
		part = room > 0 ? Math.min(1, scroller.scrollTop / room) : chapter === book.chapters.length - 1 ? 1 : 0;
		store.update((data) => {
			// The latest ones stay when there get to be many.
			const { [path]: _, ...others } = data.places;
			return { places: { ...Object.fromEntries(Object.entries(others).slice(-499)), [path]: [chapter, Math.round(part * 10_000) / 10_000] as [number, number] } };
		});
	}
	function follow(href: string) {
		if (/^https?:/i.test(href)) return void openExternalUrl(href).catch((e: unknown) => app.notifications.warn('The link cannot be opened', nativeErrorMessage(e)));
		if (/^[a-z][\w+.-]*:/i.test(href)) return;
		const to = pathOf(from, href);
		const index = book!.chapters.findIndex((c) => c.path === to.path);
		if (index >= 0) go(index, to.anchor ? { anchor: to.anchor } : { part: 0 });
	}
	function key(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey) {
			if (event.key.toLowerCase() !== 'f' || event.altKey) return;
			if (!side) toggleSide();
			requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`#book-${CSS.escape(editor.viewId)} .find input`)?.focus());
		} else if (event.altKey || !scroller || event.target !== scroller) return;
		else if (event.key === 'ArrowLeft') go(chapter - 1);
		else if (event.key === 'ArrowRight') go(chapter + 1);
		else if ((event.key === ' ' || event.key === 'PageDown') && !event.shiftKey && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) go(chapter + 1);
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
	const larger = (by: number) => app.settings.set('ebooks.fontSize', Math.min(40, Math.max(10, setting('ebooks.fontSize') + by)));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="reader" id="book-{editor.viewId}" bind:clientWidth={width} onkeydown={key}>
	{#if error}<EmptyState title="The book cannot be opened">{error}</EmptyState>
	{:else if book && shown}
		<HideableGroup group="ebooks.toolbar" label="Book Toolbar">
			<div class="bar">
				<IconButton icon={List} size={16} label="Contents and Search" active={side} onclick={toggleSide} />
				<IconButton icon={ChevronLeft} size={16} label="Previous Part" disabled={chapter === 0} onclick={() => go(chapter - 1)} />
				<IconButton icon={ChevronRight} size={16} label="Next Part" disabled={chapter === book.chapters.length - 1} onclick={() => go(chapter + 1)} />
				<span class="title" title={book.author ? `${book.title}, ${book.author}` : book.title}><b>{book.title}</b>{#if book.author}<span>{book.author}</span>{/if}</span>
				<Hideable id="ebooks.size" label="Letter Size">
					<span class="group"><IconButton icon={AArrowDown} size={16} label="Smaller Letters" onclick={() => larger(-1)} /><IconButton icon={AArrowUp} size={16} label="Larger Letters" onclick={() => larger(1)} /></span>
				</Hideable>
				<Hideable id="ebooks.font" label="Letters">
					<Select small label="Letters" value={setting('ebooks.font')} onchange={(v) => app.settings.set('ebooks.font', v)} options={[{ value: 'book', label: "Book's letters" }, { value: 'serif', label: 'Serif' }, { value: 'sans', label: 'Sans' }]} />
				</Hideable>
				<Hideable id="ebooks.colors" label="Colours">
					<Select small label="Colours" value={setting('ebooks.colors')} onchange={(v) => app.settings.set('ebooks.colors', v)} options={[{ value: 'app', label: 'App colours' }, { value: 'paper', label: 'Paper' }, { value: 'sepia', label: 'Sepia' }]} />
				</Hideable>
			</div>
		</HideableGroup>
		<div class="main">
			{#if side}
				<nav class:over={narrow} aria-label="Contents">
					<div class="find"><SearchInput bind:value={query} placeholder="Find in the book" label="Find in the book" /></div>
					<ul>
						{#if hits}
							{#each hits as hit, i (i)}
								<li><button type="button" class="hit" onclick={() => go(hit.chapter, { hit })}>{hit.before}<mark>{hit.match}</mark>{hit.after}</button></li>
							{:else}<li class="none">Nothing found</li>{/each}
						{:else}
							{#each book.contents as h, i (i)}
								<li><button type="button" class:current={i === heading} style:padding-left="{10 + Math.min(h.level, 6) * 14}px" onclick={() => go(h.chapter, h.anchor ? { anchor: h.anchor } : { part: 0 })}>{h.title}</button></li>
							{/each}
						{/if}
					</ul>
				</nav>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroller {setting('ebooks.colors')}" role="document" aria-label={book.title} tabindex="0" bind:this={scroller} onscroll={scrolled} {@attach (el: HTMLElement) => el.focus({ preventScroll: true })}>
				<div class="sheet" style:max-width="{setting('ebooks.width')}px">
					<CleanPage html={shown.html} css={shown.css} {own} {resolve} onlink={follow} onready={ready} />
					{#if chapter < book.chapters.length - 1}<button type="button" class="next" onclick={() => go(chapter + 1)}>Next part</button>{/if}
				</div>
			</div>
		</div>
		<footer><progress value={done} max="1" aria-label="How far in the book"></progress><span>{Math.round(done * 100)}%</span></footer>
	{/if}
</div>

<style>
	.reader {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.bar,
	footer {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-sm);
	}
	.group {
		display: inline-flex;
	}
	.title {
		flex: 1 1 100px;
		min-width: 0;
		overflow: hidden;
		text-align: center;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title span {
		margin-left: 8px;
		color: var(--cc-fg-subtle);
	}
	.main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}
	nav {
		display: flex;
		flex: none;
		flex-direction: column;
		width: 250px;
		border-right: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel, var(--cc-bg-elevated));
	}
	nav.over {
		position: absolute;
		z-index: 2;
		inset: 0 40px 0 0;
		width: auto;
		box-shadow: 0 0 30px rgb(0 0 0 / 0.4);
	}
	.find {
		padding: 8px;
	}
	ul {
		flex: 1;
		min-height: 0;
		margin: 0;
		padding: 0 0 8px;
		overflow: auto;
		list-style: none;
	}
	li button {
		width: 100%;
		padding: 5px 10px;
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-sm);
		text-align: left;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	li button.current {
		background: var(--cc-bg-active, var(--cc-bg-hover));
		font-weight: 600;
	}
	.hit {
		color: var(--cc-fg-muted, var(--cc-fg));
	}
	mark {
		background: rgb(255 200 0 / 0.35);
		color: inherit;
	}
	.none {
		padding: 5px 10px;
		color: var(--cc-fg-subtle);
	}
	.scroller {
		flex: 1;
		min-width: 0;
		overflow: auto;
		outline: none;
	}
	.scroller.paper {
		background: #fff;
		color: #111;
	}
	.scroller.sepia {
		background: #f4ecd8;
		color: #4b3621;
	}
	.sheet {
		margin: 0 auto;
		padding: 32px 24px 64px;
	}
	.next {
		display: block;
		margin: 48px auto 0;
		padding: 8px 20px;
		border: var(--cc-border-width) solid currentColor;
		border-radius: var(--cc-radius-md);
		background: none;
		color: inherit;
		font: inherit;
		opacity: 0.7;
	}
	.next:hover {
		opacity: 1;
	}
	footer {
		gap: 8px;
		border-top: var(--cc-border-width) solid var(--cc-border);
		border-bottom: none;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	progress {
		flex: 1;
		height: 4px;
		accent-color: var(--cc-accent);
	}
</style>
