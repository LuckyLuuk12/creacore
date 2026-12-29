import { describe, expect, it } from 'vitest';
import { McpSession, type Serving } from './mcp';
import type { Tool } from './tools/tool';
import type { Call, Result } from './wire';

const tool = (name: string, kind: Tool['kind']): Tool => ({ name, kind, description: `Does ${name}`, input: { type: 'object', properties: {} }, about: () => '', run: async () => '' });

function make(call: (call: Call, signal: AbortSignal) => Promise<Result>) {
	const names: string[] = [];
	const serving: Serving = { version: '1.2.3', tools: () => [tool('read_file', 'read'), tool('edit_file', 'edit')], call, named: (n) => names.push(n) };
	const session = new McpSession(serving);
	const ask = async (id: number, method: string, params?: object) => JSON.parse((await session.handle(id, JSON.stringify({ jsonrpc: '2.0', id, method, params })))!);
	return { session, ask, names };
}

describe('the server for other programs', () => {
	it('says what it is, in the version the program speaks', async () => {
		const { ask, names } = make(async () => ({ id: '', name: '', text: '' }));
		const known = await ask(1, 'initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'claude-code' } });
		expect(known).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'creacore', version: '1.2.3' } } });
		expect((await ask(2, 'initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion).toBe('2025-11-25');
		expect(names).toEqual(['claude-code']);
		expect((await ask(3, 'ping')).result).toEqual({});
	});

	it('lists tools with whether they change something', async () => {
		const { ask } = make(async () => ({ id: '', name: '', text: '' }));
		const { tools } = (await ask(1, 'tools/list')).result;
		expect(tools.map((t: { name: string; annotations: { readOnlyHint: boolean } }) => [t.name, t.annotations.readOnlyHint])).toEqual([['read_file', true], ['edit_file', false]]);
	});

	it('runs a tool, with pictures and failures', async () => {
		const { ask } = make(async (c) => (c.name === 'bad' ? { ...c, text: 'No.', failed: true } : { ...c, text: JSON.stringify(c.input), picture: { type: 'image/png', data: 'AAAA' } }));
		expect((await ask(1, 'tools/call', { name: 'x', arguments: { a: 1 } })).result).toEqual({ content: [{ type: 'text', text: '{"a":1}' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], isError: false });
		expect((await ask(2, 'tools/call', { name: 'bad' })).result).toEqual({ content: [{ type: 'text', text: 'No.' }], isError: true });
		expect((await ask(3, 'tools/call', {})).error.code).toBe(-32602);
		expect((await ask(4, 'resources/list')).error.code).toBe(-32601);
	});

	it('stops a call that nobody waits for', async () => {
		const stopped: string[] = [];
		const { session, ask } = make((c, signal) => new Promise((resolve) => signal.addEventListener('abort', () => (stopped.push(c.name), resolve({ ...c, text: 'stopped' })))));
		const calls = [ask(1, 'tools/call', { name: 'a' }), ask(2, 'tools/call', { name: 'b' }), ask(3, 'tools/call', { name: 'c' })];
		expect(await session.handle(undefined, '{"method":"notifications/cancelled","params":{"requestId":2}}')).toBeUndefined();
		session.gone(1);
		session.close();
		await Promise.all(calls);
		expect(stopped).toEqual(['b', 'a', 'c']);
	});
});
