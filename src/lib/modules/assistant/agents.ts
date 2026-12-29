/** AI programs with a command line (assistant/agents.rs): starting them, and reading what they write. */
import type { AgentKind } from './providers';

export type AgentEvent = { text: string } | { session: string } | { error: string } | { tokens: { in: number; out: number } } | { thinking: true };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const n = (v: unknown) => Number(v) || 0;

/** Reads the lines of one answer. Each program writes one JSON object per line, in its own way. */
export class AgentReader {
	/** Text came in pieces, so whole messages would repeat it. */
	#pieces = false;
	#any = false;

	constructor(private readonly agent: AgentKind) {}

	read(line: string): AgentEvent[] {
		let event: unknown;
		try {
			event = JSON.parse(line);
		} catch {
			// Warnings between the lines.
			return [];
		}
		if (!isObject(event)) return [];
		return this.agent === 'claude' ? this.#claude(event) : this.agent === 'codex' ? this.#codex(event) : this.#gemini(event);
	}

	/** Paragraphs that come as separate messages stay apart. */
	#say(value: string, starts: boolean): AgentEvent[] {
		if (!value) return [];
		const apart = starts && this.#any ? '\n\n' : '';
		this.#any = true;
		return [{ text: apart + value }];
	}

	#claude(e: Json): AgentEvent[] {
		// What a helper of its own says is not the answer.
		if (e.parent_tool_use_id) return [];
		if (e.type === 'system' && e.subtype === 'init' && text(e.session_id)) return [{ session: text(e.session_id) }];
		if (e.type === 'stream_event' && isObject(e.event)) {
			const inner = e.event;
			if (inner.type === 'content_block_start' && isObject(inner.content_block)) {
				this.#pieces = true;
				if (inner.content_block.type === 'thinking') return [{ thinking: true }];
				if (inner.content_block.type === 'text' && this.#any) return [{ text: '\n\n' }];
			}
			if (inner.type === 'content_block_delta' && isObject(inner.delta) && inner.delta.type === 'text_delta') return this.#say(text(inner.delta.text), false);
			return [];
		}
		if (e.type === 'assistant' && !this.#pieces && isObject(e.message) && Array.isArray(e.message.content)) {
			return e.message.content.filter(isObject).flatMap((b) => (b.type === 'text' ? this.#say(text(b.text), true) : []));
		}
		if (e.type === 'result') {
			const out: AgentEvent[] = [];
			if (isObject(e.usage)) out.push({ tokens: { in: n(e.usage.input_tokens) + n(e.usage.cache_creation_input_tokens) + n(e.usage.cache_read_input_tokens), out: n(e.usage.output_tokens) } });
			if (e.is_error || (text(e.subtype) && e.subtype !== 'success')) out.push({ error: text(e.result) || (Array.isArray(e.errors) ? e.errors.map(String).join('\n') : '') || text(e.subtype) });
			else if (!this.#any) out.push(...this.#say(text(e.result), false));
			return out;
		}
		return [];
	}

	#codex(e: Json): AgentEvent[] {
		if (e.type === 'thread.started' && text(e.thread_id)) return [{ session: text(e.thread_id) }];
		if (e.type === 'item.completed' && isObject(e.item) && e.item.type === 'agent_message') return this.#say(text(e.item.text), true);
		if (e.type === 'item.started' && isObject(e.item) && e.item.type === 'reasoning') return [{ thinking: true }];
		if (e.type === 'turn.completed' && isObject(e.usage)) return [{ tokens: { in: n(e.usage.input_tokens), out: n(e.usage.output_tokens) } }];
		if (e.type === 'turn.failed') return [{ error: (isObject(e.error) && text(e.error.message)) || 'The program could not answer' }];
		return [];
	}

	#gemini(e: Json): AgentEvent[] {
		if (e.type === 'init' && text(e.session_id)) return [{ session: text(e.session_id) }];
		if (e.type === 'message' && e.role === 'assistant') return this.#say(text(e.content), !e.delta);
		if (e.type === 'error' && e.severity !== 'warning') return [{ error: text(e.message) || 'The program could not answer' }];
		if (e.type === 'result') {
			const out: AgentEvent[] = [];
			const { stats } = e;
			if (isObject(stats)) out.push({ tokens: { in: n(stats.input_tokens), out: n(stats.output_tokens) } });
			if (e.status === 'error') out.push({ error: (isObject(e.error) && text(e.error.message)) || 'The program could not answer' });
			return out;
		}
		return [];
	}
}

export interface Found {
	path: string;
	version: string;
}

const native = () => import('#lib/core/platform/backend.ts');
export const findAgent = async (agent: AgentKind) => (await native()).invoke<Found | null>('ai_agent_find', { agent });
export const checkAgent = async (path: string) => (await native()).invoke<Found | null>('ai_agent_check', { path });

export interface Turn {
	agent: AgentKind;
	path: string;
	model: string;
	session?: string;
	prompt: string;
}

/** Runs one answer. Ends when the program ends; what went wrong is thrown. */
export async function runAgent(server: number, turn: Turn, onEvent: (event: AgentEvent) => void, signal: AbortSignal): Promise<void> {
	const { invoke, Channel } = await native();
	type HostEvent = { kind: 'message'; data: string } | { kind: 'log'; line: string; error: boolean } | { kind: 'exit'; code: number | null };
	const reader = new AgentReader(turn.agent);
	const complaints: string[] = [];
	let failure: string | undefined;
	let end!: (code: number | null) => void;
	const ended = new Promise<number | null>((resolve) => (end = resolve));
	const channel = new Channel<HostEvent>((event) => {
		if (event.kind === 'exit') return end(event.code);
		if (event.kind !== 'log') return;
		if (event.error) {
			if (event.line.trim()) complaints.push(event.line.trim());
			if (complaints.length > 20) complaints.shift();
			return;
		}
		for (const e of reader.read(event.line)) {
			if ('error' in e) failure = e.error;
			else if (!signal.aborted) onEvent(e);
		}
	});
	const id = await invoke<number>('ai_agent_start', { id: server, turn, onEvent: channel });
	const stop = () => {
		void invoke('node_host_stop', { id }).catch(() => undefined);
		end(null);
	};
	if (signal.aborted) stop();
	signal.addEventListener('abort', stop, { once: true });
	const code = await ended;
	signal.removeEventListener('abort', stop);
	// Takes it off the list; it has ended by itself.
	if (!signal.aborted) void invoke('node_host_stop', { id }).catch(() => undefined);
	if (signal.aborted) return;
	if (failure || code !== 0) throw new Error(failure || complaints.slice(-5).join('\n') || `The program ended with code ${code ?? 'unknown'}`);
}
