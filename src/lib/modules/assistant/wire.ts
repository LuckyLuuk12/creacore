/**
 * A conversation as CreaCore keeps it, and as the services want and give it.
 * Only data here: sending is `ask.ts`.
 */
import { INTERRUPTED, PICTURES, used } from './told';
import type { Connection, Style } from './providers';

export interface Call {
	id: string;
	name: string;
	/** What the model wrote; undefined when it is no valid JSON object. */
	input?: Record<string, unknown>;
}

export interface Picture {
	/** `image/png`, `image/jpeg`. */
	type: string;
	/** Base64. */
	data: string;
}

export interface Result {
	id: string;
	name: string;
	text: string;
	picture?: Picture;
	failed?: boolean;
}

export type Message =
	| {
			role: 'user';
			text: string;
			/** What CreaCore added: the file in front. Shown as a small note, not as typed. */
			context?: string;
			/** Names of what was added. */
			added?: string[];
	  }
	| {
			role: 'assistant';
			text: string;
			calls: Call[];
			/**
			 * The answer exactly as it came. Services want it back unchanged, with
			 * parts only they understand; another service gets text and calls.
			 */
			raw?: { connection: string; model: string; value: unknown; /** What came before it all: instructions and tools. */ under?: string };
			/** Why it ended early. */
			note?: string;
			tokens?: { in: number; out: number };
	  }
	| { role: 'results'; results: Result[] };

export type Answer = Extract<Message, { role: 'assistant' }>;

export interface ToolInfo {
	name: string;
	description: string;
	input: Record<string, unknown>;
}

export interface Ask {
	system: string;
	messages: readonly Message[];
	tools: readonly ToolInfo[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

export function parseInput(json: string): Record<string, unknown> | undefined {
	// Tools without anything to fill in.
	if (!json.trim()) return {};
	try {
		const value: unknown = JSON.parse(json);
		return isObject(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

const userText = (m: Extract<Message, { role: 'user' }>) => (m.context ? `${m.context}\n\n${m.text}` : m.text);
/** Reasoning in an answer only counts under the same instructions and tools. */
const rawFor = (m: Answer, c: Connection, under: string) => (m.raw?.connection === c.id && m.raw.model === c.model && (m.raw.under ?? under) === under ? m.raw.value : undefined);

/** Tells sets of instructions and tools apart. */
export function underOf({ system, tools }: Pick<Ask, 'system' | 'tools'>): string {
	const all = system + JSON.stringify(tools);
	let hash = 5381;
	for (let i = 0; i < all.length; i++) hash = ((hash * 33) ^ all.charCodeAt(i)) >>> 0;
	return `${all.length}-${hash.toString(36)}`;
}

/** Every call gets a result, also when the app was closed in between: services refuse a conversation where one is missing. */
export function whole(messages: readonly Message[]): Message[] {
	const out: Message[] = [];
	messages.forEach((m, i) => {
		out.push(m);
		if (m.role !== 'assistant' || !m.calls.length) return;
		const next = messages[i + 1];
		const given = next?.role === 'results' ? next.results : [];
		const missing = m.calls.filter((c) => !given.some((r) => r.id === c.id)).map((c): Result => ({ id: c.id, name: c.name, text: INTERRUPTED, failed: true }));
		if (next?.role !== 'results') out.push({ role: 'results', results: missing });
		else if (missing.length) messages = messages.map((x, n) => (n === i + 1 ? { role: 'results', results: [...given, ...missing] } : x));
	});
	return out;
}

/** The conversation as text, for a program that was not part of it. */
export function asText(messages: readonly Message[]): string {
	return messages
		.flatMap((m) => (m.role === 'user' ? [`Person: ${m.text}`] : m.role === 'assistant' ? [...(m.text ? [`You: ${m.text}`] : []), ...m.calls.map((c) => used(c.name, JSON.stringify(c.input ?? {}).slice(0, 300)))] : []))
		.join('\n\n');
}

/** Address and body of the request for the next answer. */
export function requestFor(connection: Connection, ask: Ask, usage = false): { url: string; body: Json } {
	return connection.style === 'anthropic' ? forAnthropic(connection, ask) : forOpenai(connection, ask, usage);
}

function forOpenai(c: Connection, { system, messages, tools }: Ask, usage: boolean): { url: string; body: Json } {
	const under = underOf({ system, tools });
	const out: Json[] = [{ role: 'system', content: system }];
	for (const m of messages) {
		if (m.role === 'user') out.push({ role: 'user', content: userText(m) });
		else if (m.role === 'assistant') {
			if (!m.text && !m.calls.length) continue;
			const raw = rawFor(m, c, under);
			out.push(
				isObject(raw)
					? raw
					: {
							role: 'assistant',
							content: m.text || null,
							...(m.calls.length && { tool_calls: m.calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) } })) })
						}
			);
		} else {
			for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.text || '(nothing)' });
			// Results are text only here, so pictures follow as if the person gave them.
			const pictures = m.results.filter((r) => r.picture);
			if (pictures.length) out.push({ role: 'user', content: [{ type: 'text', text: PICTURES }, ...pictures.map((r) => ({ type: 'image_url', image_url: { url: `data:${r.picture!.type};base64,${r.picture!.data}` } }))] });
		}
	}
	return {
		url: `${c.url}/chat/completions`,
		body: {
			model: c.model,
			messages: out,
			stream: true,
			...(usage && { stream_options: { include_usage: true } }),
			...(tools.length && { tools: tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.input } })) })
		}
	};
}

/** A long answer is no problem as it comes in pieces; models that can write less say so. */
const MOST_TOKENS = 32_000;

function forAnthropic(c: Connection, { system, messages, tools }: Ask): { url: string; body: Json } {
	const under = underOf({ system, tools });
	const out: { role: string; content: unknown[] }[] = [];
	const add = (role: string, content: unknown[]) => {
		if (!content.length) return;
		if (out.at(-1)?.role === role) out.at(-1)!.content.push(...content);
		else out.push({ role, content });
	};
	for (const m of messages) {
		if (m.role === 'user') add('user', [{ type: 'text', text: userText(m) }]);
		else if (m.role === 'assistant') {
			const raw = rawFor(m, c, under);
			add('assistant', Array.isArray(raw) ? raw : [...(m.text.trim() ? [{ type: 'text', text: m.text }] : []), ...m.calls.map((call) => ({ type: 'tool_use', id: call.id, name: call.name, input: call.input ?? {} }))]);
		} else
			add(
				'user',
				m.results.map((r) => ({
					type: 'tool_result',
					tool_use_id: r.id,
					content: [{ type: 'text', text: r.text || '(nothing)' }, ...(r.picture ? [{ type: 'image', source: { type: 'base64', media_type: r.picture.type, data: r.picture.data } }] : [])],
					...(r.failed && { is_error: true })
				}))
			);
	}
	return {
		url: `${c.url}/messages`,
		body: {
			model: c.model,
			max_tokens: Math.min(c.most || 8192, MOST_TOKENS),
			system,
			messages: out,
			stream: true,
			// What was sent before costs a tenth when it is sent again with the next question.
			cache_control: { type: 'ephemeral' },
			...(tools.length && { tools: tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input })) })
		}
	};
}

// ---- answers ---------------------------------------------------------------------------

/** Takes server-sent events out of text that comes in pieces. */
export class Events {
	#rest = '';
	/** The data of each event that is complete. */
	add(piece: string): string[] {
		this.#rest += piece;
		const out: string[] = [];
		for (;;) {
			const end = /\r?\n\r?\n/.exec(this.#rest);
			if (!end) return out;
			this.#take(this.#rest.slice(0, end.index), out);
			this.#rest = this.#rest.slice(end.index + end[0].length);
		}
	}
	/** What is left, from servers that leave out the last empty line. */
	end(): string[] {
		const out: string[] = [];
		this.#take(this.#rest, out);
		this.#rest = '';
		return out;
	}
	#take(event: string, out: string[]) {
		const data = event
			.split(/\r?\n/)
			.filter((l) => l.startsWith('data:'))
			.map((l) => l.slice(5).replace(/^ /, ''))
			.join('\n');
		if (data) out.push(data);
	}
}

/** Puts an answer together as it comes in. */
export interface Reader {
	/** One event. */
	add(data: string): void;
	/** What was said so far. */
	readonly text: string;
	/** What it is doing when it says nothing: thinking, or writing the input of a tool. */
	readonly doing: 'thinking' | string | undefined;
	/** The whole answer. Cut off, only its text counts. */
	finish(complete: boolean): Answer;
}

export function readerFor(style: Style, connection: Pick<Connection, 'id' | 'model'>): Reader {
	return style === 'anthropic' ? new AnthropicReader(connection) : new OpenaiReader(connection);
}

function parseEvent(data: string): Json | undefined {
	if (data === '[DONE]') return undefined;
	try {
		const value: unknown = JSON.parse(data);
		return isObject(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

export const TOO_LONG = 'The answer reached the most this model writes at once.';
export const REFUSED = 'The service did not want to answer this.';

/** Two calls with one id would mix up their results. */
function withOwnIds(calls: Call[]): boolean {
	return calls.every((c) => c.id) && new Set(calls.map((c) => c.id)).size === calls.length;
}

class OpenaiReader implements Reader {
	text = '';
	doing: string | undefined;
	#calls: { index: number; raw: Json; id: string; name: string; input: string }[] = [];
	/** Fields of the message that only this service knows, such as its reasoning. */
	#extra: Json = {};
	#end = '';
	#tokens: Answer['tokens'];

	constructor(private readonly connection: Pick<Connection, 'id' | 'model'>) {}

	add(data: string): void {
		const event = parseEvent(data);
		if (!event) return;
		if (event.error) throw new Error(errorText(event) ?? 'The service reported an error');
		if (isObject(event.usage)) this.#tokens = { in: Number(event.usage.prompt_tokens) || 0, out: Number(event.usage.completion_tokens) || 0 };
		const choice: unknown = Array.isArray(event.choices) ? event.choices[0] : undefined;
		if (!isObject(choice)) return;
		if (text(choice.finish_reason)) this.#end = text(choice.finish_reason);
		// Some servers send the whole message at once.
		const delta = isObject(choice.delta) ? choice.delta : isObject(choice.message) ? choice.message : undefined;
		if (!delta) return;
		for (const [key, value] of Object.entries(delta)) {
			if (key === 'content' || key === 'tool_calls' || key === 'role' || value === null || value === undefined) continue;
			if (typeof value === 'string') this.#extra[key] = text(this.#extra[key]) + value;
			else if (Array.isArray(value)) this.#extra[key] = [...(Array.isArray(this.#extra[key]) ? this.#extra[key] : []), ...value];
			else this.#extra[key] = value;
			if (/reason|think/.test(key)) this.doing = 'thinking';
		}
		if (text(delta.content)) {
			this.text += text(delta.content);
			this.doing = undefined;
		}
		if (Array.isArray(delta.tool_calls)) for (const part of delta.tool_calls) if (isObject(part)) this.#call(part);
	}

	#call(part: Json): void {
		const fn = isObject(part.function) ? part.function : {};
		const last = this.#calls.at(-1);
		// Without numbers, a new name or id is a new call.
		const index = typeof part.index === 'number' ? part.index : last && !text(fn.name) && (!text(part.id) || part.id === last.id) ? last.index : (last?.index ?? -1) + 1;
		let call = this.#calls.find((c) => c.index === index && !(text(part.id) && c.id && part.id !== c.id));
		if (!call) this.#calls.push((call = { index, raw: {}, id: '', name: '', input: '' }));
		const { index: _i, function: _f, ...rest } = part;
		Object.assign(call.raw, rest);
		call.id ||= text(part.id);
		call.name ||= text(fn.name);
		call.input += typeof fn.arguments === 'string' ? fn.arguments : isObject(fn.arguments) ? JSON.stringify(fn.arguments) : '';
		this.doing = call.name;
	}

	finish(complete: boolean): Answer {
		if (!complete) return { role: 'assistant', text: this.text, calls: [], tokens: this.#tokens };
		const cut = this.#end === 'length';
		const calls = cut ? [] : this.#calls.map((c): Call => ({ id: c.id, name: c.name, input: parseInput(c.input) }));
		const own = withOwnIds(calls);
		if (!own) calls.forEach((c) => (c.id = `call_${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`));
		const tool_calls = calls.map((c, i) => {
			const from = this.#calls[i]!;
			// Input that is no JSON is refused when it is sent back.
			return { ...from.raw, id: c.id, type: 'function', function: { name: c.name, arguments: c.input ? from.input || '{}' : '{}' } };
		});
		const value = { ...this.#extra, role: 'assistant', content: this.text || null, ...(tool_calls.length && { tool_calls }) };
		return {
			role: 'assistant',
			text: this.text,
			calls,
			raw: this.text || calls.length ? { connection: this.connection.id, model: this.connection.model, value } : undefined,
			note: cut ? TOO_LONG : this.#end === 'content_filter' || (text(this.#extra.refusal) && !this.text) ? REFUSED : undefined,
			tokens: this.#tokens
		};
	}
}

class AnthropicReader implements Reader {
	text = '';
	doing: string | undefined;
	#blocks: { block: Json; json: string }[] = [];
	#end = '';
	#in = 0;
	#out = 0;

	constructor(private readonly connection: Pick<Connection, 'id' | 'model'>) {}

	add(data: string): void {
		const event = parseEvent(data);
		if (!event) return;
		if (event.type === 'error') throw new Error(errorText(event) ?? 'The service reported an error');
		if (event.type === 'message_start' && isObject(event.message)) this.#usage(event.message.usage);
		if (event.type === 'message_delta') {
			this.#usage(event.usage);
			if (isObject(event.delta)) this.#end = text(event.delta.stop_reason);
		}
		const index = Number(event.index);
		if (event.type === 'content_block_start' && isObject(event.content_block)) {
			const block = { ...event.content_block };
			this.#blocks[index] = { block, json: '' };
			this.doing = block.type === 'thinking' || block.type === 'redacted_thinking' ? 'thinking' : block.type === 'tool_use' ? text(block.name) : undefined;
			if (block.type === 'text') {
				if (this.text) this.text += '\n\n';
				this.text += text(block.text);
			}
		}
		const at = this.#blocks[index];
		if (event.type !== 'content_block_delta' || !isObject(event.delta) || !at) return;
		const { delta } = event;
		if (delta.type === 'text_delta') {
			at.block.text = text(at.block.text) + text(delta.text);
			this.text += text(delta.text);
		} else if (delta.type === 'input_json_delta') at.json += text(delta.partial_json);
		else if (delta.type === 'thinking_delta') at.block.thinking = text(at.block.thinking) + text(delta.thinking);
		else if (delta.type === 'signature_delta') at.block.signature = text(at.block.signature) + text(delta.signature);
		else if (delta.type === 'citations_delta') at.block.citations = [...(Array.isArray(at.block.citations) ? at.block.citations : []), delta.citation];
	}

	#usage(usage: unknown): void {
		if (!isObject(usage)) return;
		const sum = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((n, key) => n + (Number(usage[key]) || 0), 0);
		if (sum) this.#in = sum;
		this.#out = Number(usage.output_tokens) || this.#out;
	}

	finish(complete: boolean): Answer {
		const tokens = this.#in ? { in: this.#in, out: this.#out } : undefined;
		// Only a call can be cut off by the length; thinking and text before it still count.
		const whole = complete && ['end_turn', 'tool_use', 'stop_sequence', 'pause_turn'].includes(this.#end);
		if (!whole) return { role: 'assistant', text: this.text, calls: [], tokens, note: !complete ? undefined : this.#end === 'max_tokens' || this.#end === 'model_context_window_exceeded' ? TOO_LONG : REFUSED };
		const calls: Call[] = [];
		const value = this.#blocks.filter(Boolean).flatMap(({ block, json }) => {
			if (block.type === 'tool_use') {
				const input = json ? parseInput(json) : isObject(block.input) ? block.input : {};
				calls.push({ id: text(block.id), name: text(block.name), input });
				return [{ ...block, input: input ?? {} }];
			}
			// An empty text is refused when it is sent back.
			return block.type === 'text' && !text(block.text).trim() ? [] : [block];
		});
		return { role: 'assistant', text: this.text, calls, raw: value.length ? { connection: this.connection.id, model: this.connection.model, value } : undefined, tokens };
	}
}

/** The message in an error, in the ways services write it. */
export function errorText(value: unknown): string | undefined {
	if (typeof value === 'string') {
		try {
			return errorText(JSON.parse(value));
		} catch {
			// A page of a proxy, for one.
			return value.trim() && !/^\s*</.test(value) ? value.trim().slice(0, 500) : undefined;
		}
	}
	const first: unknown = Array.isArray(value) ? value[0] : value;
	if (!isObject(first)) return undefined;
	const { error } = first;
	const found = isObject(error) ? text(error.message) : text(error) || text(first.message) || text(first.detail);
	return found.slice(0, 500) || undefined;
}

export interface Model {
	id: string;
	name: string;
	most?: number;
}

/** The models a service lists, the ones for something else than chatting left out. */
export function readModels(body: string): Model[] {
	const value: unknown = JSON.parse(body);
	const list = isObject(value) && Array.isArray(value.data) ? value.data : isObject(value) && Array.isArray(value.models) ? value.models : [];
	return list
		.filter(isObject)
		.map((m) => ({ id: (text(m.id) || text(m.name)).replace(/^models\//, ''), name: text(m.display_name) || text(m.id).replace(/^models\//, '') || text(m.name), most: Number(m.max_tokens) || undefined }))
		.filter((m) => m.id && !/embed|whisper|tts|dall-e|moderation|transcribe|realtime|gpt-image|imagen|veo|sora|-ocr/i.test(m.id));
}
