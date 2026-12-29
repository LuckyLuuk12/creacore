import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeParts } from '#lib/app/inside-folder.ts';
import { allowedUrl } from './api';
import { FRAME_HASH, FRAME_SCRIPT } from './frame';
import { describePermission, morePermissions, parseManifest } from './manifest';
import template from './template/creacore.json?raw';
import { readTree } from './tree';

const manifest = (more: object) => JSON.stringify({ id: 'a-plugin', name: 'A', version: '1', api: 1, main: 'main.js', ...more });

describe('creacore.json', () => {
	it('reads the template', () => {
		const m = parseManifest(template);
		expect(m).toMatchObject({ id: 'word-count', permissions: ['editor'], startup: true });
		expect(m.commands[0]).toEqual({ id: 'count', title: 'Count Words', menu: 'editor' });
	});

	it('refuses what it does not know or trust', () => {
		for (const more of [{ id: 'Up' }, { id: 'a.b' }, { id: '../x' }, { api: 2 }, { main: '../main.js' }, { main: '/main.js' }, { main: 'a.ts' }, { permissions: ['everything'] }, { permissions: ['network:*'] }, { permissions: ['network:localhost'] }, { permissions: ['network:127.0.0.1'] }, { commands: [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }] }, { viewers: [{ id: 'v', title: 'V', extensions: ['.x'] }] }, { settings: [{ key: 'a', title: 'A', type: 'number', default: '1' }] }, { status: [{ id: 's', title: 'S', command: 'none' }] }])
			expect(() => parseManifest(manifest(more)), JSON.stringify(more)).toThrow(/creacore\.json/);
	});

	it('takes out characters that turn text around', () => {
		expect(parseManifest(manifest({ name: 'Nice\u202Eevil\n' })).name).toBe('Nice evil');
	});

	it('knows what is new', () => {
		expect(morePermissions(['editor', 'network:a.com'], ['editor'])).toEqual(['network:a.com']);
		expect(describePermission('network:api.example.com')).toMatch(/api\.example\.com$/);
		expect(describePermission('constructor')).toBeUndefined();
	});
});

it('keeps plugins inside the open folder, and out of hidden files', () => {
	expect(safeParts('a/b c.txt')).toEqual(['a', 'b c.txt']);
	expect(safeParts('a\\b')).toEqual(['a', 'b']);
	for (const path of ['', '/etc/x', '../x', 'a/../../x', 'a\\..\\..\\x', './x', 'C:/x', 'a:stream', '.git/hooks/x', 'a/.env', 'GIT~1/x', 'a. ', 'a.', 'a//b', '//server/share', 5, null]) expect(() => safeParts(path), String(path)).toThrow();
});

it('allows only the named hosts, over https', () => {
	const may = ['network:api.example.com'];
	expect(allowedUrl('https://api.example.com/x?y=1', may).pathname).toBe('/x');
	for (const url of ['http://api.example.com', 'https://example.com', 'https://api.example.com.evil.com', 'https://api.example.com@evil.com', 'https://evil.com#api.example.com', 'https://api.example.com:8443', 'https://u:p@api.example.com', 'file:///c:/x', 'nonsense', undefined]) expect(() => allowedUrl(url, may), String(url)).toThrow();
});

it('allows the script of the plugin frame, and only that, by its hash', () => {
	expect(`sha256-${createHash('sha256').update(FRAME_SCRIPT).digest('base64')}`).toBe(FRAME_HASH);
	const policy = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp as string;
	expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' '${FRAME_HASH}';`);
});

describe('drawing', () => {
	it('keeps only what it knows', () => {
		expect(readTree(['Hi', 0, null, { type: 'button', text: 'Go', onClick: { call: 'ui:1' }, onmouseover: 'x' }])).toEqual({
			type: 'column',
			children: [{ type: 'text', text: 'Hi' }, { type: 'text', text: '0' }, { type: 'button', text: 'Go', primary: false, disabled: false, onClick: { call: 'ui:1' } }]
		});
	});
	it('refuses unknown, endless and unsafe parts', () => {
		expect(() => readTree({ type: 'html', text: '<b>' })).toThrow(/no part/);
		expect(() => readTree(Array(6000).fill('a'))).toThrow(/too much/);
		const loop: unknown[] = [];
		loop.push(loop);
		expect(() => readTree(loop)).toThrow(/too deeply/);
		expect(() => readTree({ type: 'image', bytes: new Uint8Array(1), mime: 'image/svg+xml' })).toThrow(/image/);
	});
});
