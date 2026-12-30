import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: async (url: string) => void opened.push(url) }));
vi.mock('#lib/core/platform/platform.ts', async (original) => ({ ...(await original<object>()), isTauri: () => true }));

import { openExternalUrl } from './native';

type Permission = string | { identifier: string; allow?: { url?: string }[] };

beforeEach(() => void (opened.length = 0));

it('opens only addresses that the app may open', async () => {
	const { permissions } = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as { permissions: Permission[] };
	// Without a list of its own the permission allows no address at all.
	const allowed = permissions.flatMap((p) => (typeof p === 'object' && p.identifier === 'opener:allow-open-url' ? (p.allow ?? []) : [])).map((a) => a.url!.replace(/\*$/, ''));
	for (const url of ['https://github.com/LuckyLuuk12/creacore/issues/new', 'http://localhost:5173/?a=[1]', 'HTTPS://example.com', 'mailto:a@example.com']) await openExternalUrl(url);
	expect(opened).toHaveLength(4);
	for (const url of opened) expect(allowed.some((start) => url.startsWith(start)), url).toBe(true);
});

it('refuses other addresses', async () => {
	for (const url of ['file:///C:/Windows/System32/calc.exe', 'ms-settings:', 'javascript:alert(1)', 'C:\\a.exe']) await expect(openExternalUrl(url)).rejects.toThrow('Not a web address');
	expect(opened).toEqual([]);
});
