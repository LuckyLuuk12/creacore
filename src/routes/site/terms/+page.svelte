<script lang="ts">
	import { REPOSITORY } from '#lib/app/release-notes.ts';
	import { SITE_ROOT } from '#lib/site/bridge.ts';
</script>

<svelte:head>
	<title>Terms of use · CreaCore</title>
</svelte:head>

<section class="page-hero">
	<div class="container">
		<span class="eyebrow">Legal</span>
		<h1>Terms of use</h1>
		<p class="muted">Last updated: 22 December 2026</p>
	</div>
</section>

<section class="section">
	<div class="container">
		<article class="prose">
			<p>
				These terms apply to CreaCore: the desktop and Android apps, the web version and this website. By using CreaCore you agree to them. If you do not agree, please do not
				use it.
			</p>

			<h2>What CreaCore is</h2>
			<p>
				CreaCore is a free, open-source creative workspace that is still in development. It runs on your own device and works on your own files. It has no accounts and no
				paid plans.
			</p>

			<h2>Your files and your work</h2>
			<p>
				What you make with CreaCore is yours. CreaCore does not claim any right to your files and does not send them anywhere, except where you tell it to (for example when you
				push to a git host you chose, or share a folder with a device you paired). See the <a href="{SITE_ROOT}/privacy">privacy page</a> for details.
			</p>
			<p>
				You are responsible for what you create and for having the right to use the material you edit, such as images, music, video and models made by others.
			</p>

			<h2>Keep backups</h2>
			<p>
				CreaCore edits real files. Like any editor, it can contain mistakes that damage or lose data, and files kept in a browser's storage disappear if the browser's site data is
				cleared. Keep backups of anything that matters.
			</p>

			<h2>No warranty</h2>
			<p>
				CreaCore is provided "as is", without warranty of any kind, express or implied, including fitness for a particular purpose. As far as the law allows, the people who make
				CreaCore are not liable for any loss or damage that comes from using it, including lost data, lost profits or interrupted work.
			</p>

			<h2>Other services</h2>
			<p>
				Some features connect to services run by others, such as GitHub, Spotify, Hugging Face and Open VSX, only when you use those features. Their own terms and privacy
				policies apply to what you do there.
			</p>

			<h2>Fair use</h2>
			<p>Do not use CreaCore to break the law, to harm other people or their devices, or to get into devices or folders you have not been given access to.</p>

			<h2>Open source</h2>
			<p>
				The source code is on <a href={REPOSITORY}>GitHub</a>. Parts of CreaCore come from other open-source projects, each under its own license, listed in the
				<a href="{REPOSITORY}/blob/master/THIRD_PARTY_NOTICES.md">third-party notices</a>.
			</p>

			<h2>Changes</h2>
			<p>These terms can change as CreaCore develops. The date at the top shows the latest version. Using CreaCore after a change means you accept the new terms.</p>

			<h2>Questions</h2>
			<p>See the <a href="{SITE_ROOT}/contact">contact page</a>.</p>
		</article>
	</div>
</section>
