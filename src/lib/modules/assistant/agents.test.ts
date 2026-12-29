import { describe, expect, it } from 'vitest';
import { AgentReader, type AgentEvent } from './agents';
import type { AgentKind } from './providers';

const read = (agent: AgentKind, lines: (object | string)[]) => {
	const reader = new AgentReader(agent);
	return lines.flatMap((l) => reader.read(typeof l === 'string' ? l : JSON.stringify(l)));
};
const textOf = (events: AgentEvent[]) => events.map((e) => ('text' in e ? e.text : '')).join('');

describe('what AI programs write', () => {
	it('reads Claude Code in pieces, once', () => {
		const piece = (text: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
		const start = { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } };
		const events = read('claude', [
			'a warning',
			{ type: 'system', subtype: 'init', session_id: 's1' },
			start,
			piece('Hel'),
			piece('lo'),
			{ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } },
			{ ...piece('from a helper'), parent_tool_use_id: 'x' },
			start,
			piece('Bye'),
			{ type: 'result', subtype: 'success', is_error: false, result: 'Bye', usage: { input_tokens: 1, cache_read_input_tokens: 10, output_tokens: 5 } }
		]);
		expect(textOf(events)).toBe('Hello\n\nBye');
		expect(events).toContainEqual({ session: 's1' });
		expect(events).toContainEqual({ tokens: { in: 11, out: 5 } });
	});

	it('reads whole messages, and what went wrong', () => {
		expect(textOf(read('claude', [{ type: 'assistant', message: { content: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }] } }, { type: 'result', subtype: 'success', result: 'B' }]))).toBe('A\n\nB');
		expect(read('claude', [{ type: 'result', subtype: 'success', is_error: true, result: 'Please run /login' }])).toEqual([{ error: 'Please run /login' }]);
	});

	it('reads Codex', () => {
		const events = read('codex', [
			{ type: 'thread.started', thread_id: 't1' },
			{ type: 'item.started', item: { type: 'reasoning' } },
			{ type: 'item.completed', item: { type: 'agent_message', text: 'One' } },
			{ type: 'item.completed', item: { type: 'mcp_tool_call' } },
			{ type: 'item.completed', item: { type: 'agent_message', text: 'Two' } },
			{ type: 'turn.completed', usage: { input_tokens: 7, output_tokens: 3 } }
		]);
		expect(textOf(events)).toBe('One\n\nTwo');
		expect(events[0]).toEqual({ session: 't1' });
		expect(events.at(-1)).toEqual({ tokens: { in: 7, out: 3 } });
		expect(read('codex', [{ type: 'turn.failed', error: { message: 'No credit' } }])).toEqual([{ error: 'No credit' }]);
	});

	it('reads Gemini CLI', () => {
		const events = read('gemini', [{ type: 'init', session_id: 'g1' }, { type: 'message', role: 'user', content: 'x' }, { type: 'message', role: 'assistant', content: 'Hel', delta: true }, { type: 'message', role: 'assistant', content: 'lo', delta: true }, { type: 'error', severity: 'warning', message: 'w' }, { type: 'result', status: 'success', stats: { input_tokens: 2, output_tokens: 1 } }]);
		expect(textOf(events)).toBe('Hello');
		expect(events).not.toContainEqual({ error: 'w' });
	});

	it('takes nonsense', () => {
		for (const agent of ['claude', 'codex', 'gemini'] as const) expect(read(agent, ['', '[]', 'null', '5', '{}', '{"type":"result"}', '{"type":"item.completed","item":null}', '{"type":"stream_event","event":5}'])).toEqual([]);
	});
});
