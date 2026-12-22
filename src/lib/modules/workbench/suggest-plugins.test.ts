import { expect, it } from 'vitest';
import type { ModuleInfo } from '#lib/app/module-host.ts';
import { pluginFor } from './suggest-plugins';

const plugin = (id: string, more: Partial<ModuleInfo>): ModuleInfo => ({ id, name: id, required: false, dependencies: [], state: 'disabled', enabled: false, declined: false, ...more });

it('offers a plugin once, and not one that is on or was turned off', () => {
	const http = plugin('http', { suggestFor: { files: ['http'] } });
	const pack = plugin('pack', { suggestFor: { folder: (names) => names.includes('pack.mcmeta') } });
	const all = [plugin('other', {}), http, pack];
	expect(pluginFor(all, [], { ext: 'http' })).toBe(http);
	expect(pluginFor(all, ['http'], { ext: 'http' })).toBeUndefined();
	expect(pluginFor([{ ...http, declined: true }], [], { ext: 'http' })).toBeUndefined();
	expect(pluginFor([{ ...http, enabled: true }], [], { ext: 'http' })).toBeUndefined();
	expect(pluginFor(all, [], { names: ['pack.mcmeta'] })).toBe(pack);
	expect(pluginFor(all, [], { names: ['readme.md'] })).toBeUndefined();
});
