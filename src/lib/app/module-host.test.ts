import { describe, expect, it } from 'vitest';
import { LogService } from '#lib/core/logging/log-service.ts';
import { MemoryStateStorage } from '#lib/core/persistence/state-storage.ts';
import type { Application } from './application.svelte';
import type { ModuleDefinition } from './module';
import { ModuleHost } from './module-host';

/** An opt-in module that notes when its code loads, registers and goes. */
function optIn(id: string, seen: string[], more: Partial<ModuleDefinition> = {}): ModuleDefinition {
	return {
		id,
		name: id,
		enabledByDefault: false,
		load: async () => {
			seen.push(`load ${id}`);
			return {
				register: ({ subscriptions }) => {
					seen.push(`register ${id}`);
					subscriptions.add({ dispose: () => seen.push(`dispose ${id}`) });
				}
			};
		},
		...more
	};
}

async function hostOf(modules: ModuleDefinition[], storage = new MemoryStateStorage()) {
	const host = new ModuleHost({} as Application, new LogService(), storage);
	await host.load();
	for (const module of modules) host.add(module);
	await host.initializeAll();
	return host;
}

describe('modules whose code comes apart', () => {
	it('loads nothing of a module that is off', async () => {
		const seen: string[] = [];
		const host = await hostOf([optIn('a', seen)]);
		expect(seen).toEqual([]);
		expect(host.list()[0]).toMatchObject({ id: 'a', state: 'disabled', enabled: false });
	});

	it('loads it once when it is turned on, and at the next start', async () => {
		const seen: string[] = [];
		const storage = new MemoryStateStorage();
		const host = await hostOf([optIn('a', seen)], storage);
		await Promise.all([host.enable('a'), host.enable('a')]);
		expect(seen).toEqual(['load a', 'register a']);
		await host.disable('a');
		await host.enable('a');
		expect(seen).toEqual(['load a', 'register a', 'dispose a', 'register a']);
		await host.flush();

		const next: string[] = [];
		await hostOf([optIn('a', next)], storage);
		expect(next).toEqual(['load a', 'register a']);
	});

	it('registers in order of dependencies, however long each takes to load', async () => {
		const seen: string[] = [];
		const slow = optIn('base', seen);
		const host = await hostOf([optIn('top', seen, { dependencies: ['base'] }), { ...slow, load: async () => (await new Promise((r) => setTimeout(r, 20)), slow.load!()) }]);
		await host.enable('top');
		expect(seen.filter((s) => s.startsWith('register'))).toEqual(['register base', 'register top']);
	});

	it('marks a module whose code cannot be loaded, and tries again', async () => {
		const seen: string[] = [];
		const good = optIn('a', seen);
		let broken = true;
		const host = await hostOf([{ ...good, load: async () => (broken ? Promise.reject(new Error('gone')) : good.load!()) }]);
		await host.enable('a');
		expect(host.list()[0]).toMatchObject({ state: 'failed', error: 'gone' });
		broken = false;
		await host.enable('a');
		expect(host.state('a')).toBe('initialized');
		expect(host.list()[0]!.error).toBeUndefined();
	});
});
