import { FRAME_HASH, FRAME_SCRIPT } from './frame';
import prelude from './prelude.js?raw';

type Handler = (method: string, args: unknown[]) => Promise<unknown>;

/** In one second. */
const MOST_MESSAGES = 20_000;

/**
 * One running plugin: a worker inside a frame without an origin. The
 * frame's policy allows one script of ours and no connection at all, and
 * the worker inherits it, so the plugin reaches nothing but `handle`.
 */
export class Sandbox {
	#frame: HTMLIFrameElement;
	#port: MessagePort;
	#waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
	#next = 0;
	#open = 0;
	#closed = false;
	#second = 0;
	#count = 0;
	readonly ready: Promise<void>;

	constructor(code: string, name: string, handle: Handler, private readonly onError: (message: string) => void) {
		const talk = new MessageChannel();
		const status = new MessageChannel();
		this.#port = talk.port1;
		this.#frame = document.createElement('iframe');
		this.#frame.setAttribute('sandbox', 'allow-scripts');
		this.#frame.setAttribute('aria-hidden', 'true');
		this.#frame.tabIndex = -1;
		this.#frame.style.display = 'none';
		this.#frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src '${FRAME_HASH}'; worker-src blob:"><script>${FRAME_SCRIPT}</script>`;

		this.ready = new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('The plugin did not start.')), 15_000);
			status.port1.onmessage = ({ data }) => {
				const line = data.line - prelude.split('\n').length;
				const message = `${data.error}${line > 0 ? ` (line ${line})` : ''}`;
				clearTimeout(timer);
				reject(new Error(message));
				onError(message);
			};
			talk.port1.onmessage = ({ data }) => {
				if (data?.ready) {
					clearTimeout(timer);
					resolve();
				} else void this.#receive(data, handle);
			};
		});
		this.ready.catch(() => {});
		this.#frame.onload = () => {
			this.#frame.onload = null;
			// The plugin's own scope, and its errors under its own name.
			const whole = `${prelude}\n(async () => {\n${code}\n})();\n//# sourceURL=plugin-${name}.js`;
			this.#frame.contentWindow!.postMessage(whole, '*', [talk.port2, status.port2]);
		};
		document.body.append(this.#frame);
	}

	async #receive(data: { id?: unknown; method?: unknown; args?: unknown; result?: unknown; error?: unknown }, handle: Handler): Promise<void> {
		// One that floods the app is stopped; anything reasonable stays far below this.
		const second = Math.floor(performance.now() / 1000);
		if (second !== this.#second) [this.#second, this.#count] = [second, 0];
		if (++this.#count > MOST_MESSAGES) {
			if (!this.#closed) {
				this.close();
				this.onError('The plugin sent too many messages and was stopped.');
			}
			return;
		}
		if (typeof data?.id !== 'number') return;
		if (typeof data.method !== 'string') {
			const w = this.#waiting.get(data.id);
			this.#waiting.delete(data.id);
			if (data.error !== undefined) w?.reject(new Error(String(data.error).slice(0, 2000)));
			else w?.resolve(data.result);
			return;
		}
		let answer: { id: number; result?: unknown; error?: string };
		// A plugin that asks without end is slowed down by errors instead of filling memory.
		if (this.#open >= 200) answer = { id: data.id, error: 'Too many requests at once.' };
		else {
			this.#open++;
			try {
				answer = { id: data.id, result: await handle(data.method, Array.isArray(data.args) ? data.args : []) };
			} catch (error) {
				answer = { id: data.id, error: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) };
			} finally {
				this.#open--;
			}
		}
		if (this.#closed) return;
		try {
			this.#port.postMessage(answer);
		} catch {
			this.#port.postMessage({ id: data.id, error: 'The answer could not be passed on.' });
		}
	}

	async call(method: string, ...args: unknown[]): Promise<unknown> {
		await this.ready;
		if (this.#closed) throw new Error('The plugin was stopped.');
		const id = ++this.#next;
		return new Promise((resolve, reject) => {
			this.#waiting.set(id, { resolve, reject });
			this.#port.postMessage({ id, method, args });
		});
	}

	close(): void {
		this.#closed = true;
		for (const w of this.#waiting.values()) w.reject(new Error('The plugin was stopped.'));
		this.#waiting.clear();
		this.#port.close();
		// Ends its worker too.
		this.#frame.remove();
	}
}
