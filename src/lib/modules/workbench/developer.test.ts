import { beforeEach, expect, it, vi } from 'vitest';
import type { Application } from '#lib/app/application.svelte.ts';
import { CommandRegistry } from '#lib/core/commands/command-registry.ts';
import { ContextKeyService, ContextKeys } from '#lib/core/context/context-key-service.ts';
import { KeybindingService } from '#lib/core/keybindings/keybinding-service.ts';

const asked = vi.hoisted(() => vi.fn());
vi.mock('./language', () => ({ offerRestart: asked }));
vi.mock('#lib/app/native.ts', async (original) => ({ ...(await original<object>()), hasWindows: () => true }));

import { followDeveloperMode } from './developer';

function start(platform: string, on = false, debug = false) {
	const context = new ContextKeyService();
	let listener = (_: boolean) => {};
	const settings = { get: () => on, watch: (_: string, l: typeof listener) => ((listener = l), { dispose() {} }) };
	followDeveloperMode({ info: { platform, debug }, context, settings } as unknown as Application);
	return { context, set: (value: boolean) => listener(value), get on() { return !!context.get(ContextKeys.developerMode); } };
}

beforeEach(() => {
	asked.mockClear();
	vi.stubGlobal('document', { hasFocus: () => true });
});

it('is off until turned on, and works at once on Windows', () => {
	const app = start('windows');
	expect(app.on).toBe(false);
	app.set(true);
	expect(app.on).toBe(true);
	app.set(false);
	expect(app.on).toBe(false);
	expect(asked).not.toHaveBeenCalled();
});

it('needs a restart elsewhere, as the window was made without the tools', () => {
	const app = start('linux');
	app.set(true);
	expect(app.on).toBe(false);
	expect(asked).toHaveBeenCalledOnce();
	expect(start('linux', true).on).toBe(true);
	expect(start('macos', false, true).on).toBe(true);
});

it('leaves F12 to a text editor', () => {
	const { context, set } = start('windows');
	const commands = new CommandRegistry(context);
	const keys = new KeybindingService(commands, context, false);
	commands.register({ id: 'developer.toggleDevtools', title: 'Tools', keybinding: ['F12', 'Mod+Shift+I'], when: ContextKeys.developerMode, handler: () => {} });
	commands.register({ id: 'editor.goToDefinition', title: 'Definition', keybinding: 'F12', when: "activeEditorType == 'text'", handler: () => {} });
	expect(keys.resolve('f12')).toBeUndefined();
	set(true);
	expect(keys.resolve('f12')?.command).toBe('developer.toggleDevtools');
	context.set(ContextKeys.activeEditorType, 'text');
	expect(keys.resolve('f12')?.command).toBe('editor.goToDefinition');
	expect(keys.resolve('ctrl+shift+i')?.command).toBe('developer.toggleDevtools');
});
