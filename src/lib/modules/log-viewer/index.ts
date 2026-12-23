import ScrollText from '@lucide/svelte/icons/scroll-text';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { nativeErrorMessage, readBytes, readHead, readPart, statPath } from '#lib/app/native-project.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { memorySource, type Source } from './lines';

export const LOG_VIEWER = 'log.viewer';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'log.openInViewer': boolean;
		'log.follow': boolean;
	}
}

export interface LogModel {
	path: string;
	source: Source;
	/** Unpacked or in another encoding: new lines are not read. */
	fixed: boolean;
}

/** More than this is not unpacked: a small file can hold very much. */
const MOST = 512 * 1024 * 1024;

async function unpack(bytes: ArrayBuffer): Promise<Uint8Array> {
	const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > MOST) {
			void reader.cancel();
			throw new Error('This log is too large to unpack');
		}
		parts.push(value as Uint8Array<ArrayBuffer>);
	}
	return new Uint8Array(await new Blob(parts).arrayBuffer());
}

function source(path: string): LogModel {
	let whole: Promise<Source> | undefined;
	const model: LogModel = { path, fixed: /\.gz$/i.test(path), source: undefined as never };
	const live: Source = {
		size: async () => {
			const entry = await statPath(path);
			if (!entry) throw new Error('The file is not there any more');
			return entry.size;
		},
		read: (at, length) => readPart(path, at, length)
	};
	const open = async (): Promise<Source> => {
		if (/\.gz$/i.test(path)) return memorySource(await unpack(await readBytes(path)));
		const head = await readHead(path, 2);
		const order = head[0] === 0xff && head[1] === 0xfe ? 'utf-16le' : head[0] === 0xfe && head[1] === 0xff ? 'utf-16be' : undefined;
		if (!order) return live;
		model.fixed = true;
		return memorySource(new TextEncoder().encode(new TextDecoder(order).decode(await readBytes(path))));
	};
	const get = () => (whole ??= open().catch((error) => ((whole = undefined), Promise.reject(error))));
	model.source = { size: async () => (await get()).size(), read: async (at, length) => (await get()).read(at, length) };
	return model;
}

const logDocument = (path: string): DocumentInit => ({ typeId: LOG_VIEWER, title: basename(path), resource: path, singletonKey: `${LOG_VIEWER}:${path}`, model: source(path) });

/** Logs of any size, with the new lines as they come. */
export const logViewerModule: ModuleDefinition = {
	id: 'log-viewer',
	name: 'Log Viewer',
	category: 'Editors',
	description: 'Shows log files of any size: colours by level, new lines as they are written, and filters by text, level and time. Reads packed logs (.log.gz) too.',

	register({ app, subscriptions: subs, id }) {
		const category = 'Logs';
		subs.add(
			app.settings.register([
				{ key: 'log.openInViewer', type: 'boolean', default: true, title: 'Open Logs in the Log Viewer', description: 'Files that end in .log. Turned off they open as text, and the viewer is under "Open With…".', category },
				{ key: 'log.follow', type: 'boolean', default: true, title: 'Follow New Lines', description: 'A log opens at its end and stays there when lines come. Scrolling back stops it.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: LOG_VIEWER,
				label: 'Log',
				icon: ScrollText,
				owner: id,
				component: () => import('./LogViewer.svelte'),
				files: {
					extensions: ['log'],
					first: ['log'],
					get priority() {
						return app.settings.get('log.openInViewer') ? ('default' as const) : ('option' as const);
					},
					// Packed logs, as programs keep the old ones.
					shared: { extensions: ['gz', 'txt', 'out', 'jsonl'], matches: async (path) => /\.log(\.\d+)?\.gz$/i.test(path) },
					open: (path) => open(app, path)
				},
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: string } | undefined)?.path;
						return typeof path === 'string' ? logDocument(path) : undefined;
					}
				}
			})
		);
	}
};

async function open(app: Application, path: string): Promise<DocumentInit | undefined> {
	try {
		if (await statPath(path)) return logDocument(path);
		app.notifications.warn(`"${basename(path)}" is not there any more`);
	} catch (error) {
		app.notifications.warn(`Cannot open "${basename(path)}"`, nativeErrorMessage(error));
	}
	return undefined;
}
