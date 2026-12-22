import { expect, it } from 'vitest';
import { findKinds } from './folder-contents';

it('finds which kinds of files a folder has', () => {
	const tests = new Map([
		['media', (p: string) => /\.(png|mp3)$/.test(p)],
		['notes', (p: string) => p.endsWith('.md')],
		['pack', (p: string) => /(^|\/)pack\.mcmeta$/.test(p)]
	]);
	expect([...findKinds(['src/a.ts', 'Art/Logo.PNG', 'packs/one/pack.mcmeta'], tests)].sort()).toEqual(['media', 'pack']);
	expect(findKinds([], tests).size).toBe(0);
});
