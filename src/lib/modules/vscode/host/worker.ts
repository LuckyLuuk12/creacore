/// <reference lib="webworker" />
/**
 * Web extension host: runs the web builds (`browser` entry) of VS Code
 * extensions in a worker, which has no DOM and no access to the app's
 * native side; it reaches the app only through messages.
 */
import { createHost, type ExtensionModule } from './api';
import type { FromHost, LoadMessage, ToHost } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

function resolveFrom(base: string, request: string): string {
	const parts = base.split('/').slice(0, -1);
	for (const p of request.split('/')) {
		if (!p || p === '.') continue;
		if (p === '..') parts.pop();
		else parts.push(p);
	}
	return parts.join('/');
}

const host = createHost({
	kind: 'web',
	post: (message: FromHost) => self.postMessage(message),
	join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
	load(message: LoadMessage, api, console): ExtensionModule {
		const files = message.files ?? {};
		const cache = new Map<string, { exports: unknown }>();
		const processShim = { env: {}, platform: 'browser', browser: true, version: '', versions: {}, argv: [], cwd: () => '/', nextTick: (fn: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => fn(...a)) };
		const requireFrom =
			(from: string) =>
			(request: string): unknown => {
				if (request === 'vscode') return api;
				if (!request.startsWith('.') && !request.startsWith('/')) {
					// Node.js built-ins and packages are not here: an empty module keeps loading going.
					self.postMessage({ type: 'unsupported', id: message.id, api: `require("${request}")` } satisfies FromHost);
					return {};
				}
				const base = resolveFrom(from, request);
				const file = [base, `${base}.js`, `${base}/index.js`, `${base}.json`].find((f) => f in files);
				if (!file) throw new Error(`Cannot find module "${request}" from ${from}`);
				return run(file);
			};
		const run = (file: string): unknown => {
			const cached = cache.get(file);
			if (cached) return cached.exports;
			const module = { exports: {} as unknown };
			cache.set(file, module);
			const source = files[file]!;
			if (file.endsWith('.json')) {
				module.exports = JSON.parse(source);
				return module.exports;
			}
			const fn = new Function('module', 'exports', 'require', '__filename', '__dirname', 'process', 'global', 'console', `${source}\n//# sourceURL=${message.id}/${file}`);
			fn(module, module.exports, requireFrom(file), file, file.split('/').slice(0, -1).join('/'), processShim, self, console);
			return module.exports;
		};
		return run(message.main) as ExtensionModule;
	}
});

self.onmessage = (event: MessageEvent<ToHost>) => void host.receive(event.data);
self.addEventListener('unhandledrejection', (event) => {
	event.preventDefault();
	const reason = event.reason as unknown;
	self.postMessage({ type: 'log', id: 'extension-host', level: 'error', message: `Unhandled: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}` } satisfies FromHost);
});
self.postMessage({ type: 'ready' } satisfies FromHost);
