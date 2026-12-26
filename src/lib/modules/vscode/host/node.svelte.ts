/**
 * Node.js for extensions that need it (their `main` entry): the
 * installations on this computer, the current LTS release from nodejs.org,
 * and the user's choice between them (setting `vscode.nodePath`).
 */
import Download from '@lucide/svelte/icons/download';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import Hexagon from '@lucide/svelte/icons/hexagon';
import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

export interface NodeRuntime {
	path: string;
	version: string;
	source: string;
	managed: boolean;
}

/** Extensions need a Node.js that is not too old for today's language servers. */
export const MIN_NODE_MAJOR = 18;

export const majorOf = (version: string) => Number(/^v?(\d+)/.exec(version)?.[1] ?? 0);

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

export const nodeAvailable = () => isTauri();

export function findNode(): Promise<NodeRuntime[]> {
	return nodeAvailable() ? invoke<NodeRuntime[]>('node_find') : Promise.resolve([]);
}

export function checkNode(path: string): Promise<string | null> {
	return invoke<string | null>('node_check', { path });
}

export async function installNodeLts(onProgress: (received: number, total?: number) => void): Promise<NodeRuntime> {
	const { Channel } = await import('#lib/core/platform/backend.ts');
	const channel = new Channel<{ received: number; total: number | null }>();
	channel.onmessage = (p) => onProgress(p.received, p.total ?? undefined);
	return invoke<NodeRuntime>('node_install_lts', { onProgress: channel });
}

/**
 * The Node.js to run extensions with: the chosen one if it still runs,
 * otherwise the newest suitable one found. Undefined when there is none.
 */
export async function resolveNode(app: Application): Promise<{ path: string; version: string } | undefined> {
	if (!nodeAvailable()) return undefined;
	const chosen = app.settings.get('vscode.nodePath');
	if (typeof chosen === 'string' && chosen.trim()) {
		const version = await checkNode(chosen.trim()).catch(() => null);
		if (version) return { path: chosen.trim(), version };
		app.log.warn(`The chosen Node.js (${chosen}) does not start; looking for another.`);
	}
	const found = await findNode().catch(() => []);
	const usable = found.find((n) => majorOf(n.version) >= MIN_NODE_MAJOR);
	return usable ? { path: usable.path, version: usable.version } : undefined;
}

const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * Lets the user pick a Node.js for extensions: one found on this computer,
 * a download of the current LTS release, or a node executable elsewhere.
 * Returns the chosen path, or undefined when cancelled.
 */
export async function pickNode(app: Application, reason?: string): Promise<string | undefined> {
	if (!nodeAvailable()) {
		app.notifications.info('Node.js extensions run in the desktop app only');
		return undefined;
	}
	const found = await findNode().catch((error) => {
		app.log.warn(`Looking for Node.js failed: ${nativeErrorMessage(error)}`);
		return [] as NodeRuntime[];
	});
	const current = app.settings.get('vscode.nodePath');
	const items = [
		{ id: 'auto', label: 'Automatic', description: found.length ? `Newest found (now ${found.find((n) => majorOf(n.version) >= MIN_NODE_MAJOR)?.version ?? 'none suitable'})` : 'None found yet', icon: Hexagon, group: 'Use' },
		...found.map((n, i) => ({
			id: `found:${i}`,
			label: `Node.js ${n.version}${n.path === current ? '  (chosen)' : ''}`,
			description: `${n.source}  ${n.path}${majorOf(n.version) < MIN_NODE_MAJOR ? `  (too old: ${MIN_NODE_MAJOR} or newer needed)` : ''}`,
			icon: Hexagon,
			disabled: majorOf(n.version) < MIN_NODE_MAJOR,
			group: 'Found on this computer'
		})),
		{ id: 'download', label: 'Download Node.js LTS', description: 'From nodejs.org, into CreaCore\'s data folder (about 30 MB)', icon: Download, group: 'Get Node.js' },
		{ id: 'browse', label: 'Choose a node executable…', icon: FolderOpen, group: 'Get Node.js' }
	];
	const picked = await app.quickInput.show({
		placeholder: `${reason ? `${reason} ` : ''}Choose the Node.js that runs extensions. They get full access to your files and computer.`,
		keepOrder: true,
		matchOnDescription: true,
		items: items.map((item, i) => (i > 0 && items[i - 1]!.group === item.group ? { ...item, group: undefined } : item))
	});
	if (!picked) return undefined;
	let path: string | undefined;
	if (picked.id === 'auto') {
		app.settings.set('vscode.nodePath', '');
		return (await resolveNode(app))?.path;
	}
	if (picked.id.startsWith('found:')) path = found[Number(picked.id.slice(6))]!.path;
	if (picked.id === 'browse') {
		const { pickOpenPath } = await import('#lib/app/native.ts');
		path = await pickOpenPath({ title: 'Choose node executable', filters: navigator.userAgent.includes('Windows') ? [{ name: 'Node.js', extensions: ['exe'] }] : undefined });
		if (!path) return undefined;
		const version = await checkNode(path).catch(() => null);
		if (!version) {
			app.notifications.error('This is not a Node.js that runs', path);
			return undefined;
		}
		if (majorOf(version) < MIN_NODE_MAJOR) app.notifications.warn(`Node.js ${version} is old`, `Extensions may need Node.js ${MIN_NODE_MAJOR} or newer.`);
	}
	if (picked.id === 'download') {
		let text = $state('Starting the download…');
		const item = app.statusBar.register({ id: 'vscode.node.download', alignment: 'left', priority: 1000, text: () => text });
		try {
			const runtime = await installNodeLts((received, total) => {
				text = `Downloading Node.js ${total ? `${Math.round((received / total) * 100)}%` : megabytes(received)}`;
			});
			path = runtime.path;
			app.notifications.success(`Installed Node.js ${runtime.version}`, 'Extensions that need Node.js run with it.');
		} catch (error) {
			app.notifications.error('Installing Node.js failed', nativeErrorMessage(error));
			return undefined;
		} finally {
			item.dispose();
		}
	}
	if (path) app.settings.set('vscode.nodePath', path);
	return path;
}
