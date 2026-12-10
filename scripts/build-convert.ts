/**
 * Builds p2r3/convert (https://github.com/p2r3/convert, "Convert to it!")
 * at a pinned commit and puts the web build in src-tauri/resources/convert,
 * where the app serves it through the `p2r3` URL scheme and the dev server
 * under /__p2r3/. CreaCore's converter calls it through a small bridge
 * (src/lib/modules/converter/p2r3/bridge.js). See docs/decisions/0038.
 *
 *   bun scripts/build-convert.ts            build when the commit or bridge changed
 *   bun scripts/build-convert.ts --force    build again
 *   bun scripts/build-convert.ts --optional warn instead of failing (dev server)
 *
 * The checkout lives in ~/.cache/creacore/p2r3-convert (or
 * $CREACORE_CONVERT_CACHE), outside this project: inside it, p2r3/convert's
 * Vite build would also read CreaCore's tsconfig.json, which needs
 * `svelte-kit sync` first. The first build downloads about 600 npm
 * packages and the prebuilt tools (ffmpeg, pandoc and others).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** The p2r3/convert commit to build. Raise it to update. */
export const COMMIT = 'a88d379a82cca0d967f556c3b58d1dd2cf7e37bc';
const REPO = 'https://github.com/p2r3/convert';

const root = resolve(import.meta.dir, '..');
const work = process.env.CREACORE_CONVERT_CACHE ?? join(homedir(), '.cache', 'creacore', 'p2r3-convert');
const out = join(root, 'src-tauri', 'resources', 'convert');
const bridge = join(root, 'src', 'lib', 'modules', 'converter', 'p2r3', 'bridge.js');
const stampFile = join(out, '.creacore-build');

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const optional = args.has('--optional');

function run(command: string, commandArgs: string[], cwd: string, env: Record<string, string> = {}) {
	console.log(`> ${command} ${commandArgs.join(' ')}`);
	execFileSync(command, commandArgs, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' });
}

/** git, using the Windows certificate store on Windows (like browsers do). */
function git(gitArgs: string[], cwd: string) {
	run('git', [...(process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : []), ...gitArgs], cwd);
}

/** A Chrome or Edge for building the format cache, when puppeteer has none of its own. */
function browserPath(): string | undefined {
	if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
	const candidates =
		process.platform === 'win32'
			? [
					'C:/Program Files/Google/Chrome/Application/chrome.exe',
					'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
					'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
					'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
				]
			: process.platform === 'darwin'
				? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
				: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
	return candidates.find((path) => existsSync(path));
}

function stamp(): string {
	return `${COMMIT}\n${createHash('sha256').update(readFileSync(bridge)).digest('hex')}\n`;
}

function build() {
	if (!force && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp()) {
		console.log('p2r3/convert is up to date.');
		return;
	}

	// Check out the pinned commit.
	if (!existsSync(join(work, '.git'))) {
		mkdirSync(work, { recursive: true });
		git(['init', '-q'], work);
		git(['remote', 'add', 'origin', REPO], work);
	}
	git(['fetch', '-q', '--depth', '1', 'origin', COMMIT], work);
	git(['checkout', '-q', '--force', COMMIT], work);
	git(['clean', '-q', '-fdx', '-e', 'node_modules', '-e', 'built', '-e', '.cache'], work);

	// Its own dependencies, tools and build. Leaving out the optional ones
	// (clang, about 140 MB) as its desktop build does.
	run('bun', ['install', '--frozen-lockfile'], work);
	run('bun', ['run', 'build:assemble'], work);
	run('bun', ['x', 'vite', 'build'], work, { IS_DESKTOP: 'true' });

	// The list of formats every tool supports. Without it the page starts
	// every tool when it opens, which takes long.
	try {
		const browser = browserPath();
		run('bun', ['run', 'buildCache.js', 'dist/cache.json', '--minify'], work, browser ? { PUPPETEER_EXECUTABLE_PATH: browser } : {});
	} catch (error) {
		console.warn('Could not build the format cache; the converter will start slower.', error);
	}

	// Copy the build and add the bridge. mini-coi registers a service worker
	// for cross-origin isolation, which an embedded page cannot get anyway.
	rmSync(out, { recursive: true, force: true });
	cpSync(join(work, 'dist'), out, { recursive: true });
	rmSync(join(out, 'mini-coi.js'), { force: true });
	cpSync(bridge, join(out, 'creacore-bridge.js'));
	let html = readFileSync(join(out, 'index.html'), 'utf8');
	html = html.replace(/<script src="\.\/mini-coi\.js"><\/script>\s*/, '');
	// A classic script in <head> runs before the app's module scripts.
	html = html.replace('<head>', '<head>\n    <script src="./creacore-bridge.js"></script>');
	writeFileSync(join(out, 'index.html'), html);
	writeFileSync(join(out, '.gitkeep'), '');
	writeFileSync(stampFile, stamp());
	console.log(`p2r3/convert ${COMMIT.slice(0, 7)} built into ${out} (${readdirSync(out).length} entries).`);
}

try {
	build();
} catch (error) {
	if (!optional) throw error;
	console.warn('\nCould not build p2r3/convert; the converter falls back to the installed tools.\n', error);
}
