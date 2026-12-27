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
 *   bun scripts/build-convert.ts --programs also build the program maker (see below)
 *
 * Large tools go to src-tauri/resources/convert-optional instead: the app
 * downloads them when needed (scripts/convert-tools.ts, docs/decisions/0069).
 * One of them, the program maker (HTML to .exe and such), is left out unless
 * this runs on GitHub or with --programs: antivirus programs remove its files.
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
import { pathToFileURL } from 'node:url';
import { readManifest, splitTools, STUBS, TOOLS } from './convert-tools.ts';
import { retry, WAITS } from './retry.ts';

/** The p2r3/convert commit to build. Raise it to update. */
export const COMMIT = 'a88d379a82cca0d967f556c3b58d1dd2cf7e37bc';
const REPO = 'https://github.com/p2r3/convert';

const root = resolve(import.meta.dir, '..');
const work = process.env.CREACORE_CONVERT_CACHE ?? join(homedir(), '.cache', 'creacore', 'p2r3-convert');
const out = join(root, 'src-tauri', 'resources', 'convert');
const optionalOut = join(root, 'src-tauri', 'resources', 'convert-optional');
const bridge = join(root, 'src', 'lib', 'modules', 'converter', 'p2r3', 'bridge.js');
const stampFile = join(out, '.creacore-build');

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const optional = args.has('--optional');
const programs = !!process.env.CI || args.has('--programs');
/** The dev server does not wait for a server that is down: it starts without the converter. */
const waits = optional ? [] : WAITS;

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
	const hash = createHash('sha256').update(readFileSync(bridge)).update(readFileSync(join(import.meta.dir, 'convert-tools.ts')));
	return `${COMMIT}\n${hash.digest('hex')}\n`;
}

function upToDate(): boolean {
	if (!existsSync(stampFile) || readFileSync(stampFile, 'utf8') !== stamp()) return false;
	const manifest = readManifest(out);
	if (!manifest || !manifest.tools.every((tool) => existsSync(join(optionalOut, tool.asset)))) return false;
	return !programs || manifest.tools.some((tool) => tool.id === 'programs');
}

/** Changes a file of the checkout, which every build starts from fresh. */
function patch(file: string, from: string, to: string) {
	const path = join(work, file);
	const text = readFileSync(path, 'utf8');
	if (!text.includes(from)) throw new Error(`${file} of p2r3/convert changed: "${from}" is gone.`);
	writeFileSync(path, text.replace(from, to));
}

/** Gets p2r3/convert's tools ready, without the program maker's files when it is left out. */
async function assemble() {
	let names: string[] = [];
	if (!programs) {
		const recipe = (await import(pathToFileURL(join(work, 'recipe', 'requirements.config.ts')).href)) as { default: { name: string; optional?: boolean }[] };
		names = recipe.default.filter((r) => !r.optional && !STUBS.some((s) => s.requirement === r.name)).map((r) => r.name);
	}
	// A new try only does the tools that failed: the finished ones are kept.
	retry('Getting its tools', () => run('bun', ['run', 'build:assemble', ...names], work), waits);
	// Tools it leaves out of a desktop build, by requirement.
	if (!programs) patch('vite.config.js', '  clang: ["clang"],', ['  clang: ["clang"],', ...STUBS.map((s) => `  ${s.requirement}: ["${s.handler}"],`)].join('\n'));
	// The bridge plans routes with a second graph, one that has the tools that are not downloaded.
	patch('src/main.ts', 'const graphReady = createGraph()', 'Object.assign(window, { createGraph });\nconst graphReady = createGraph()');
}

async function build() {
	if (!force && upToDate()) {
		console.log('p2r3/convert is up to date.');
		return;
	}

	// Check out the pinned commit.
	if (!existsSync(join(work, '.git'))) {
		mkdirSync(work, { recursive: true });
		git(['init', '-q'], work);
		git(['remote', 'add', 'origin', REPO], work);
	}
	retry('Fetching p2r3/convert', () => git(['fetch', '-q', '--depth', '1', 'origin', COMMIT], work), waits);
	git(['checkout', '-q', '--force', COMMIT], work);
	git(['clean', '-q', '-fdx', '-e', 'node_modules', '-e', 'built', '-e', '.cache'], work);

	// Its own dependencies, tools and build. Leaving out the optional ones
	// (clang, about 140 MB) as its desktop build does.
	retry('Installing its packages', () => run('bun', ['install', '--frozen-lockfile'], work), waits);
	await assemble();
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
	const tools = programs ? TOOLS : TOOLS.filter((t) => t.id !== 'programs');
	if (existsSync(join(out, 'cache.json'))) {
		const manifest = await splitTools(out, optionalOut, tools);
		for (const tool of manifest.tools) console.log(`${tool.label}: ${(tool.size / 1e6).toFixed(1)} MB, ${(tool.download / 1e6).toFixed(1)} MB to download`);
	} else {
		// Without the list the page asks every tool for its formats, so they all have to be there.
		if (process.env.CI) throw new Error('The converter needs its format cache to leave tools out.');
		rmSync(optionalOut, { recursive: true, force: true });
	}
	writeFileSync(join(out, '.gitkeep'), '');
	writeFileSync(stampFile, stamp());
	console.log(`p2r3/convert ${COMMIT.slice(0, 7)} built into ${out} (${readdirSync(out).length} entries).`);
}

try {
	await build();
} catch (error) {
	if (!optional) throw error;
	console.warn('\nCould not build p2r3/convert; the converter falls back to the installed tools.\n', error);
}
