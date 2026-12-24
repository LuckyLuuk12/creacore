import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: { payload: unknown }) => void;
const bus = vi.hoisted(() => ({ listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(), windows: ['main'], current: 'main' }));

vi.mock('./native', () => ({ hasWindows: () => true }));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ label: bus.current }),
	getAllWindows: async () => bus.windows.map((label) => ({ label }))
}));
vi.mock('@tauri-apps/api/event', () => ({
	listen: async (name: string, listener: Listener) => {
		const all = bus.listeners.get(name) ?? new Set();
		bus.listeners.set(name, all.add(listener));
		return () => all.delete(listener);
	},
	emit: async (name: string, payload: unknown) => bus.listeners.get(name)?.forEach((l) => l({ payload }))
}));

import { answerRestartQuestions, lossesInOtherWindows } from './window-restart';

async function openWindow(label: string, prepare: () => Promise<string[]>) {
	bus.windows.push(label);
	bus.current = label;
	await answerRestartQuestions(prepare);
	bus.current = 'main';
}

describe('restarting with several windows', () => {
	beforeEach(() => {
		bus.listeners.clear();
		bus.windows = ['main'];
		bus.current = 'main';
	});

	it('asks nobody when there is one window', async () => {
		await answerRestartQuestions(async () => ['own']);
		expect(await lossesInOtherWindows()).toEqual([]);
	});

	it('collects what every other window would lose, not its own', async () => {
		await answerRestartQuestions(async () => ['own']);
		await openWindow('window-1', async () => ['a.txt']);
		await openWindow('window-2', async () => []);
		expect(await lossesInOtherWindows()).toEqual(['a.txt']);
	});

	it('reports windows that fail or stay silent', async () => {
		await openWindow('window-1', async () => Promise.reject(new Error('full')));
		bus.windows.push('window-2');
		expect(await lossesInOtherWindows(20)).toEqual(['A window could not save its state.', 'Another window did not answer.']);
	});
});

it('lets every window that has the workbench check for updates', () => {
	const windows = (name: string) => JSON.parse(readFileSync(`src-tauri/capabilities/${name}.json`, 'utf8')).windows;
	expect(windows('updater')).toEqual(windows('default'));
});
