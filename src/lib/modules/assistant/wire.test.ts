import { describe, expect, it } from 'vitest';
import { readAddress, reachOf, TEMPLATES, type Connection } from './providers';
import { errorText, Events, readerFor, readModels, requestFor, REFUSED, TOO_LONG, type Message } from './wire';

const openai: Connection = { id: 'a', template: 'openai', name: 'x', style: 'openai', url: 'https://api.openai.com/v1', model: 'm' };
const anthropic: Connection = { ...openai, id: 'b', template: 'anthropic', style: 'anthropic', url: 'https://api.anthropic.com/v1' };
const tools = [{ name: 'read_file', description: 'Reads', input: { type: 'object' } }];
const read = (c: Connection, events: object[]) => {
	const reader = readerFor(c.style, c);
	for (const e of events) reader.add(JSON.stringify(e));
	return reader;
};
const delta = (d: object, finish_reason: string | null = null) => ({ choices: [{ delta: d, finish_reason }] });

describe('addresses', () => {
	it('reads ports, hosts and whole addresses', () => {
		expect(['11434', ':8080', 'localhost:1234', '192.168.1.5:8080/v1/', 'ai.example.com', 'https://x.test/api/v1/chat/completions'].map((a) => readAddress(a))).toEqual([
			'http://localhost:11434/v1',
			'http://localhost:8080/v1',
			'http://localhost:1234/v1',
			'http://192.168.1.5:8080/v1',
			'https://ai.example.com/v1',
			'https://x.test/api/v1'
		]);
		expect(['', 'file:///c:/x', 'https://me:pw@x.test', 'https://x.test/?a=b'].map((a) => readAddress(a))).toEqual([undefined, undefined, undefined, undefined]);
	});
	it('says how far a question travels', () => {
		const of = (url: string) => reachOf({ template: 'custom', url });
		expect([of('http://localhost:1/v1'), of('http://192.168.1.5/v1'), of('https://api.openai.com/v1'), of('http://127.0.0.1.evil.test/v1')]).toEqual(['computer', 'network', 'internet', 'internet']);
		expect(TEMPLATES.filter((t) => t.kind === 'cloud').every((t) => reachOf({ template: t.id, url: t.url }) === 'internet')).toBe(true);
	});
});

describe('events', () => {
	it('come in any pieces', () => {
		const events = new Events();
		const whole = 'event: a\ndata: {"x":1}\n\n: waiting\n\ndata: two\r\ndata: lines\r\n\r\ndata: last';
		const out = [...whole].flatMap((c) => events.add(c));
		expect([...out, ...events.end()]).toEqual(['{"x":1}', 'two\nlines', 'last']);
	});
});

describe('OpenAI style', () => {
	it('puts text and calls together and gives them back as they came', () => {
		const reader = read(openai, [
			delta({ role: 'assistant', content: 'Let ' }),
			delta({ content: 'me see', reasoning_content: 'hm' }),
			delta({ tool_calls: [{ index: 0, id: 'c1', type: 'function', extra_content: { google: { thought_signature: 's' } }, function: { name: 'read_file', arguments: '{"pa' } }] }),
			delta({ tool_calls: [{ index: 1, id: 'c2', function: { name: 'read_file', arguments: '' } }] }),
			delta({ tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] }),
			delta({}, 'tool_calls'),
			{ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } }
		]);
		const answer = reader.finish(true);
		expect(answer).toMatchObject({ text: 'Let me see', calls: [{ id: 'c1', name: 'read_file', input: { path: 'a' } }, { id: 'c2', input: {} }], tokens: { in: 5, out: 2 } });
		const messages: Message[] = [{ role: 'user', text: 'hi', context: 'file' }, answer, { role: 'results', results: [{ id: 'c1', name: 'read_file', text: 'A', picture: { type: 'image/png', data: 'AA' } }, { id: 'c2', name: 'read_file', text: '' }] }];
		const { url, body } = requestFor(openai, { system: 's', messages, tools });
		expect(url).toBe('https://api.openai.com/v1/chat/completions');
		const sent = body.messages as Record<string, unknown>[];
		expect(sent.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'user']);
		expect(sent[1]!.content).toBe('file\n\nhi');
		expect(sent[2]).toMatchObject({ reasoning_content: 'hm', tool_calls: [{ id: 'c1', extra_content: { google: { thought_signature: 's' } }, function: { arguments: '{"path":"a"}' } }, { id: 'c2', function: { arguments: '{}' } }] });
		// Another service gets only what every service knows.
		const other = requestFor({ ...openai, id: 'z' }, { system: 's', messages, tools }).body.messages as object[];
		expect(JSON.stringify(other)).not.toMatch(/thought_signature|reasoning/);
	});
	it('takes calls without numbers or ids', () => {
		const answer = read(openai, [delta({ tool_calls: [{ function: { name: 'a', arguments: { x: 1 } } }] }), delta({ tool_calls: [{ function: { name: 'b', arguments: '{}' } }] })]).finish(true);
		expect(answer.calls.map((c) => [c.name, c.input])).toEqual([['a', { x: 1 }], ['b', {}]]);
		expect(new Set(answer.calls.map((c) => c.id)).size).toBe(2);
	});
	it('does not run what was cut off or is no JSON', () => {
		const call = delta({ tool_calls: [{ index: 0, id: 'c', function: { name: 'a', arguments: '{"x' } }] });
		expect(read(openai, [call, delta({}, 'length')]).finish(true)).toMatchObject({ calls: [], note: TOO_LONG });
		expect(read(openai, [call]).finish(false).calls).toEqual([]);
		expect(read(openai, [call, delta({}, 'tool_calls')]).finish(true).calls[0]!.input).toBeUndefined();
	});
	it('reports errors in the middle', () => {
		expect(() => read(openai, [{ error: { message: 'busy' } }])).toThrow('busy');
	});
});

describe('Anthropic style', () => {
	const events = [
		{ type: 'message_start', message: { usage: { input_tokens: 3, cache_read_input_tokens: 7, output_tokens: 1 } } },
		{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
		{ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
		{ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
		{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hi' } },
		{ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 't1', name: 'read_file', input: {} } },
		{ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":' } },
		{ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"a"}' } }
	];
	it('keeps thinking for the model that thought it, and for no other', () => {
		const answer = read(anthropic, [...events, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } }]).finish(true);
		expect(answer).toMatchObject({ text: 'Hi', calls: [{ id: 't1', input: { path: 'a' } }], tokens: { in: 10, out: 9 } });
		const messages: Message[] = [{ role: 'user', text: 'x' }, answer, { role: 'results', results: [{ id: 't1', name: 'read_file', text: 'no', failed: true }] }, { role: 'user', text: 'and?' }];
		const body = requestFor({ ...anthropic, most: 4096 }, { system: 's', messages, tools }).body;
		expect(body.max_tokens).toBe(4096);
		const sent = body.messages as { role: string; content: Record<string, unknown>[] }[];
		expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
		expect(sent[1]!.content).toMatchObject([{ type: 'thinking', signature: 'sig' }, { type: 'text' }, { type: 'tool_use', input: { path: 'a' } }]);
		expect(sent[2]!.content).toMatchObject([{ type: 'tool_result', is_error: true }, { type: 'text', text: 'and?' }]);
		const other = requestFor({ ...anthropic, model: 'other' }, { system: 's', messages, tools }).body;
		expect(JSON.stringify(other)).not.toContain('thinking');
	});
	it('runs nothing after a refusal or a cut', () => {
		const end = (stop_reason: string) => read(anthropic, [...events, { type: 'message_delta', delta: { stop_reason } }]).finish(true);
		expect(end('refusal')).toMatchObject({ calls: [], note: REFUSED });
		expect(end('schema_enforcement_failed')).toMatchObject({ calls: [] });
		expect(end('max_tokens')).toEqual({ role: 'assistant', text: 'Hi', calls: [], note: TOO_LONG, tokens: { in: 10, out: 1 } });
	});
});

describe('lists and errors', () => {
	it('reads the models of a service', () => {
		expect(readModels('{"data":[{"id":"models/gemini-x"},{"id":"text-embedding-3"},{"id":"claude","display_name":"Claude","max_tokens":64000}]}')).toEqual([
			{ id: 'gemini-x', name: 'gemini-x', most: undefined },
			{ id: 'claude', name: 'Claude', most: 64000 }
		]);
	});
	it('finds the message of an error', () => {
		expect(errorText('{"error":{"message":"a"}}')).toBe('a');
		expect(errorText('[{"error":{"message":"b"}}]')).toBe('b');
		expect(errorText('{"error":"c"}')).toBe('c');
		expect(errorText('<html>')).toBeUndefined();
	});
});
