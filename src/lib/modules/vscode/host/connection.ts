/**
 * The two kinds of extension host and how the app talks to them: a web
 * worker for web builds of extensions, a Node.js process for the rest.
 */
import type { FromHost, ToHost } from './protocol';

export type HostKind = 'web' | 'node';

export interface HostConnection {
	readonly kind: HostKind;
	/** Where extensions keep their data (Node.js host only). */
	readonly storageRoot?: string;
	post(message: ToHost): void;
	stop(): void;
}

export interface HostCallbacks {
	message(message: FromHost): void;
	log(line: string, error: boolean): void;
	/** The host ended by itself (crash, or its process exited). */
	exit(reason: string): void;
}

/** Plain data only: Svelte state proxies and class instances cannot be posted. */
function plain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export function startWebHost(callbacks: HostCallbacks): HostConnection {
	const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'vscode-extension-host' });
	worker.onmessage = (event: MessageEvent<FromHost>) => callbacks.message(event.data);
	worker.onerror = (event) => {
		event.preventDefault();
		callbacks.log(event.message, true);
	};
	return {
		kind: 'web',
		post(message) {
			try {
				worker.postMessage(message);
			} catch {
				worker.postMessage(plain(message));
			}
		},
		stop: () => worker.terminate()
	};
}

type NodeEvent = { kind: 'message'; data: string } | { kind: 'log'; line: string; error: boolean } | { kind: 'exit'; code: number | null };

export async function startNodeHost(nodePath: string, cwd: string | undefined, callbacks: HostCallbacks): Promise<HostConnection> {
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	const channel = new Channel<NodeEvent>();
	let stopped = false;
	channel.onmessage = (event) => {
		if (event.kind === 'message') {
			try {
				callbacks.message(JSON.parse(event.data) as FromHost);
			} catch {
				callbacks.log(event.data, false);
			}
		} else if (event.kind === 'log') callbacks.log(event.line, event.error);
		else if (!stopped) callbacks.exit(`Node.js exited${event.code === null ? '' : ` with code ${event.code}`}`);
	};
	const started = await invoke<{ id: number; storageRoot: string }>('node_host_start', { nodePath, cwd: cwd ?? null, onEvent: channel });
	// Messages go out in order, several per call when they come quickly.
	let queue: string[] = [];
	let sending = Promise.resolve();
	const flush = () => {
		if (!queue.length) return;
		const batch = queue.join('\n');
		queue = [];
		sending = sending.then(() => invoke<void>('node_host_send', { id: started.id, message: batch })).catch((error: unknown) => callbacks.log(`Sending to the extension host failed: ${String((error as { message?: string })?.message ?? error)}`, true));
	};
	return {
		kind: 'node',
		storageRoot: started.storageRoot,
		post(message) {
			if (stopped) return;
			if (!queue.length) queueMicrotask(flush);
			queue.push(JSON.stringify(message));
		},
		stop() {
			if (stopped) return;
			flush();
			stopped = true;
			void sending.then(() => invoke('node_host_stop', { id: started.id })).catch(() => undefined);
		}
	};
}
