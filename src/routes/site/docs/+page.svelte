<script lang="ts">
	import { onMount } from 'svelte';
	import { REPOSITORY } from '#lib/app/release-notes.ts';
	import { builtinModules } from '#lib/app/modules.ts';
	import { isTauri } from '#lib/core/platform/platform.ts';
	import { SITE_ROOT } from '#lib/site/bridge.ts';
	import { keyNames } from '#lib/i18n/keys.ts';

	const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

	const sections = [
		{ id: 'start', title: 'Getting started' },
		{ id: 'workbench', title: 'The workbench' },
		{ id: 'files', title: 'Files and folders' },
		{ id: 'editors', title: 'Editors' },
		{ id: 'plugins', title: 'Plugins' },
		{ id: 'customize', title: 'Settings and themes' },
		{ id: 'sync', title: 'Device Sync' },
		{ id: 'live', title: 'Live Share' },
		{ id: 'web', title: 'The web version' },
		{ id: 'shortcuts', title: 'Keyboard shortcuts' },
		{ id: 'data', title: 'Where your data lives' },
		{ id: 'trouble', title: 'Troubleshooting' }
	];

	/** The plugins of this version of CreaCore, by category (the core ones that cannot be turned off left out). */
	const categories = (() => {
		const groups = new Map<string, typeof builtinModules>();
		for (const m of builtinModules) {
			if (m.required) continue;
			const key = m.category ?? 'Other';
			groups.set(key, [...(groups.get(key) ?? []), m]);
		}
		return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
	})();

	const shortcuts: [string, string][] = [
		[`${mod}+Shift+P / F1`, 'Command palette: every action by name'],
		[`${mod}+P`, 'Go to a file, open editor or layout'],
		[`${mod}+S`, 'Save'],
		[`${mod}+Shift+F`, 'Find in Files'],
		[`${mod}+Shift+H`, 'Replace in Files'],
		['F4 / Shift+F4', 'Next or previous search result'],
		[`${mod}+.`, 'Quick fixes at the cursor, in code'],
		[`${mod}+W`, 'Close the editor (or click its tab with the middle mouse button)'],
		[`${mod}+\\`, 'Split the editor to the right'],
		['Ctrl+Tab / Ctrl+Shift+Tab', 'Next or previous editor'],
		[`${mod}+J`, 'Hide or show the bottom panel'],
		[`${mod}+,`, 'Settings'],
		[`${mod}+Shift+X`, 'Plugins'],
		['F11', 'Full screen']
	];

	let current = $state('start');
	let article = $state<HTMLElement>();

	// The section being read is marked in the contents.
	onMount(() => {
		const headings = [...(article?.querySelectorAll('h2[id]') ?? [])];
		const observer = new IntersectionObserver(
			(entries) => {
				const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
				if (visible[0]) current = visible[0].target.id;
			},
			{ rootMargin: '-80px 0px -70% 0px' }
		);
		headings.forEach((h) => observer.observe(h));
		return () => observer.disconnect();
	});
</script>

<svelte:head>
	<title>Documentation · CreaCore</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Documentation</span>
		<h1>How CreaCore works</h1>
		<p class="lead">Everything from the first folder to pairing your phone. New here? The <a href="{SITE_ROOT}/tutorial">tutorial</a> is the faster start.</p>
	</div>
</section>

<div class="container docs">
	<aside class="toc" aria-label="Contents">
		<span class="toc-title">On this page</span>
		{#each sections as s (s.id)}
			<a href="#{s.id}" class:current={current === s.id}>{s.title}</a>
		{/each}
	</aside>

	<article class="prose" bind:this={article}>
		<h2 id="start">Getting started</h2>
		<p>CreaCore runs in three places, and they work the same way:</p>
		<ul>
			<li><strong>Desktop</strong> (Windows, macOS, Linux): download it from the <a href="{REPOSITORY}/releases">releases page</a>. The CreaCore menu at the top left tells you when a new version is out and installs it for you.</li>
			<li><strong>Android</strong>: install the APK from the same page. The phone layout puts one thing on the screen at a time, made for touch.</li>
			<li><strong>Web</strong>: open CreaCore in Chrome, Edge or Firefox. Nothing is installed and nothing is uploaded. You can also install it as an app from the browser's menu so it works offline.</li>
		</ul>
		<p>On first start you see the welcome page with buttons for new files and your recent folders. From there, open a folder and start working.</p>

		<h2 id="workbench">The workbench</h2>
		<p>The window is built from a few parts that are the same everywhere:</p>
		<ul>
			<li><strong>Title bar and menus</strong> at the top: File, View and Help, plus the CreaCore button with the version and what's new.</li>
			<li><strong>Toolbar</strong>: buttons for panels and actions. Right-click it to move it to another side, hide and show buttons, or show them as an icon, as text or both. Add Space puts room between buttons, which you can drag and size. Buttons without use in the open folder are left out; Always Show keeps one. The buttons of an editor's own tools can be hidden and styled too. Show in Tutorial, in the same menu, explains what a button belongs to.</li>
			<li><strong>Side panels</strong>: Explorer, File Explorer, Source Control, Devices and others. Drag a panel's tab to move it to the other side or the bottom.</li>
			<li><strong>Editors</strong> in the middle, as tabs. Drag a tab next to another to split, or use <kbd>{mod}+\</kbd>. A tab can also move to a new window.</li>
			<li><strong>Bottom panel</strong> for output, notifications and the terminal; <kbd>{mod}+J</kbd> hides it.</li>
			<li><strong>Status bar</strong> at the bottom: the current layout, git branch, background tasks and notifications.</li>
		</ul>
		<h3>Layouts and workspaces</h3>
		<p>
			Each kind of editor remembers its own layout: an image can show its layers panel while code shows the outline, and switching tabs switches the panels with it. You can
			save a layout under a name, switch between them from the status bar or <kbd>{mod}+P</kbd>, and reset it from View, Appearance, Reset Layout.
		</p>

		<h2 id="files">Files and folders</h2>
		<p>
			CreaCore works directly on your files: what you save is the file on disk, in its normal format, readable by any other program. Open a folder with File, Open Folder; it appears
			in the <strong>Explorer</strong>, where you can create, rename, move and delete files. The <strong>File Explorer</strong> panel browses the whole device like a file
			manager, with your standard folders and drives.
		</p>
		<p>Dropping or pasting files into the window opens them, even from outside the open folder.</p>
		<ul>
			<li><strong>Find in Files</strong> (<kbd>{keyNames(`${mod}+Shift+F`)}</kbd>) searches the text of the whole folder. Replacing shows every change first and can be undone.</li>
			<li><strong>Local History</strong> keeps earlier versions of the files you save in CreaCore for a month: right-click a file or its tab to compare them and put one back.</li>
			<li><strong>File Tools</strong> rename many files at once, find duplicates and show what takes the space.</li>
			<li><strong>Automations</strong> resize, convert, rename and sort many files with steps you save. You see every result before it is made.</li>
		</ul>

		<h2 id="editors">Editors</h2>
		<p>Opening a file picks the editor that fits it. <strong>Open With</strong> in the file's menu picks another.</p>
		<table>
			<thead><tr><th>Files</th><th>Editor</th></tr></thead>
			<tbody>
				<tr><td>PNG, JPEG, WebP and more</td><td>Image editor: layers, brushes, fill, shapes, text, selections, effects, resizing, background removal, enlarging, reading text, comparison. Photoshop files open with their layers.</td></tr>
				<tr><td>MP4, WebM and more</td><td>Video editor: several tracks, cut, trim, move, speed and volume curves, movement, transitions, captions (also made from speech), export.</td></tr>
				<tr><td>MP3, WAV, M4A and more</td><td>Sound editor: cut, mix, volume and tone, with views of the waveform, notes, spectrogram and loudness. Drag a note or chord to another pitch to tune it.</td></tr>
				<tr><td>.canvas</td><td>Board: notes, pictures, video, models and links on an endless canvas, with lines between them. Obsidian opens the same files.</td></tr>
				<tr><td>CSV, TSV, SQLite</td><td>Table: edit, sort, filter and chart. SQLite files also have a box for SQL.</td></tr>
				<tr><td>.bbmodel, Minecraft models</td><td>3D model editor: cubes, groups, textures, UV and animations, export as image or glTF.</td></tr>
				<tr><td>glTF, OBJ, STL, FBX and more</td><td>3D viewer, with animations and pictures of the model.</td></tr>
				<tr><td>Code and text</td><td>Highlighting, folding, search and replace, go to line, symbols.</td></tr>
				<tr><td>Markdown</td><td>Notes in the style of Obsidian: callouts, [[links]], embeds, math and Mermaid diagrams, with a live preview.</td></tr>
				<tr><td>Tasks</td><td>Every <code>- [ ]</code> in your notes on one board or list. Drag cards between To Do, Doing, Reviewing and Done, or make your own columns. Open a card to write a description in Markdown, add steps, tags and a date, and link files.</td></tr>
				<tr><td>HTML</td><td>Source and a live preview side by side.</td></tr>
				<tr><td>PDF{isTauri() ? ', Word, Excel, PowerPoint' : ''}</td><td>Document viewer{isTauri() ? ' (Office files through LibreOffice, when installed)' : ''}.</td></tr>
			</tbody>
		</table>
		<p>Images keep their undo history even after you close them, so an edit can still be taken back later.</p>
		<h3>Recording</h3>
		<p>
			File, New, Recording opens a studio. Add a screen or window, a camera, microphones, images and texts, and place them in the preview. Several scenes can be prepared and switched
			while recording. The mixer shows how loud each sound is. The recording opens as a video edit; nothing is uploaded.
		</p>

		<h2 id="plugins">Plugins</h2>
		<p>
			Every feature is a plugin you can turn on or off in Plugins (<kbd>{keyNames(`${mod}+Shift+X`)}</kbd>), immediately and without restarting. A plugin that is off adds nothing to the window and
			does no work in the background. These are the plugins in this version of CreaCore:
		</p>
		{#each categories as [category, modules] (category)}
			<h3>{category}</h3>
			<ul class="plugins">
				{#each modules as m (m.id)}
					<li>
						<strong>{m.name}</strong>
						{#if m.enabledByDefault === false}<span class="tag">off at first</span>{/if}
						{#if m.desktopOnly}<span class="tag">app only</span>{/if}
						{#if m.description}<span class="desc">{m.description}</span>{/if}
					</li>
				{/each}
			</ul>
		{/each}

		<h2 id="customize">Settings and themes</h2>
		<p>
			Settings (<kbd>{mod}+,</kbd>) are grouped by feature and searchable; changes apply at once. The theme button picks one of the built-in themes, and the
			<strong>Theme Editor</strong> changes any colour. How fast tooltips appear is a setting too. Keyboard shortcuts can be changed in Help, Keyboard Shortcuts Reference: click a command and press the new keys, one combination or two after each other.
		</p>
		<p>CreaCore speaks English, Dutch, French, German and Spanish. It follows the language of your device; choose another under General in the settings, or at the top of this website.</p>
		<p>Do you make a plugin yourself? Turn on CreaCore Developer Mode in the settings of the desktop app, and F12 opens the developer tools.</p>
		<p>The first start asks what you work with and turns on the plugins for it. <strong>Set Up CreaCore</strong> in the Help menu shows it again.</p>

		<h2 id="sync">Device Sync</h2>
		<p>Device Sync lets CreaCore on your phone and your computer use each other's files, directly over your network.</p>
		<ol>
			<li>Turn on the <strong>Device Sync</strong> plugin (it is on by default on phones), then open <strong>Devices</strong> and turn sync on.</li>
			<li>On one device choose <strong>Show code</strong>. On the other choose <strong>Scan code</strong> or <strong>Enter code</strong>.</li>
			<li>Check that both devices show the same six digits and approve.</li>
			<li>Choose what the other device may do: see your shared folders, edit them, or nothing yet. You can change this any time.</li>
		</ol>
		<p>
			Only folders you share are reachable, and CreaCore's own data never is. Connections are encrypted end to end, and devices are trusted by their key: forgetting one is
			final until you pair it again. Turning sync off disconnects everything.
		</p>
		<ul>
			<li><strong>Send to Device</strong>, in a file's right-click menu, sends it without sharing a folder. The other device asks first and puts it in its Downloads folder.</li>
			<li><strong>Back Up Photos</strong>, on the phone, copies new photos and videos to your computer, once or by itself whenever the two are connected.</li>
			<li><strong>Share the clipboard</strong> is off until you turn it on for the device on both sides. Then text you copy in CreaCore on one can be pasted on the other.</li>
		</ul>
		<div class="callout">
			The web version can pair too: it opens the folders your computer or phone shares with it, connecting directly on the same network without any server, and can send files to them. It shares nothing
			itself.
		</div>

		<h2 id="live">Live Share</h2>
		<p>Live Share lets others work in your folder with you, from the app or from a browser. Nobody needs an account.</p>
		<ol>
			<li>Open the folder and choose <strong>File, Share This Folder</strong>. To share one file only, right-click it.</li>
			<li>Send the link to the other person. It works for 5 minutes; the settings let you choose 1 to 15.</li>
			<li>Both of you see a code of six digits. Compare it, for example in a call, and let them in to view or to edit.</li>
			<li>They are asked whether they trust the folder before anything of it opens.</li>
		</ol>
		<ul>
			<li>Text files are edited together, and undo takes back your own typing only. Other files can be viewed.</li>
			<li><strong>Follow</strong>, next to a name, opens the files that person opens and scrolls along.</li>
			<li>The panel lists what guests changed. Local History keeps what the files were before.</li>
			<li>Files that often hold passwords, such as <code>.env</code>, are hidden, and <code>.git</code> always is. The settings say which names.</li>
			<li>Guests get no terminal, no Git and cannot run anything on your computer. A guest who may edit can change a script though, so look at it before you run it.</li>
			<li>When you open another folder, sharing pauses until you choose to share that one too.</li>
		</ul>
		<p>
			The connection goes directly between your devices and is encrypted, so the people in a session can see each other's internet address. Some networks, often of companies and
			schools, allow no direct connection; try another one, or fill in your own relay server in the settings. The Linux app cannot make these connections; use the web version there.
		</p>

		<h2 id="web">The web version</h2>
		<p>The web version is the same app, running entirely in your browser:</p>
		<ul>
			<li><strong>Browser storage</strong> keeps files inside this browser. They stay until you clear the site's data. Use upload and download to move files in and out.</li>
			<li><strong>Real folders</strong> on your computer can be opened in Chrome and Edge; CreaCore asks the browser for access to that folder only.</li>
			<li>Source control works on your files, but fetching, pulling and pushing need the desktop app.</li>
			<li>A few plugins need the desktop app: Terminal, Accounts, File Converter, File Types, Discord, Project Scripts and API Client among them. Plugins that are app only are marked above.</li>
		</ul>

		<h2 id="shortcuts">Keyboard shortcuts</h2>
		<p>The ones worth knowing. {mod === '⌘' ? '' : 'On a Mac, Ctrl is ⌘.'} The full list, which you can change, is under Help, Keyboard Shortcuts Reference.</p>
		<table>
			<thead><tr><th>Keys</th><th>Does</th></tr></thead>
			<tbody>
				{#each shortcuts as [keys, what] (keys)}
					<tr><td><kbd>{keyNames(keys)}</kbd></td><td>{what}</td></tr>
				{/each}
			</tbody>
		</table>

		<h2 id="data">Where your data lives</h2>
		<p>
			Everything stays on your device. Your files are where you put them. CreaCore's own state (settings, layouts, recent folders, unsaved changes) is kept in its data folder
			on desktop and phone, and in this browser's storage on the web. You need no CreaCore account, and there are no analytics. See the <a href="{SITE_ROOT}/privacy">privacy page</a> for the few
			times CreaCore does go online.
		</p>

		<h2 id="trouble">Troubleshooting</h2>
		<ul>
			<li><strong>A panel or button is gone:</strong> View, Appearance, Reset Layout; or reset the toolbar from its right-click menu.</li>
			<li><strong>A feature is missing:</strong> check that its plugin is on in Plugins.</li>
			<li><strong>Something went wrong:</strong> the Output panel shows the log. Include it when you <a href="{SITE_ROOT}/contact">report a problem</a>.</li>
			<li><strong>Devices do not connect:</strong> both must be on the same network with sync on; on a computer, allow CreaCore through the firewall for private networks.</li>
		</ul>
	</article>
</div>

<style>
	.docs {
		display: grid;
		grid-template-columns: 220px 1fr;
		gap: 56px;
		padding-top: 48px;
		padding-bottom: 48px;
	}
	.toc {
		position: sticky;
		top: 88px;
		align-self: start;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 0.9rem;
	}
	.toc-title {
		margin-bottom: 8px;
		font-size: 0.75rem;
		font-weight: 650;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--site-fg-subtle);
	}
	.toc a {
		padding: 6px 12px;
		border-left: 2px solid var(--site-border);
		color: var(--site-fg-muted);
	}
	.toc a:hover {
		color: var(--site-fg);
		text-decoration: none;
	}
	.toc a.current {
		border-left-color: var(--site-blue);
		color: var(--site-fg);
	}
	.plugins {
		list-style: none;
		padding: 0;
	}
	.plugins li {
		padding: 10px 0;
		border-bottom: 1px solid var(--site-border);
	}
	.plugins .desc {
		display: block;
		margin-top: 2px;
		font-size: 0.92rem;
	}
	.tag {
		margin-left: 8px;
		padding: 1px 8px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.07);
		color: var(--site-fg-subtle);
		font-size: 0.75rem;
		font-weight: 600;
		vertical-align: 2px;
	}
	@media (max-width: 860px) {
		.docs {
			grid-template-columns: 1fr;
			gap: 24px;
		}
		.toc {
			display: none;
		}
	}
</style>
