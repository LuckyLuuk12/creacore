<script lang="ts">
	import { SITE_ROOT } from '#lib/site/bridge.ts';

	const online: [string, string, string][] = [
		['Checking for updates (desktop, Android)', 'GitHub', 'Asks for the latest release when you open the CreaCore menu or choose Check for Updates.'],
		['What\'s new, in the CreaCore menu', 'GitHub', 'Reads the release notes of your version.'],
		['Remove Background, the first time', 'Hugging Face', 'Downloads the model once; your image is processed on your device and never uploaded.'],
		['Captions from speech, the first time', 'Hugging Face', 'Downloads the model once, after asking; the sound is processed on your device and never uploaded.'],
		['Enlarging a picture, the first time', 'Hugging Face', 'Downloads the model once, after asking; the picture never leaves your device.'],
		['API Client plugin', 'The address you write', 'Sends the request you wrote, when you press Send.'],
		['Spotify plugin', 'Spotify', 'Only after you sign in. Your sign-in stays on this device.'],
		['VS Code Extensions plugin', 'Open VSX, nodejs.org', 'Searches and downloads the extensions you install.'],
		['Pushing, pulling and publishing with git', 'The git host you chose', 'Only the repositories you push or pull.'],
		['Discord Rich Presence plugin', 'The Discord app on your computer', 'Shows what you are working on in your Discord status, while the plugin is on.'],
		['Device Sync', 'Your own devices', 'Directly over your network, encrypted. No server in between. Files you send, and copied text if you turn on the shared clipboard, go the same way.'],
		['Live Share, while you share or join', 'CreaCore\'s link service at Cloudflare, and the people in the session', 'The service brings the two of you together and passes on messages it cannot read. It keeps a link for some minutes and no names or files. After that everything goes directly between your devices, which see each other\'s IP address.']
	];
</script>

<svelte:head>
	<title>Privacy · CreaCore</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Legal</span>
		<h1>Privacy</h1>
		<p class="lead">Short version: your files never leave your device unless you send them somewhere yourself, and CreaCore collects nothing about you.</p>
		<p class="muted">Last updated: 28 December 2026</p>
	</div>
</section>

<section class="section">
	<div class="container">
		<article class="prose">
			<h2>What CreaCore collects</h2>
			<p>
				Nothing. There are no accounts, no analytics, no tracking and no advertising. CreaCore does not send your files, what you do in the app or any information about you to
				the people who make it.
			</p>

			<h2>What stays on your device</h2>
			<ul>
				<li><strong>Your files</strong>, where you keep them.</li>
				<li>
					<strong>CreaCore's own state</strong>: settings, layouts, recent folders, undo histories, earlier versions of files (Local History), paired devices and their keys, and your name and picture for Live Share. On desktop and Android this is in CreaCore's
					data folder; in the web version, in this browser's storage for this site.
				</li>
				<li><strong>Sign-ins</strong> you make in CreaCore (git hosts, Spotify): in your system's credential store on desktop, or in this browser on the web.</li>
			</ul>
			<p>Uninstalling the app, or clearing this site's data in your browser, removes them.</p>

			<h2>When CreaCore goes online</h2>
			<p>Only for these features, only when you use them, and only to the service named:</p>
			<table>
				<thead><tr><th>Feature</th><th>Talks to</th><th>What for</th></tr></thead>
				<tbody>
					{#each online as [feature, who, why] (feature)}
						<tr><td>{feature}</td><td>{who}</td><td>{why}</td></tr>
					{/each}
				</tbody>
			</table>
			<p>Those services see what any website sees when you visit it, such as your IP address, and their own privacy policies apply.</p>

			<h2>The web version and this website</h2>
			<p>
				The web version and this website are plain files served by Cloudflare. Like any web host, Cloudflare handles your IP address and the pages requested in order to deliver
				them, under its own privacy policy. The only code CreaCore runs there is the link service of Live Share, described above. CreaCore sets no cookies.
			</p>

			<h2>Children</h2>
			<p>CreaCore collects no personal information from anyone, including children.</p>

			<h2>Changes and questions</h2>
			<p>If this ever changes, this page changes first, with a new date. Questions are welcome through the <a href="{SITE_ROOT}/contact">contact page</a>.</p>
		</article>
	</div>
</section>
