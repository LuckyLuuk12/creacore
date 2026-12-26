import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage, readBytes, readText, statPath } from '#lib/app/native-project.ts';
import { dirname, join, samePath } from '#lib/core/paths/paths.ts';
import { fill, mergeEnvironments, parseHttpFile, type Answer, type HttpRequest } from './http-file';

export interface HttpAnswer extends Answer {
	name: string;
	method: string;
	/** Where the answer came from, after redirects. */
	url: string;
	status: number;
	statusText: string;
	bytes: Uint8Array<ArrayBuffer>;
	/** More was sent than is kept. */
	cut: boolean;
	/** Milliseconds. */
	time: number;
}
export interface Ready {
	method: string;
	url: string;
	headers: [string, string][];
	body?: string;
	bytes?: Uint8Array;
	noRedirect: boolean;
}

/** Sends the requests of one `.http` file and keeps the last answers. */
export class HttpClient {
	environments = $state.raw<Record<string, Record<string, string>>>({});
	environment = $state('');
	busy = $state<string>();
	answer = $state.raw<HttpAnswer>();
	error = $state<string>();
	readonly #answers = new Map<string, Answer>();
	#run = 0;

	constructor(
		private readonly app: Application,
		private readonly path: () => string | undefined
	) {}

	/** Looks for environment files next to the file and in the folders above it. */
	async loadEnvironments(): Promise<void> {
		const path = this.path();
		if (!path) return;
		const { root } = this.app.project;
		for (let dir = dirname(path); ; ) {
			const files = await Promise.all(['http-client.env.json', 'http-client.private.env.json'].map(async (f) => ((await statPath(join(dir, f)).catch(() => null)) ? readText(join(dir, f)) : undefined)));
			if (files.some(Boolean)) {
				try {
					this.environments = mergeEnvironments(...files);
				} catch (error) {
					this.app.notifications.warn('The environment file could not be read', nativeErrorMessage(error));
				}
				return;
			}
			const up = dirname(dir);
			if (!root || samePath(dir, root) || up === dir || !this.app.project.contains(dir)) break;
			dir = up;
		}
		this.environments = {};
	}

	async prepare(text: string, request: HttpRequest): Promise<Ready> {
		const variables = { ...this.environments[this.environment], ...parseHttpFile(text).variables };
		const get = (s: string) => fill(s, variables, this.#answers);
		let url = get(request.url);
		if (!/^[a-z]+:\/\//i.test(url)) url = `http://${url}`;
		const ready: Ready = { method: request.method, url, headers: request.headers.map(([k, v]) => [k, get(v)]), noRedirect: request.noRedirect };
		if (request.body !== undefined) {
			ready.body = get(request.body);
			// A form can be written over several lines.
			if (ready.headers.some(([k, v]) => k.toLowerCase() === 'content-type' && v.startsWith('application/x-www-form-urlencoded'))) ready.body = ready.body.replace(/\r?\n\s*/g, '');
		}
		if (request.bodyFile) {
			const file = get(request.bodyFile);
			const base = this.path();
			ready.bytes = new Uint8Array(await readBytes(/^([a-z]:|[\\/])/i.test(file) || !base ? file : join(dirname(base), file)));
		}
		return ready;
	}

	async send(text: string, request: HttpRequest): Promise<void> {
		const run = ++this.#run;
		this.busy = request.name;
		this.error = undefined;
		try {
			const ready = await this.prepare(text, request);
			const { invoke } = await import('#lib/core/platform/backend.ts');
			const started = performance.now();
			const body = ready.bytes ?? (ready.body === undefined ? undefined : new TextEncoder().encode(ready.body));
			const { body: encoded, ...rest } = await invoke<{ status: number; statusText: string; headers: [string, string][]; url: string; body: string; cut: boolean }>('http_send', {
				request: { method: ready.method, url: ready.url, headers: ready.headers, body: body && toBase64(body), noRedirect: ready.noRedirect }
			});
			const time = performance.now() - started;
			if (run !== this.#run) return;
			const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
			const answer: HttpAnswer = { ...rest, name: request.name, method: ready.method, bytes, text: asText(bytes), time };
			this.#answers.set(request.name, answer);
			this.answer = answer;
		} catch (error) {
			if (run === this.#run) this.error = nativeErrorMessage(error);
		} finally {
			if (run === this.#run) this.busy = undefined;
		}
	}

	/** Stops waiting. The server may still have received the request. */
	stop(): void {
		this.#run++;
		this.busy = undefined;
	}
}

function toBase64(bytes: Uint8Array): string {
	let text = '';
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

function asText(bytes: Uint8Array): string | undefined {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
}
