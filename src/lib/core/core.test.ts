import { parseXml } from './xml/xml';
import { describe, expect, it, vi } from 'vitest';
import { CommandRegistry, CommandUnavailableError } from './commands/command-registry';
import { ContextKeyService } from './context/context-key-service';
import { compileWhen, evaluateWhen, WhenSyntaxError } from './context/when';
import { EventBus } from './events/event-bus';
import { DisposableStore, toDisposable } from './lifecycle/disposable';
import { formatKeybinding, keybindingFromEvent, normalizeKeybinding } from './keybindings/keybinding';
import { KeybindingService } from './keybindings/keybinding-service';
import { NotificationService, OperationCancelledError } from './notifications/notification-service';
import { PersistedDocument } from './persistence/persisted-document';
import { MemoryStateStorage } from './persistence/state-storage';
import { fuzzyMatch } from './search/fuzzy';
import { createServiceId, ServiceRegistry } from './services/service-registry';
import { SettingsService } from './settings/settings-service';

declare module './settings/settings-service' {
	interface SettingValues {
		'test.flag': boolean;
		'test.size': number;
		'test.mode': string;
	}
}

const key = (code: string, k: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
	code,
	key: k,
	ctrlKey: false,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	...mods
});

describe('DisposableStore', () => {
	it('disposes in reverse order and only once', () => {
		const order: number[] = [];
		const store = new DisposableStore();
		store.add(toDisposable(() => order.push(1)));
		store.add(toDisposable(() => order.push(2)));
		store.dispose();
		store.dispose();
		expect(order).toEqual([2, 1]);
		// Adding after disposal disposes immediately.
		store.add(toDisposable(() => order.push(3)));
		expect(order).toEqual([2, 1, 3]);
	});
});

describe('EventBus', () => {
	interface Events {
		ping: { n: number };
	}
	it('delivers typed payloads and isolates failing handlers', () => {
		const bus = new EventBus<Events>();
		const received: number[] = [];
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		bus.on('ping', () => {
			throw new Error('boom');
		});
		const sub = bus.on('ping', (p) => received.push(p.n));
		bus.emit('ping', { n: 1 });
		sub.dispose();
		bus.emit('ping', { n: 2 });
		expect(received).toEqual([1]);
		expect(errorSpy).toHaveBeenCalledTimes(2);
		errorSpy.mockRestore();
	});

	it('once() fires a single time', () => {
		const bus = new EventBus<Events>();
		const fn = vi.fn();
		bus.once('ping', fn);
		bus.emit('ping', { n: 1 });
		bus.emit('ping', { n: 2 });
		expect(fn).toHaveBeenCalledTimes(1);
		expect(bus.listenerCount('ping')).toBe(0);
	});
});

describe('when-expressions', () => {
	const ctx = (values: Record<string, unknown>) => ({ get: (k: string) => values[k] });

	it('evaluates boolean logic, comparison and precedence', () => {
		const c = ctx({ a: true, b: false, type: 'scratch.text', n: 3 });
		expect(evaluateWhen('a && !b', c)).toBe(true);
		expect(evaluateWhen('b || a && b', c)).toBe(false);
		expect(evaluateWhen('(b || a) && !b', c)).toBe(true);
		expect(evaluateWhen("type == 'scratch.text'", c)).toBe(true);
		expect(evaluateWhen('type != scratch.text', c)).toBe(false);
		expect(evaluateWhen('n == 3', c)).toBe(true);
		expect(evaluateWhen('missing', c)).toBe(false);
		expect(evaluateWhen(undefined, c)).toBe(true);
	});

	it('understands the conditions of VS Code extensions', () => {
		const c = ctx({ lang: 'python', files: ['Cargo.toml', 'go.mod'], map: { a: true }, name: 'Cargo.toml', ext: '.py', n: 3, item: 'env-outdated', not: true, in: true });
		expect(evaluateWhen('name in files', c)).toBe(true);
		expect(evaluateWhen('name not in files', c)).toBe(false);
		expect(evaluateWhen("lang not in map && name in files", c)).toBe(true);
		expect(evaluateWhen('item =~ /^env-(out|in)dated$/', c)).toBe(true);
		expect(evaluateWhen('item =~ /ENV/i && lang == python', c)).toBe(true);
		expect(evaluateWhen('item =~ /[/]x/', c)).toBe(false);
		expect(evaluateWhen('ext == .py', c)).toBe(true);
		expect(evaluateWhen('ext === .py || n > 5', c)).toBe(true);
		expect(evaluateWhen('n >= 3 && n < 4 && !(n > 3)', c)).toBe(true);
		expect(evaluateWhen('missing < 4', c)).toBe(false);
		expect(evaluateWhen('not && in', c)).toBe(true);
		expect(() => compileWhen('a =~ /(/')).toThrow(WhenSyntaxError);
		expect(() => compileWhen('a in')).toThrow(WhenSyntaxError);
	});

	it('reports syntax errors', () => {
		expect(() => compileWhen('a &&')).toThrow(WhenSyntaxError);
		expect(() => compileWhen('(a')).toThrow(WhenSyntaxError);
		expect(() => compileWhen("a == 'x")).toThrow(WhenSyntaxError);
		expect(() => compileWhen('a b')).toThrow(WhenSyntaxError);
	});
});

describe('keybinding parsing', () => {
	it('normalises definitions with platform-aware Mod', () => {
		expect(normalizeKeybinding('Mod+Shift+P', false)).toBe('ctrl+shift+p');
		expect(normalizeKeybinding('Mod+Shift+P', true)).toBe('shift+meta+p');
		expect(normalizeKeybinding('shift+ctrl+P', false)).toBe('ctrl+shift+p');
		expect(normalizeKeybinding('Esc', false)).toBe('escape');
		expect(normalizeKeybinding('Ctrl++', false)).toBe('ctrl+=');
		expect(normalizeKeybinding('Mod+K Mod + T', false)).toBe('ctrl+k ctrl+t');
		expect(formatKeybinding('ctrl+k ctrl+t', false)).toBe('Ctrl+K Ctrl+T');
		expect(() => normalizeKeybinding('Ctrl+K Ctrl+T A', false)).toThrow();
		expect(() => normalizeKeybinding('Ctrl+', false)).toThrow();
		expect(() => normalizeKeybinding('Hyper+X', false)).toThrow();
		expect(() => normalizeKeybinding('Ctrl+Shift', false)).toThrow();
	});

	it('converts keyboard events by physical key', () => {
		expect(keybindingFromEvent(key('KeyP', 'P', { ctrlKey: true, shiftKey: true }))).toBe('ctrl+shift+p');
		expect(keybindingFromEvent(key('Digit1', '!', { shiftKey: true }))).toBe('shift+1');
		expect(keybindingFromEvent(key('F1', 'F1'))).toBe('f1');
		expect(keybindingFromEvent(key('ShiftLeft', 'Shift', { shiftKey: true }))).toBeNull();
	});

	it('formats for display', () => {
		expect(formatKeybinding('ctrl+shift+p', false)).toBe('Ctrl+Shift+P');
		expect(formatKeybinding('shift+meta+p', true)).toBe('⇧⌘P');
		expect(formatKeybinding('escape', false)).toBe('Esc');
	});
});

describe('CommandRegistry', () => {
	it('executes handlers with arguments and honours when/enablement', async () => {
		const context = new ContextKeyService();
		const commands = new CommandRegistry(context);
		const handler = vi.fn((x: unknown) => `got ${String(x)}`);
		commands.register({ id: 'a.run', title: 'Run', handler: handler as never, enablement: 'ready' });
		await expect(commands.execute('a.run', 1)).rejects.toBeInstanceOf(CommandUnavailableError);
		context.set('ready', true);
		await expect(commands.execute('a.run', 1)).resolves.toBe('got 1');
		expect(() => commands.register({ id: 'a.run', title: 'Dup' })).toThrow();
	});

	it('activates the owner of a declared command lazily', async () => {
		const commands = new CommandRegistry(new ContextKeyService());
		commands.register({ id: 'lazy.cmd', title: 'Lazy', owner: 'lazy' });
		const activator = vi.fn(async () => {
			commands.setHandler('lazy.cmd', () => 42);
		});
		commands.setActivator(activator);
		await expect(commands.execute('lazy.cmd')).resolves.toBe(42);
		await commands.execute('lazy.cmd');
		expect(activator).toHaveBeenCalledTimes(1);
	});
});

describe('KeybindingService', () => {
	function setup() {
		const context = new ContextKeyService();
		const commands = new CommandRegistry(context);
		const ran: string[] = [];
		commands.register({ id: 'palette', title: 'Palette', keybinding: 'Mod+Shift+P', handler: () => ran.push('palette') });
		commands.register({ id: 'delete', title: 'Delete', keybinding: 'Delete', handler: () => ran.push('delete') });
		commands.register({ id: 'editorOnly', title: 'Ed', keybinding: 'Ctrl+E', when: 'editorFocus', handler: () => ran.push('ed') });
		const service = new KeybindingService(commands, context, false);
		return { context, commands, service, ran };
	}

	it('dispatches default bindings and respects when-clauses', async () => {
		const { context, service, ran } = setup();
		expect(service.handleKeyEvent(key('KeyP', 'P', { ctrlKey: true, shiftKey: true }))).toBe(true);
		expect(service.handleKeyEvent(key('KeyE', 'e', { ctrlKey: true }))).toBe(false);
		context.set('editorFocus', true);
		expect(service.handleKeyEvent(key('KeyE', 'e', { ctrlKey: true }))).toBe(true);
		await Promise.resolve();
		expect(ran).toEqual(['palette', 'ed']);
		expect(service.labelFor('palette')).toBe('Ctrl+Shift+P');
	});

	it('suppresses typing keys while an input has focus', () => {
		const { context, service } = setup();
		context.set('inputFocus', true);
		expect(service.handleKeyEvent(key('Delete', 'Delete'))).toBe(false);
		expect(service.handleKeyEvent(key('KeyP', 'P', { ctrlKey: true, shiftKey: true }))).toBe(true);
	});

	it('waits for the second key of two', async () => {
		const { commands, service, ran } = setup();
		commands.register({ id: 'pair', title: 'Pair', keybinding: 'Mod+K Mod+T', handler: () => ran.push('pair') });
		expect(service.handleKeyEvent(key('KeyT', 't', { ctrlKey: true }))).toBe(false);
		expect(service.handleKeyEvent(key('KeyK', 'k', { ctrlKey: true }))).toBe(true);
		expect(service.handleKeyEvent(key('ControlLeft', 'Control', { ctrlKey: true }))).toBe(false);
		expect(service.handleKeyEvent(key('KeyT', 't', { ctrlKey: true }))).toBe(true);
		// Another key after the first runs its own shortcut.
		service.handleKeyEvent(key('KeyK', 'k', { ctrlKey: true }));
		expect(service.handleKeyEvent(key('KeyP', 'P', { ctrlKey: true, shiftKey: true }))).toBe(true);
		expect(service.handleKeyEvent(key('KeyT', 't', { ctrlKey: true }))).toBe(false);
		await Promise.resolve();
		expect(ran).toEqual(['pair', 'palette']);
		service.dispose();
	});

	it('applies user overrides, removals and reports problems', () => {
		const { service } = setup();
		service.setUserKeybindings([
			{ key: 'F1', command: 'palette' },
			{ key: 'Mod+Shift+P', command: '-palette' },
			{ key: 'Ctrl+Q', command: 'does.not.exist' },
			{ key: 'Bogus+Q', command: 'palette' }
		]);
		expect(service.forCommand('palette').map((b) => b.key)).toEqual(['f1']);
		expect(service.resolve('ctrl+shift+p')).toBeUndefined();
		expect(service.problems().map((p) => p.binding.key)).toEqual(['Ctrl+Q', 'Bogus+Q']);
	});
});

describe('SettingsService', () => {
	async function setup(storage = new MemoryStateStorage()) {
		const settings = new SettingsService(storage);
		settings.register([
			{ key: 'test.flag', title: 'Flag', category: 'Test', type: 'boolean', default: false },
			{ key: 'test.size', title: 'Size', category: 'Test', type: 'number', default: 10, min: 1, max: 100, scope: 'workspace' },
			{ key: 'test.mode', title: 'Mode', category: 'Test', type: 'enum', default: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }
		]);
		await settings.load();
		return { settings, storage };
	}

	it('layers defaults, user and workspace values', async () => {
		const { settings } = await setup();
		expect(settings.get('test.size')).toBe(10);
		settings.set('test.size', 20);
		settings.setActiveWorkspace('graphics');
		settings.set('test.size', 30, 'workspace');
		expect(settings.inspect('test.size')).toEqual({ default: 10, user: 20, workspace: 30, value: 30 });
		settings.setActiveWorkspace('general');
		expect(settings.get('test.size')).toBe(20);
		expect(() => settings.set('test.flag', true, 'workspace')).toThrow();
	});

	it('validates values and fires change events', async () => {
		const { settings } = await setup();
		const changes: string[][] = [];
		settings.onDidChange((e) => changes.push([...e.keys]));
		expect(() => settings.set('test.size', 1000)).toThrow();
		expect(() => settings.set('test.mode', 'zzz')).toThrow();
		settings.set('test.mode', 'b');
		settings.reset('test.mode');
		expect(settings.get('test.mode')).toBe('a');
		expect(changes).toEqual([['test.mode'], ['test.mode']]);
	});

	it('persists, ignores invalid stored values and keeps unknown keys', async () => {
		const storage = new MemoryStateStorage();
		storage.data.set(
			'settings',
			JSON.stringify({ version: 1, data: { user: { 'test.flag': 'yes', 'test.mode': 'b', 'other.module': 5 }, workspaces: {} } })
		);
		const { settings } = await setup(storage);
		expect(settings.get('test.flag')).toBe(false);
		expect(settings.get('test.mode')).toBe('b');
		settings.set('test.flag', true);
		await settings.flush();
		const saved = JSON.parse(storage.data.get('settings')!);
		expect(saved.data.user).toEqual({ 'test.flag': true, 'test.mode': 'b', 'other.module': 5 });
	});
});

describe('PersistedDocument', () => {
	it('backs up corrupt documents and refuses to overwrite newer versions', async () => {
		const storage = new MemoryStateStorage();
		storage.data.set('doc', '{not json');
		const doc = new PersistedDocument(storage, { key: 'doc', version: 2, defaults: () => ({ n: 0 }) });
		expect(await doc.load()).toBe('corrupt');
		expect(storage.data.get('doc.corrupt')).toBe('{not json');
		expect(doc.value).toEqual({ n: 0 });

		storage.data.set('newer', JSON.stringify({ version: 9, data: { n: 5 } }));
		const newer = new PersistedDocument(storage, { key: 'newer', version: 2, defaults: () => ({ n: 0 }) });
		expect(await newer.load()).toBe('newer');
		newer.set({ n: 1 });
		await newer.flush();
		expect(JSON.parse(storage.data.get('newer')!).version).toBe(9);
	});

	it('does not write defaults over a document that could not be read', async () => {
		const storage = new MemoryStateStorage();
		storage.data.set('doc', JSON.stringify({ version: 1, data: { n: 5 } }));
		const read = vi.spyOn(storage, 'read').mockRejectedValue(new Error('locked'));
		const doc = new PersistedDocument(storage, { key: 'doc', version: 1, defaults: () => ({ n: 0 }) });
		await doc.load();
		expect(read).toHaveBeenCalledTimes(3);
		doc.set({ n: 1 });
		await doc.flush();
		expect(JSON.parse(storage.data.get('doc')!).data).toEqual({ n: 5 });
	});

	it('only writes what it changed itself', async () => {
		const storage = new MemoryStateStorage();
		const make = () => new PersistedDocument(storage, { key: 'doc', version: 1, defaults: () => ({ n: 0 }) });
		const [one, two] = [make(), make()];
		await Promise.all([one.load(), two.load()]);
		two.set({ n: 2 });
		await two.flush();
		await one.flush();
		expect(JSON.parse(storage.data.get('doc')!).data).toEqual({ n: 2 });
	});

	it('migrates older versions', async () => {
		const storage = new MemoryStateStorage();
		storage.data.set('doc', JSON.stringify({ version: 1, data: { count: 3 } }));
		const doc = new PersistedDocument<{ n: number }>(storage, {
			key: 'doc',
			version: 2,
			defaults: () => ({ n: 0 }),
			migrate: (data, from) => (from === 1 ? { n: (data as { count: number }).count } : undefined)
		});
		expect(await doc.load()).toBe('migrated');
		expect(doc.value).toEqual({ n: 3 });
		await doc.flush();
		expect(JSON.parse(storage.data.get('doc')!)).toEqual({ version: 2, data: { n: 3 } });
	});
});

describe('NotificationService', () => {
	it('reports progress and supports cancellation', async () => {
		const notifications = new NotificationService();
		const fractions: (number | undefined)[] = [];
		const result = notifications.withProgress({ title: 'Work', cancellable: true }, async (progress, signal) => {
			progress.report({ fraction: 0.5 });
			fractions.push(notifications.all()[0]?.progress?.fraction);
			await new Promise((resolve) => signal.addEventListener('abort', resolve));
			return 'done';
		});
		const id = notifications.all()[0]!.id;
		notifications.cancel(id);
		await expect(result).rejects.toBeInstanceOf(OperationCancelledError);
		expect(fractions).toEqual([0.5]);
		expect(notifications.all()).toHaveLength(0);
	});

	it('keeps history after a toast is hidden', () => {
		const notifications = new NotificationService();
		const handle = notifications.error('Failed', 'details');
		expect(notifications.toasts()).toHaveLength(1);
		notifications.hideToast(handle.id);
		expect(notifications.toasts()).toHaveLength(0);
		expect(notifications.all()).toHaveLength(1);
		expect(notifications.unreadCount()).toBe(1);
		notifications.markAllRead();
		expect(notifications.unreadCount()).toBe(0);
	});
});

describe('ServiceRegistry', () => {
	it('creates lazy services once and detects cycles', () => {
		const registry = new ServiceRegistry();
		const A = createServiceId<{ name: string }>('a');
		const B = createServiceId<{ a: { name: string } }>('b');
		const factory = vi.fn(() => ({ name: 'a' }));
		registry.registerFactory(A, factory);
		registry.registerFactory(B, (r) => ({ a: r.get(A) }));
		expect(registry.get(B).a.name).toBe('a');
		expect(registry.get(A)).toBe(registry.get(B).a);
		expect(factory).toHaveBeenCalledTimes(1);

		const C = createServiceId<unknown>('c');
		registry.registerFactory(C, (r) => r.get(C));
		expect(() => registry.get(C)).toThrow(/Cyclic/);
		expect(() => registry.registerInstance(A, { name: 'x' })).toThrow();
	});
});

describe('fuzzyMatch', () => {
	it('prefers contiguous and word-start matches', () => {
		const a = fuzzyMatch('tog pan', 'View: Toggle Panel')!;
		expect(a).not.toBeNull();
		expect(fuzzyMatch('xyz', 'View: Toggle Panel')).toBeNull();
		const direct = fuzzyMatch('theme', 'Preferences: Color Theme')!;
		const scattered = fuzzyMatch('theme', 'The Help Menu Entry')!;
		expect(direct.score).toBeGreaterThan(scattered.score);
	});
});

it('reads or refuses XML quickly', () => {
	expect(parseXml('<!DOCTYPE a [ <!ENTITY b "c"> ]><a>x</a>').text).toBe('x');
	expect(() => parseXml('<a>x</a><b')).toThrow('not valid near "<b"');
	const start = performance.now();
	for (const bad of [`<!DOCTYPE${'[]]'.repeat(5000)}`, '<!DOCTYPE'.repeat(5000), '<!--'.repeat(5000), '<a b="c"'.repeat(5000)]) expect(() => parseXml(bad)).toThrow();
	expect(performance.now() - start).toBeLessThan(1000);
});
