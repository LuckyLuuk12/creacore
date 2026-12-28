/**
 * Builds the web version (docs/decisions/0044) into build-web/, ready for
 * Cloudflare (wrangler.jsonc serves it as static files; worker/ only runs for /api/):
 *
 *   bun scripts/build-web.ts
 *
 * - `vite build` with VITE_TARGET=web (registers the service worker) and
 *   the version shown in About;
 * - the web app manifest and its icons, linked from index.html;
 * - _headers with a strict Content Security Policy. SvelteKit starts the
 *   app with an inline script, so its hash is allowed, nothing else inline;
 * - a check that no file exceeds Cloudflare's 25 MiB limit per file.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { FRAME_HASH } from '../src/lib/modules/plugin-host/frame.ts';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const out = join(root, 'build-web');
const MAX_FILE = 25 * 1024 * 1024;

function git(...args: string[]): string | undefined {
	try {
		return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
	} catch {
		return undefined;
	}
}

const base = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')).version as string;
const commit = git('rev-parse', '--short', 'HEAD');
const version = commit ? `${base}+${commit}` : base;

console.log(`Building CreaCore web ${version}`);
execFileSync('bunx', ['vite', 'build'], {
	cwd: root,
	stdio: 'inherit',
	shell: process.platform === 'win32',
	env: {
		...process.env,
		VITE_TARGET: 'web',
		VITE_APP_VERSION: version,
		CREACORE_OUT: 'build-web',
		// The same optional built-in Spotify client ID as the desktop build (spotify.rs).
		VITE_SPOTIFY_CLIENT_ID: process.env.CREACORE_SPOTIFY_CLIENT_ID ?? ''
	}
});

// ---- manifest and icons -------------------------------------------------------------

mkdirSync(join(out, 'icons'), { recursive: true });
copyFileSync(join(root, 'src-tauri', 'icons', 'android', 'mipmap-xxxhdpi', 'ic_launcher.png'), join(out, 'icons', 'icon-192.png'));
copyFileSync(join(root, 'src-tauri', 'icons', 'icon.png'), join(out, 'icons', 'icon-512.png'));

const THEME = '#131418';
const manifest = {
	name: 'CreaCore',
	short_name: 'CreaCore',
	description: 'Modular workspace for creative and productivity work. Your files stay on your device.',
	id: '/',
	start_url: '/',
	scope: '/',
	display: 'standalone',
	background_color: THEME,
	theme_color: THEME,
	icons: [
		{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
		{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }
	]
};
writeFileSync(join(out, 'manifest.webmanifest'), `${JSON.stringify(manifest, null, '\t')}\n`);

const indexPath = join(out, 'index.html');
let index = readFileSync(indexPath, 'utf8');
index = index.replace(
	'<title>',
	[
		'<link rel="manifest" href="/manifest.webmanifest" />',
		`<meta name="theme-color" content="${THEME}" />`,
		'<meta name="description" content="CreaCore in the browser. Your files stay on your device." />',
		'<link rel="apple-touch-icon" href="/icons/icon-192.png" />',
		'<title>'
	].join('\n\t\t')
);
writeFileSync(indexPath, index);

// Where Spotify sends the sign-in popup back (modules/spotify/web-backend.ts).
// Its script is a file of its own, so the Content Security Policy needs no exception.
writeFileSync(
	join(out, 'spotify-callback.html'),
	`<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width" />
<title>Spotify sign-in</title>
<body style="font: 16px system-ui; background: ${THEME}; color: #eee; display: grid; place-items: center; height: 90vh">
<p id="message">Finishing sign-in...</p>
<script src="/spotify-callback.js"></script>
</body>
</html>
`
);
writeFileSync(
	join(out, 'spotify-callback.js'),
	`const query = new URLSearchParams(location.search);
new BroadcastChannel('creacore-spotify').postMessage({ state: query.get('state'), code: query.get('code'), error: query.get('error') });
document.getElementById('message').textContent = query.get('error') ? 'Sign-in was cancelled. You can close this window.' : 'Signed in. You can close this window and go back to CreaCore.';
history.replaceState(null, '', location.pathname);
setTimeout(() => window.close(), 400);
`
);

// ---- security headers ---------------------------------------------------------------

const hashes = [...index.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
	.map((m) => m[1]!)
	.filter((code) => code.trim())
	.map((code) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
// The frame installed plugins run in.
hashes.push(`'${FRAME_HASH}'`);

const csp = [
	"default-src 'self'",
	`script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`.trim(),
	"worker-src 'self' blob:",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' https: blob: data:",
	"media-src 'self' blob: data:",
	"font-src 'self' data:",
	// Models for Remove Background; Spotify's sign-in and Web API; versions and repositories for project templates.
	"connect-src 'self' wss://creacore.kablan.nl blob: data: https://huggingface.co https://*.huggingface.co https://*.hf.co https://accounts.spotify.com https://api.spotify.com https://api.github.com https://raw.githubusercontent.com https://registry.npmjs.org https://fill.papermc.io https://meta.fabricmc.net https://maven.fabricmc.net https://maven.neoforged.net",
	// Previews run in sandboxed frames without the site's origin (HtmlPreview.svelte).
	"frame-src 'self' blob: data:",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'"
].join('; ');

const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()

/_app/immutable/*
  Cache-Control: public, max-age=31536000, immutable

/service-worker.js
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache
`;
writeFileSync(join(out, '_headers'), headers);

// ---- checks -----------------------------------------------------------------------

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}
const all = files(out);
const tooBig = all.filter((f) => statSync(f).size > MAX_FILE);
if (tooBig.length) {
	console.error(`Files over Cloudflare's 25 MiB limit:\n${tooBig.map((f) => `  ${relative(out, f)}`).join('\n')}`);
	process.exit(1);
}
const total = all.reduce((sum, f) => sum + statSync(f).size, 0);
console.log(`Web build ready in build-web/: ${all.length} files, ${(total / 1024 / 1024).toFixed(1)} MiB, ${hashes.length} inline script(s) allowed`);
