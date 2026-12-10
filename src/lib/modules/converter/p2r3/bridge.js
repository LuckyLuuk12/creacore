// CreaCore bridge for p2r3/convert. scripts/build-convert.ts adds this file
// to the convert build and loads it before the app. It answers requests the
// CreaCore window posts to this frame, using the convert app's own globals
// (handlerDefs, traversionGraph, tryConvertByTraversing).
//
// Request:  { rpc: number, method: 'formats' | 'targets' | 'convert' | 'cancel', args }
// Answer:   { rpc, result } or { rpc, error, aborted }
(() => {
	let resolveReady;
	let rejectReady;
	const ready = new Promise((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});
	// The convert app logs this when its format list is ready (its own cache
	// builder waits for the same line).
	for (const level of ['log', 'error']) {
		const original = console[level].bind(console);
		console[level] = (...args) => {
			const first = args[0];
			if (first === 'Built initial format list.') resolveReady();
			else if (typeof first === 'string' && first.startsWith('Failed to build initial format list.')) rejectReady(new Error('The converter could not load its formats.'));
			original(...args);
		};
	}

	const ANY = 'ANY(ANY)';
	const idOf = (format) => `${format.mime}(${format.format})`;

	/** Every format once, with whether any tool reads or writes it. */
	function formats() {
		const map = new Map();
		for (const handler of window.handlerDefs) {
			for (const format of handler.supportedFormats ?? []) {
				const id = idOf(format);
				if (id === ANY) continue;
				let entry = map.get(id);
				if (!entry) {
					entry = {
						id,
						name: format.name,
						format: format.format,
						extension: format.extension,
						mime: format.mime,
						categories: [format.category].flat(),
						from: false,
						to: false,
						lossless: false
					};
					map.set(id, entry);
				}
				entry.from ||= format.from;
				entry.to ||= format.to;
				if (format.to) entry.lossless ||= !!format.lossless;
			}
		}
		return [...map.values()];
	}

	/** The first tool that reads (`from`) or writes (`to`) a format, as a path node. */
	function node(id, direction) {
		for (const handler of window.handlerDefs) {
			const format = handler.supportedFormats?.find((f) => f[direction] && idOf(f) === id);
			if (format) return { handler, format };
		}
		return undefined;
	}

	const jobs = new Map();

	async function handle(method, args) {
		await ready;
		switch (method) {
			case 'formats':
				return { result: formats() };
			case 'targets': {
				const from = node(args.from, 'from');
				if (!from) return { result: [] };
				const costs = await window.traversionGraph.getFormatCosts(from.format, 'to', args.optimistic ?? false);
				const writable = new Set(formats().filter((f) => f.to).map((f) => f.id));
				return {
					result: [...costs].filter(([id]) => id !== args.from && writable.has(id)).map(([id, cost]) => ({ id, cost }))
				};
			}
			case 'convert': {
				const from = node(args.from, 'from');
				const to = node(args.to, 'to');
				if (!from) throw new Error(`No tool reads ${args.from}.`);
				if (!to) throw new Error(`No tool writes ${args.to}.`);
				const controller = new AbortController();
				jobs.set(args.job, controller);
				try {
					const output = await window.tryConvertByTraversing([{ name: args.name, bytes: new Uint8Array(args.bytes) }], from, to, {
						abort: controller.signal
					});
					if (!output) throw new Error('None of the possible conversion routes worked.');
					const files = output.files.map((f) => ({ name: f.name, path: f.path, bytes: f.bytes }));
					return {
						result: { files, path: output.path.map((n) => ({ format: n.format.format, name: n.format.name, handler: n.handler.name })) },
						transfer: [...new Set(files.map((f) => f.bytes.buffer))]
					};
				} finally {
					jobs.delete(args.job);
				}
			}
			case 'cancel':
				jobs.get(args.job)?.abort();
				return { result: true };
			default:
				throw new Error(`Unknown request ${method}`);
		}
	}

	addEventListener('message', async (event) => {
		if (event.source !== window.parent) return;
		const { rpc, method, args } = event.data ?? {};
		if (typeof rpc !== 'number') return;
		try {
			const { result, transfer = [] } = await handle(method, args ?? {});
			window.parent.postMessage({ rpc, result }, '*', transfer);
		} catch (error) {
			window.parent.postMessage({ rpc, error: String(error?.message ?? error), aborted: error?.name === 'AbortError' }, '*');
		}
	});
})();
