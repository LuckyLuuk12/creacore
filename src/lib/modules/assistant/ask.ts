import { errorText, Events, readerFor, readModels, requestFor, underOf, type Answer, type Ask, type Model, type Reader } from './wire';
import { templateOf, type Connection } from './providers';

export class Stopped extends Error {}

const native = () => import('#lib/core/platform/backend.ts');

/** Sends a request through the backend, which adds the key. Gives the status. */
async function send(connection: Connection, url: string, body: string | undefined, onText: (text: string) => void, signal?: AbortSignal): Promise<number> {
	const { invoke, Channel } = await native();
	const id = crypto.randomUUID();
	const cancel = () => void invoke('ai_cancel', { id }).catch(() => undefined);
	const stopped = new Promise<never>((_, reject) => {
		if (signal?.aborted) reject(new Stopped());
		// Not waiting for the backend: a server that says nothing would hold it up.
		signal?.addEventListener('abort', () => (cancel(), reject(new Stopped())), { once: true });
	});
	stopped.catch(() => undefined);
	const channel = new Channel<string>((text) => {
		if (!signal?.aborted) onText(text);
	});
	return Promise.race([invoke<number>('ai_send', { request: { id, connection: connection.id, style: connection.style, url, body }, onText: channel }), stopped]);
}

const problem = (status: number, body: string) => {
	const said = errorText(body);
	if (status === 401 || status === 403) return `The service did not accept the key (${status})${said ? `: ${said}` : ''}`;
	if (status === 429) return `The service says it is too much for now, or that there is no credit left (429)${said ? `: ${said}` : ''}`;
	if (status === 404) return `The service does not know this address or model (404)${said ? `: ${said}` : ''}`;
	return `The service answered ${status}${said ? `: ${said}` : ''}`;
};

export async function listModels(connection: Connection): Promise<Model[]> {
	let body = '';
	const status = await send(connection, `${connection.url}/models${connection.style === 'anthropic' ? '?limit=1000' : ''}`, undefined, (t) => (body += t));
	if (status !== 200) throw new Error(problem(status, body));
	try {
		return readModels(body);
	} catch {
		throw new Error('This address answers, but not as an AI service');
	}
}

/** Asks for the next answer. `onProgress` hears each time there is more of it. */
export async function askModel(connection: Connection, ask: Ask, onProgress: (reader: Reader) => void, signal: AbortSignal): Promise<Answer> {
	const { url, body } = requestFor(connection, ask, templateOf(connection.template).usage);
	const reader = readerFor(connection.style, connection);
	const events = new Events();
	let start = '';
	let heard = false;
	let failure: unknown;
	const take = (list: string[]) => {
		for (const data of list) {
			heard = true;
			try {
				reader.add(data);
			} catch (error) {
				failure ??= error;
			}
		}
	};
	try {
		const status = await send(
			connection,
			url,
			JSON.stringify(body),
			(text) => {
				if (start.length < 20_000) start += text;
				take(events.add(text));
				onProgress(reader);
			},
			signal
		);
		if (status !== 200) throw new Error(problem(status, start));
		take(events.end());
		// A server that does not do pieces answers at once.
		if (!heard) take([start]);
	} catch (error) {
		if (error instanceof Stopped) return { ...reader.finish(false), note: 'Stopped' };
		if (reader.text) return { ...reader.finish(false), note: message(error) };
		throw error;
	}
	if (failure) {
		if (reader.text) return { ...reader.finish(false), note: message(failure) };
		throw failure;
	}
	const answer = reader.finish(true);
	return answer.raw ? { ...answer, raw: { ...answer.raw, under: underOf(ask) } } : answer;
}

const message = (error: unknown) => (error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error));
