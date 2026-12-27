import { isTauri } from '#lib/core/platform/platform.ts';
import { installedIds } from './tools';

/**
 * Talks to p2r3/convert ("Convert to it!"), built by scripts/build-convert.ts
 * and loaded once, on first use, in a hidden frame. The frame's bridge
 * (bridge.js) answers requests with the convert app's own format list,
 * route search and conversion.
 */

export interface WebFormat {
	/** `mime(format)`, as p2r3/convert identifies formats. */
	id: string;
	name: string;
	format: string;
	extension: string;
	mime: string;
	categories: string[];
	from: boolean;
	to: boolean;
	lossless: boolean;
}

export interface WebOutputFile {
	name: string;
	/** Folder inside the output, for tools that produce several files. */
	path?: string;
	bytes: Uint8Array;
}

export interface WebConversion {
	files: WebOutputFile[];
	/** The formats and tools the conversion went through. */
	path: { format: string; name: string; handler: string }[];
}

/** How long the frame may take to load its format list. */
const LOAD_TIMEOUT = 90_000;

let frame: Promise<HTMLIFrameElement> | undefined;
let element: HTMLIFrameElement | undefined;
let nextRpc = 1;
let nextJob = 1;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

/** Where the build is served: the `p2r3` URL scheme in the app, /__p2r3/ on the dev server. */
async function baseUrl(): Promise<string> {
	if (!isTauri()) return '/__p2r3/';
	const { convertFileSrc } = await import('#lib/core/platform/backend.ts');
	return convertFileSrc('', 'p2r3').replace(/\/?$/, '/');
}

function onMessage(event: MessageEvent) {
	// Other frames (a plugin, a page preview) could pose as the converter.
	if (!element || event.source !== element.contentWindow) return;
	const data = event.data as { rpc?: number; result?: unknown; error?: string; aborted?: boolean } | null;
	if (!data || typeof data.rpc !== 'number') return;
	const request = pending.get(data.rpc);
	if (!request) return;
	pending.delete(data.rpc);
	if (data.error !== undefined) {
		const error = new Error(data.error);
		if (data.aborted) error.name = 'AbortError';
		request.reject(error);
	} else request.resolve(data.result);
}

async function load(): Promise<HTMLIFrameElement> {
	const base = await baseUrl();
	// A missing build would only show as a timeout; say what is wrong instead.
	const probe = await fetch(`${base}creacore-bridge.js`, { method: 'HEAD' }).catch(() => undefined);
	if (!probe?.ok) throw new Error('convert.to.it is not part of this build. Run "bun scripts/build-convert.ts" and start the app again.');
	window.addEventListener('message', onMessage);
	const created = document.createElement('iframe');
	element = created;
	created.title = 'convert.to.it';
	created.setAttribute('aria-hidden', 'true');
	created.tabIndex = -1;
	// Out of sight but laid out, so the page keeps running normally.
	created.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden;pointer-events:none;';
	await new Promise<void>((resolve, reject) => {
		created.addEventListener('load', () => resolve(), { once: true });
		created.addEventListener('error', () => reject(new Error('Could not load convert.to.it.')), { once: true });
		created.src = `${base}index.html`;
		document.body.append(created);
	});
	return created;
}

function frameReady(): Promise<HTMLIFrameElement> {
	if (!frame) {
		frame = load();
		frame.catch(() => (frame = undefined));
	}
	return frame;
}

async function call<T>(method: string, args: Record<string, unknown>, transfer: Transferable[] = [], timeout?: number): Promise<T> {
	const element = await frameReady();
	const rpc = nextRpc++;
	return new Promise<T>((resolve, reject) => {
		const timer = timeout
			? setTimeout(() => {
					pending.delete(rpc);
					reject(new Error('convert.to.it did not start in time.'));
				}, timeout)
			: undefined;
		pending.set(rpc, {
			resolve: (value) => {
				clearTimeout(timer);
				resolve(value as T);
			},
			reject: (error) => {
				clearTimeout(timer);
				reject(error);
			}
		});
		element.contentWindow!.postMessage({ rpc, method, args }, '*', transfer);
	});
}

let formatsCache: Promise<WebFormat[]> | undefined;

/** Every format p2r3/convert knows. The first call loads the converter. */
export function webFormats(): Promise<WebFormat[]> {
	if (!formatsCache) {
		formatsCache = call<WebFormat[]>('formats', {}, [], LOAD_TIMEOUT);
		formatsCache.catch(() => (formatsCache = undefined));
	}
	return formatsCache;
}

/** Formats reachable from `from` (a format id), with the cost of the cheapest route and the tools it needs that are not here. */
export async function webTargets(from: string): Promise<{ id: string; cost: number; needs: string[] }[]> {
	return call('targets', { from, installed: await installedIds() }, [], LOAD_TIMEOUT);
}

/** Tools that are not here and that the best route needs, and whether there is a route without them. */
export async function webPlan(from: string, to: string): Promise<{ needs: string[]; without: boolean }> {
	return call('plan', { from, to, installed: await installedIds() }, [], LOAD_TIMEOUT);
}

/**
 * Converts `bytes` (a file called `name`) from one format id to another.
 * The bytes are handed over to the converter, so the buffer is emptied.
 */
export async function webConvert(name: string, bytes: ArrayBuffer, from: string, to: string, signal?: AbortSignal): Promise<WebConversion> {
	const job = nextJob++;
	const installed = await installedIds();
	signal?.throwIfAborted();
	const cancel = () => void call('cancel', { job }).catch(() => {});
	signal?.addEventListener('abort', cancel, { once: true });
	try {
		return await call<WebConversion>('convert', { job, name, bytes, from, to, installed }, [bytes]);
	} finally {
		signal?.removeEventListener('abort', cancel);
	}
}
