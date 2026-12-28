/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { transform, wanted } from './scripts/i18n/transform.ts';
import { extname, join, normalize, relative, resolve } from 'node:path';

// Tauri expects a fixed dev-server port and serves the static build output.
// See https://v2.tauri.app/start/frontend/sveltekit/
const host = process.env.TAURI_DEV_HOST;
/** The web version (scripts/build-web.ts, docs/decisions/0044). */
const web = process.env.VITE_TARGET === 'web';

/**
 * Serves the p2r3/convert build (scripts/build-convert.ts) under /__p2r3/ on
 * the dev server, so the converter also works in the browser preview. The
 * app serves it through the `p2r3` URL scheme instead.
 */
function p2r3Convert(): Plugin {
	const root = resolve('src-tauri/resources/convert');
	/** Files of the tools the app downloads (scripts/convert-tools.ts). */
	const optional = resolve('src-tauri/resources/convert-optional/files');
	const types: Record<string, string> = {
		'.html': 'text/html; charset=utf-8',
		'.js': 'text/javascript; charset=utf-8',
		'.mjs': 'text/javascript; charset=utf-8',
		'.css': 'text/css; charset=utf-8',
		'.json': 'application/json',
		'.wasm': 'application/wasm',
		'.svg': 'image/svg+xml',
		'.png': 'image/png',
		'.ico': 'image/x-icon',
		'.woff2': 'font/woff2',
		'.ttf': 'font/ttf'
	};
	return {
		name: 'creacore-p2r3-convert',
		configureServer(server) {
			server.middlewares.use('/__p2r3', (req, res, next) => {
				const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
				let file = normalize(join(root, path === '/' ? 'index.html' : path));
				if (!file.startsWith(root)) return next();
				if (!existsSync(file)) file = join(optional, relative(root, file));
				let size: number;
				try {
					const stat = statSync(file);
					if (!stat.isFile()) return next();
					size = stat.size;
				} catch {
					res.statusCode = 404;
					return res.end();
				}
				res.setHeader('Content-Type', types[extname(file).toLowerCase()] ?? 'application/octet-stream');
				res.setHeader('Content-Length', size);
				res.setHeader('Cache-Control', 'no-cache');
				if (req.method === 'HEAD') return res.end();
				createReadStream(file).pipe(res);
			});
		}
	};
}

/**
 * Which ONNX Runtime files `core/ml/runtime.ts` gets. The app ships the full
 * build for everything (27 MB, runs in every webview). Cloudflare serves
 * files up to 25 MiB, so the web version ships the build with WebGPU that
 * leans on newer browsers (17 MB) and the plain one (14 MB, processor only)
 * for others. transformers.js also names the full build, which Vite would
 * copy too.
 */
function onnxRuntime(): Plugin {
	return {
		name: 'creacore-onnx-runtime',
		enforce: 'pre',
		async resolveId(id, importer) {
			const match = /^onnxruntime-web\/ort-wasm-simd-threaded(\.asyncify)?\.(wasm|mjs)(\?.*)?$/.exec(id);
			if (!match || !!match[1] !== web) return null;
			const resolved = await this.resolve(`onnxruntime-web/ort-wasm-simd-threaded.${web ? 'jspi' : 'asyncify'}.${match[2]}`, importer, { skipSelf: true });
			return resolved ? resolved.id + (match[3] ?? '') : null;
		},
		transform(code, id) {
			if (!web || !/[\\/]node_modules[\\/](@huggingface[\\/]transformers|onnxruntime-web)[\\/]/.test(id) || !code.includes('ort-wasm-simd-threaded.asyncify.')) return null;
			return { code: code.replaceAll('ort-wasm-simd-threaded.asyncify.', 'ort-wasm-simd-threaded.'), map: null };
		}
	};
}

/** Makes the texts of the interface translatable (docs/decisions/0071). */
function translatable(): Plugin {
	return {
		name: 'creacore-i18n',
		enforce: 'pre',
		transform(code, id) {
			const changed = wanted(id) ? transform(code, id) : undefined;
			return changed ? { code: changed.code, map: null } : null;
		}
	};
}

type Graph = { getModuleInfo(id: string): { importedIds: readonly string[] } | null };

/**
 * Puts all that the app needs to show its window in two files (packages, and
 * our own code) instead of a hundred small ones: so many requests took most
 * of the start. The rest stays apart and loads with its first use.
 */
function startFiles() {
	const root = resolve('src/routes/+layout.svelte').replaceAll('\\', '/');
	let start: Set<string> | undefined;
	return {
		/** Another build (the watcher) has another graph. */
		reset: () => (start = undefined),
		name(id: string, graph: Graph): string | null {
			// Apart: it has to run before the start does (languageFirst()). With the helper of Vite for `import()`, which it uses.
			if (/\/src\/(lib\/i18n\/index|hooks\.client)\.ts$/.test(id) || id.includes('vite/preload-helper')) return 'language';
			if (!start) {
				start = new Set();
				const todo = [root];
				for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
					if (start.has(next)) continue;
					start.add(next);
					todo.push(...(graph.getModuleInfo(next)?.importedIds ?? []));
				}
			}
			if (!start.has(id)) return null;
			return id.includes('/node_modules/') ? 'packages' : 'start';
		}
	};
}
const start = startFiles();

const out = process.env.CREACORE_OUT ?? 'build';

/**
 * Texts are read when a module runs, so the language has to be there first:
 * what `hooks.client.ts` brings along may hold nothing else of ours. The dev
 * server never shows it when that goes wrong, so the build stops instead.
 */
function languageFirst(): Plugin {
	return {
		name: 'creacore-language-first',
		applyToEnvironment: (environment) => environment.name === 'client',
		generateBundle(_, bundle) {
			const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
			const holds = (file: string) => (bundle[file]?.type === 'chunk' ? bundle[file].moduleIds : []);
			const first = chunks.find((chunk) => chunk.facadeModuleId?.endsWith('/client-optimized/app.js'));
			if (!first) throw new Error('The first file of the app was not found: see languageFirst() in vite.config.ts');
			const seen = new Set([first.fileName]);
			for (const file of seen) {
				const wrong = holds(file).find((id) => /\/src\/(?!lib\/i18n\/|hooks\.client\.ts)/.test(id.replaceAll('\\', '/')) && !id.includes('/node_modules/'));
				if (wrong) this.error(`${wrong} would run before the language is loaded: see languageFirst() in vite.config.ts`);
				if (bundle[file]?.type === 'chunk') for (const next of bundle[file].imports) seen.add(next);
			}
		}
	};
}

/**
 * SvelteKit lists the styles of everything the first page may import later
 * (each editor and panel) in index.html, and the window waits for them.
 * Vite loads those together with their code, so only the start's stay.
 */
function leanStatic(): ReturnType<typeof adapter> {
	const inner = adapter({ pages: out, assets: out, fallback: 'index.html' });
	return {
		...inner,
		name: 'creacore-static',
		async adapt(builder) {
			await inner.adapt(builder);
			const file = join(out, 'index.html');
			const html = readFileSync(file, 'utf8');
			const links = /[ \t]*<link [^>]*rel="stylesheet"[^>]*>\r?\n?/g;
			const kept = html.replace(links, (link) => (/\/(start|packages)\.[\w-]+\.css"/.test(link) ? link : ''));
			if (!kept.match(links)) throw new Error('index.html has no styles of the start: see startFiles() in vite.config.ts');
			writeFileSync(file, kept);
		}
	};
}

export default defineConfig({
	plugins: [
		...(process.env.VITEST ? [] : [translatable()]),
		sveltekit({
			// SvelteKit 3 reads its configuration from the Vite plugin
			// (svelte.config.js is no longer supported).
			// Static SPA output: Tauri loads index.html; no server-side rendering.
			// The web version builds into build-web/ (scripts/build-web.ts).
			adapter: leanStatic(),
			// The web version registers it itself (web-updates.ts); the desktop app never does.
			serviceWorker: { register: false },
			// Svelte 5.62 has newer notations for these; these still work.
			compilerOptions: { warningFilter: (w) => !['class_directive_deprecated', 'const_tag_deprecated', 'action_deprecated'].includes(w.code) }
		}),
		p2r3Convert(),
		languageFirst(),
		{ name: 'creacore-start-files', buildStart: () => void start.reset() }
	],
	environments: {
		client: { build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: start.name }] } } } } }
	},
	worker: {
		plugins: () => [onnxRuntime()]
	},
	clearScreen: false,
	server: {
		port: 1420,
		strictPort: true,
		host: host || false,
		hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
		watch: { ignored: ['**/src-tauri/**'] }
	},
	envPrefix: ['VITE_', 'TAURI_ENV_'],
	build: {
		// WebView2 (Windows) is Chromium-based; WebKitGTK/WKWebView support modern ES too.
		target: 'es2022',
		sourcemap: !!process.env.TAURI_ENV_DEBUG
	},
	test: {
		include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'worker/**/*.test.ts'],
		environment: 'node'
	}
});
