import { isMobile, isTauri } from '#lib/core/platform/platform.ts';

export interface Python {
	path: string;
	version: string;
	environment: string | null;
}

/** Something that Python knows by now: a variable, a part of one, an argument. */
export interface Suggestion {
	name: string;
	kind: 'variable' | 'function' | 'class' | 'namespace' | 'property';
	about: string;
}

export type KernelMessage = { run: number | null } & (
	| { kind: 'ready'; version: string; path: string }
	| { kind: 'start'; count: number }
	| { kind: 'stream'; name: 'stdout' | 'stderr'; text: string }
	| { kind: 'display' | 'update'; data: Record<string, unknown>; id: string | null }
	| { kind: 'result'; data: Record<string, unknown>; count: number }
	| { kind: 'error'; name: string; value: string; traceback: string[] }
	| { kind: 'clear'; wait: boolean }
	| { kind: 'ask'; prompt: string; secret: boolean }
	| { kind: 'done'; ok: boolean; count: number }
	| { kind: 'suggestions'; ask: number; length: number; items: Suggestion[]; text: string }
);

/** Running needs the Python of the computer. */
export const canRun = isTauri() && !isMobile;

export async function findPythons(folder: string | undefined): Promise<Python[]> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<Python[]>('kernel_find', { folder: folder ?? null });
}

export interface Kernel {
	send(message: Record<string, unknown>): void;
	stop(): void;
}

type Event = { kind: 'message'; data: string } | { kind: 'log'; line: string; error: boolean } | { kind: 'exit'; code: number | null };

export async function startKernel(python: string, cwd: string | undefined, on: { message(m: KernelMessage): void; log(line: string): void; exit(code: number | null): void }): Promise<Kernel> {
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	const channel = new Channel<Event>();
	let stopped = false;
	channel.onmessage = (event) => {
		if (stopped) return;
		if (event.kind === 'message') on.message(JSON.parse(event.data) as KernelMessage);
		else if (event.kind === 'log') on.log(event.line);
		else on.exit(event.code);
	};
	const id = await invoke<number>('kernel_start', { python, cwd: cwd ?? null, onEvent: channel });
	let sending: Promise<unknown> = Promise.resolve();
	return {
		send: (message) => void (sending = sending.then(() => invoke('node_host_send', { id, message: JSON.stringify(message) })).catch(() => undefined)),
		stop() {
			if (stopped) return;
			stopped = true;
			void invoke('node_host_stop', { id }).catch(() => undefined);
		}
	};
}
