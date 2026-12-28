import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isFirstStart } from './first-start';
import { modulesFor, suggestUses, USES } from './uses';

const found = (extensions: Record<string, number>, names: Record<string, number> = {}) => [...suggestUses({ extensions, names, files: 0, complete: true })];

it('suggests what there are files for', () => {
	expect(found({ jpg: 3, png: 4, mp3: 2, xyz: 900 })).toEqual([['pictures', 7]]);
	expect(found({ epub: 1, pdf: 1 })).toEqual([['documents', 2]]);
	expect(found({}, { 'pack.mcmeta': 1, 'package.json': 2 })).toEqual([['code', 2], ['minecraft', 1]]);
	expect(found({})).toEqual([]);
});

it('turns on plugins that exist and are off by default, each once', () => {
	const optIn = globSync('src/lib/modules/*/about.ts').map((f) => /id: '([^']+)'/.exec(readFileSync(f, 'utf8'))![1]!);
	expect(USES.flatMap((u) => u.modules).filter((id) => !optIn.includes(id))).toEqual([]);
	expect(modulesFor(['models', 'minecraft', 'gone'])).toEqual(['blockbench', 'resource-pack', 'datapacks', 'nbt']);
});

it('comes for new people only, until they are through', () => {
	const state = (done: boolean) => ({ done, uses: [] });
	expect(isFirstStart('missing', state(false), null)).toBe(true);
	expect(isFirstStart('missing', state(false), '{}')).toBe(false);
	expect(isFirstStart('found', state(false), '{}')).toBe(true);
	expect(isFirstStart('found', state(true), '{}')).toBe(false);
});
