import { expect, it } from 'vitest';
import { fill, mergeEnvironments, parseHttpFile, requestAt, toCurl } from './http-file';

const text = `@host = https://example.com
@api = {{host}}/v1

### Sign in
# @name login
POST {{api}}/login HTTP/1.1
Content-Type: application/json
# a comment

{
  "user": "a"
}

> {% client.test() %}
### List
// @no-redirect
GET {{api}}/items
  ?page=1
  &size={{size}}
Authorization: Bearer {{login.response.body.data.token}}

###
https://example.com/plain
###
PUT https://example.com/file

< ./photo.png
### only a title
`;

it('reads requests', () => {
	const f = parseHttpFile(text.replaceAll('\n', '\r\n'));
	expect(f.variables).toEqual({ host: 'https://example.com', api: '{{host}}/v1' });
	expect(f.requests.map((r) => [r.name, r.method, r.line])).toEqual([['login', 'POST', 5], ['List', 'GET', 16], ['GET https://example.com/plain', 'GET', 22], ['PUT https://example.com/file', 'PUT', 24]]);
	expect(f.requests[0]).toMatchObject({ headers: [['Content-Type', 'application/json']], body: '{\n  "user": "a"\n}', noRedirect: false });
	expect(f.requests[1]).toMatchObject({ url: '{{api}}/items?page=1&size={{size}}', noRedirect: true });
	expect(f.requests[3]!.bodyFile).toBe('./photo.png');
	expect(requestAt(f, 10)!.name).toBe('login');
	expect(requestAt(f, 0)!.name).toBe('PUT https://example.com/file');
});

it('fills in variables', () => {
	const vars = { host: 'x', api: '{{host}}/v1', loop: '{{loop}}' };
	const answers = new Map([['login', { headers: [['X-Id', '7']] as [string, string][], text: '{"data":{"token":"abc","list":[{"n":3}]}}' }]]);
	expect(fill('{{ api }}/a', vars)).toBe('x/v1/a');
	expect(fill('{{login.response.body.$.data.token}} {{login.response.body.data.list[0].n}} {{login.response.headers.x-id}}', vars, answers)).toBe('abc 3 7');
	expect(fill('{{$guid}}', {})).toMatch(/^[0-9a-f-]{36}$/);
	expect(Number(fill('{{$randomInt 5 6}}', {}))).toBe(5);
	expect(() => fill('{{nope}}', vars)).toThrow('nope');
	expect(() => fill('{{loop}}', vars)).toThrow('itself');
	expect(() => fill('{{login.response.body.x}}', vars)).toThrow('first');
	expect(() => fill('{{constructor}}', vars)).toThrow('not set');
});

it('merges environments and writes curl', () => {
	expect(mergeEnvironments('{"dev":{"a":"1","n":2}}', undefined, '{"dev":{"a":"secret"},"live":{}}')).toEqual({ dev: { a: 'secret', n: '2' }, live: {} });
	mergeEnvironments('{"__proto__":{"polluted":"x"},"a":{"__proto__":"y"}}');
	expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	expect(toCurl({ method: 'POST', url: 'https://x', headers: [['A', "it's"]], body: '{}' })).toBe("curl -X POST 'https://x' \\\n  -H 'A: it'\\''s' \\\n  --data-raw '{}'");
});
