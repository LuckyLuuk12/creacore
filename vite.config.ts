/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

// Tauri expects a fixed dev-server port and serves the static build output.
// See https://v2.tauri.app/start/frontend/sveltekit/
const host = process.env.TAURI_DEV_HOST;

/**
 * Serves the p2r3/convert build (scripts/build-convert.ts) under /__p2r3/ on
 * the dev server, so the converter also works in the browser preview. The
 * app serves it through the `p2r3` URL scheme instead.
 */
function p2r3Convert(): Plugin {
	const root = resolve('src-tauri/resources/convert');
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
				const file = normalize(join(root, path === '/' ? 'index.html' : path));
				if (!file.startsWith(root)) return next();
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

export default defineConfig({
	plugins: [
		sveltekit({
			// SvelteKit 3 reads its configuration from the Vite plugin
			// (svelte.config.js is no longer supported).
			// Static SPA output: Tauri loads index.html; no server-side rendering.
			adapter: adapter({ fallback: 'index.html' })
		}),
		p2r3Convert()
	],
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
		include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
		environment: 'node'
	}
});
