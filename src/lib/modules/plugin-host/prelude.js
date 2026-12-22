// Runs before a plugin's code, in its worker: makes `creacore`. Nothing here
// is a security border; the app checks every request on its side (api.ts).
(() => {
	const handlers = new Map();
	const waiting = new Map();
	const early = [];
	let port;
	let next = 0;

	const send = (message) => (port ? port.postMessage(message) : early.push(message));
	const ask = (method, ...args) =>
		new Promise((resolve, reject) => {
			const id = ++next;
			waiting.set(id, { resolve, reject });
			send({ id, method, args });
		});
	const text = (error) => (error instanceof Error ? error.message : String(error));

	self.addEventListener(
		'message',
		(event) => {
			event.stopImmediatePropagation();
			port = event.ports[0];
			port.onmessage = async ({ data }) => {
				if (data.method === undefined) {
					const w = waiting.get(data.id);
					waiting.delete(data.id);
					if (data.error !== undefined) w?.reject(new Error(data.error));
					else w?.resolve(data.result);
					return;
				}
				try {
					const run = handlers.get(data.method);
					if (!run) throw new Error(`The plugin has nothing for "${data.method}".`);
					send({ id: data.id, result: await run(...data.args) });
				} catch (error) {
					send({ id: data.id, error: text(error) });
				}
			};
			for (const message of early.splice(0)) port.postMessage(message);
			send({ ready: true });
		},
		{ once: true }
	);
	self.addEventListener('unhandledrejection', (event) => void ask('log', 'error', text(event.reason)));

	// Functions in a drawn tree stay here; the app gets a name to call them by.
	const drawn = new Map();
	const flatten = (area, tree) => {
		for (const name of drawn.get(area) ?? []) handlers.delete(name);
		const names = [];
		drawn.set(area, names);
		const walk = (node) => {
			if (typeof node === 'function') {
				const name = `ui:${area}:${++next}`;
				handlers.set(name, node);
				names.push(name);
				return { call: name };
			}
			if (Array.isArray(node)) return node.map(walk);
			if (node && typeof node === 'object' && !(node instanceof Uint8Array)) return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
			return node;
		};
		return walk(tree);
	};

	const listeners = { editor: new Set(), settings: new Set() };
	handlers.set('event:editor', (value) => void listeners.editor.forEach((f) => f(value)));
	handlers.set('event:settings', () => void listeners.settings.forEach((f) => f()));
	const on = (set, name) => (run) => {
		set.add(run);
		if (set.size === 1) void ask('listen', name);
		return () => set.delete(run);
	};
	const line = (...parts) => parts.map((p) => (typeof p === 'string' ? p : (JSON.stringify(p) ?? String(p)))).join(' ');

	const freeze = (o) => (Object.values(o).forEach((v) => typeof v === 'object' && freeze(v)), Object.freeze(o));
	const creacore = freeze({
		commands: { handle: (id, run) => void handlers.set(`command:${id}`, run) },
		window: {
			notify: (message, kind = 'info') => ask('notify', message, kind),
			pick: (items, placeholder) => ask('pick', items, placeholder),
			ask: (question, value = '') => ask('ask', question, value),
			setStatus: (id, value) => ask('setStatus', id, value)
		},
		panels: { render: (id, tree) => ask('render', id, flatten(`panel:${id}`, tree)) },
		viewers: {
			handle: (id, run) =>
				void handlers.set(`viewer:${id}`, async (view, file) => flatten(`view:${view}`, await run({ name: file.name, bytes: () => ask('viewed', view), text: async () => new TextDecoder().decode(await ask('viewed', view)) })))
		},
		editor: { get: () => ask('editor.get'), replace: (from, to, value) => ask('editor.replace', from, to, value), onChange: on(listeners.editor, 'editor') },
		files: {
			list: () => ask('files.list'),
			readText: async (path) => new TextDecoder().decode(await ask('files.read', path)),
			readBytes: (path) => ask('files.read', path),
			writeText: (path, value) => ask('files.write', path, new TextEncoder().encode(value)),
			writeBytes: (path, bytes) => ask('files.write', path, bytes)
		},
		net: {
			fetch: async (url, options = {}) => {
				const body = typeof options.body === 'string' ? new TextEncoder().encode(options.body) : options.body;
				const { bytes, ...answer } = await ask('net.fetch', String(url), { method: options.method, headers: options.headers, body });
				const read = () => new TextDecoder().decode(bytes);
				return { ...answer, ok: answer.status >= 200 && answer.status < 300, bytes: () => bytes, text: read, json: () => JSON.parse(read()) };
			}
		},
		clipboard: { write: (value) => ask('clipboard.write', value) },
		storage: { get: (key) => ask('storage.get', key), set: (key, value) => ask('storage.set', key, value) },
		settings: { get: (key) => ask('settings.get', key), onChange: on(listeners.settings, 'settings') },
		log: (...parts) => void ask('log', 'info', line(...parts))
	});
	Object.defineProperty(self, 'creacore', { value: creacore });
	self.console = { ...self.console, log: creacore.log, info: creacore.log, debug: creacore.log, warn: (...p) => void ask('log', 'warn', line(...p)), error: (...p) => void ask('log', 'error', line(...p)) };
})();
