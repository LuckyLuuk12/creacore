/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Tauri expects a fixed dev-server port and serves the static build output.
// See https://v2.tauri.app/start/frontend/sveltekit/
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
	plugins: [
		sveltekit({
			// SvelteKit 3 reads its configuration from the Vite plugin
			// (svelte.config.js is no longer supported).
			// Static SPA output: Tauri loads index.html; no server-side rendering.
			adapter: adapter({ fallback: 'index.html' })
		})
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
