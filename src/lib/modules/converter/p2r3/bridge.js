// CreaCore bridge for p2r3/convert. scripts/build-convert.ts adds this file
// to the convert build and loads it before the app. It answers requests the
// CreaCore window posts to this frame, using the convert app's own globals
// (handlerDefs, traversionGraph, tryConvertByTraversing, and createGraph,
// which the build script exposes).
//
// Some tools are not in the installer (scripts/convert-tools.ts). Requests
// carry `installed`, the ids of those that were downloaded: routes only go
// through tools that are here, and answers say which others would help.
//
// Request:  { rpc: number, method: 'formats' | 'targets' | 'plan' | 'convert' | 'cancel', args }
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
	function node(id, direction, absent = new Set()) {
		for (const handler of window.handlerDefs) {
			if (absent.has(handler.name)) continue;
			const format = handler.supportedFormats?.find((f) => f[direction] && idOf(f) === id);
			if (format) return { handler, format };
		}
		return undefined;
	}

	/** The tools that are not in the installer. A build without the list has them all. */
	const optional = fetch('creacore-tools.json')
		.then((answer) => (answer.ok ? answer.json() : { tools: [] }))
		.then((list) => list.tools)
		.catch(() => []);

	const missingTools = async (installed = []) => (await optional).filter((tool) => !installed.includes(tool.id));
	const handlersOf = (tools) => new Set(tools.flatMap((tool) => tool.handlers));

	/** The absent tools the page's own graph leaves out now. */
	let left = '';
	let running = 0;
	let idle = () => {};
	let queue = Promise.resolve();

	/**
	 * Makes the page's graph leave out the tools that are not here. Changing
	 * it breaks searches that are going on, so it waits for conversions.
	 * With `run`, the graph then stays as it is until `done`.
	 */
	function withTools(absent, run = false) {
		const step = queue.then(async () => {
			const key = [...absent].sort().join();
			if (key !== left) {
				if (running) await new Promise((resolve) => (idle = resolve));
				await window.traversionGraph.init(window.handlerDefs.filter((h) => !absent.has(h.name)));
				left = key;
			}
			if (run) running++;
		});
		queue = step.catch(() => {});
		return step;
	}

	function done() {
		if (--running === 0) idle();
	}

	let everything;
	/** A second graph, with every tool. */
	function fullGraph() {
		everything ??= (async () => {
			const graph = await window.createGraph();
			await graph.init(window.handlerDefs);
			return graph;
		})();
		everything.catch(() => (everything = undefined));
		return everything;
	}

	/** Every format that can be made from `from` without the `absent` tools. */
	function reachable(from, absent) {
		const found = new Set([from]);
		const tools = window.handlerDefs
			.filter((h) => !absent.has(h.name))
			.map((h) => {
				const ids = (direction) => (h.supportedFormats ?? []).filter((f) => f[direction]).map(idOf);
				return { reads: ids('from'), writes: ids('to') };
			});
		for (let before = -1; before !== found.size; ) {
			before = found.size;
			for (const { reads, writes } of tools) {
				if (reads.some((id) => found.has(id))) for (const id of writes) found.add(id);
				// Takes any file; what it makes of one is known only when it did.
				else if (reads.includes(ANY)) for (const id of writes) if (id !== ANY) found.add(id);
			}
		}
		return found;
	}

	/** For each format in `ids`, the smallest download that makes it possible: ids of tools. */
	function neededFor(from, ids, missing) {
		const sets = [];
		for (let mask = 1; mask < 1 << missing.length; mask++) {
			const tools = missing.filter((_, i) => mask & (1 << i));
			sets.push({ tools, size: tools.reduce((sum, tool) => sum + tool.download, 0) });
		}
		sets.sort((a, b) => a.size - b.size);
		const open = new Set(ids);
		const needs = new Map();
		for (const { tools } of sets) {
			if (!open.size) break;
			const found = reachable(from, handlersOf(missing.filter((tool) => !tools.includes(tool))));
			for (const id of open) {
				if (!found.has(id)) continue;
				needs.set(id, tools.map((tool) => tool.id));
				open.delete(id);
			}
		}
		return needs;
	}

	/** How much better the best route has to be before it is worth a download. */
	const WORTH = 1.4;

	/**
	 * The tools the best route needs that are not here, and whether there is
	 * a route without them.
	 */
	async function plan({ from, to, installed }) {
		const missing = await missingTools(installed);
		if (!missing.length) return { needs: [], without: true };
		const absent = handlersOf(missing);
		await withTools(absent);
		const start = node(from, 'from');
		const end = node(to, 'to');
		if (!start || !end) return { needs: [], without: false };
		const graph = await fullGraph();
		const here = (await window.traversionGraph.getFormatCosts(start.format, 'to', false)).get(to);
		const best = (await graph.getFormatCosts(start.format, 'to', false)).get(to);
		if (best === undefined || (here !== undefined && here < best * WORTH)) return { needs: [], without: here !== undefined };
		let needs = [];
		const paths = await graph.searchPathProxied(start, end, { simpleMode: true });
		for (let i = 0; i < 20; i++) {
			const { value: path, done } = await paths.next();
			if (done) break;
			// Ends at whatever a tool unpacks: only running it tells.
			if (idOf(path.at(-1).format) === ANY) continue;
			const names = new Set(path.slice(1).map((n) => n.handler.name));
			needs = missing.filter((tool) => tool.handlers.some((name) => names.has(name))).map((tool) => tool.id);
			break;
		}
		if (!needs.length && here === undefined) needs = neededFor(from, [to], missing).get(to) ?? [];
		return { needs, without: here !== undefined };
	}

	const jobs = new Map();

	async function handle(method, args) {
		await ready;
		switch (method) {
			case 'formats':
				return { result: formats() };
			case 'targets': {
				const missing = await missingTools(args.installed);
				await withTools(handlersOf(missing));
				const from = node(args.from, 'from');
				if (!from) return { result: [] };
				const writable = new Set(formats().filter((f) => f.to).map((f) => f.id));
				const list = (costs) => [...costs].filter(([id]) => id !== args.from && writable.has(id));
				const costs = await window.traversionGraph.getFormatCosts(from.format, 'to', args.optimistic ?? false);
				const result = list(costs).map(([id, cost]) => ({ id, cost, needs: [] }));
				if (missing.length) {
					const all = await (await fullGraph()).getFormatCosts(from.format, 'to', args.optimistic ?? false);
					const more = list(all).filter(([id]) => !costs.has(id));
					const needs = neededFor(args.from, more.map(([id]) => id), missing);
					for (const [id, cost] of more) if (needs.has(id)) result.push({ id, cost, needs: needs.get(id) });
				}
				return { result };
			}
			case 'plan':
				return { result: await plan(args) };
			case 'convert': {
				const absent = handlersOf(await missingTools(args.installed));
				const from = node(args.from, 'from', absent) ?? node(args.from, 'from');
				const to = node(args.to, 'to', absent);
				if (!from) throw new Error(`No tool reads ${args.from}.`);
				if (!to) throw new Error(`No tool writes ${args.to}.`);
				const controller = new AbortController();
				jobs.set(args.job, controller);
				try {
					await withTools(absent, true);
				} catch (error) {
					jobs.delete(args.job);
					throw error;
				}
				try {
					controller.signal.throwIfAborted();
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
					done();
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
