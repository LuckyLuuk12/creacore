import { t } from '#lib/i18n/index.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

/**
 * Tools of p2r3/convert that are not in the installer (docs/decisions/0069):
 * what they are, which are here, and downloading and removing them.
 */
export interface WebTool {
	id: string;
	label: string;
	description: string;
	/** Something to know before downloading it. */
	caution?: string;
	/** Bytes to download. */
	download: number;
	/** Bytes on disk. */
	size: number;
	installed: boolean;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const backend = await import('#lib/core/platform/backend.ts');
	return backend.invoke<T>(command, args);
}

/** "Downloaded" tools in the browser preview, where the dev server has them all. */
const pretend = new Set<string>();

/** Every tool that is not in the installer. Looks at the disk each time: antivirus programs take files away. */
export async function webTools(): Promise<WebTool[]> {
	if (isTauri()) return invoke<WebTool[]>('convert_tools');
	if (!import.meta.env.DEV) return [];
	const answer = await fetch('/__p2r3/creacore-tools.json');
	if (!answer.ok) return [];
	return ((await answer.json()) as { tools: Omit<WebTool, 'installed'>[] }).tools.map((tool) => ({ ...tool, installed: pretend.has(tool.id) }));
}

export const installedIds = async () => (await webTools()).filter((tool) => tool.installed).map((tool) => tool.id);

export async function downloadTool(id: string, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
	if (!isTauri()) return void pretend.add(id);
	const { Channel } = await import('#lib/core/platform/backend.ts');
	const channel = new Channel<{ received: number; total: number }>();
	channel.onmessage = ({ received, total }) => onProgress(total ? Math.min(1, received / total) : 0);
	const stop = () => void invoke('convert_tool_stop', { id });
	signal?.addEventListener('abort', stop, { once: true });
	try {
		await invoke('convert_tool_download', { id, onProgress: channel });
	} finally {
		signal?.removeEventListener('abort', stop);
	}
}

export async function removeTool(id: string): Promise<void> {
	if (!isTauri()) return void pretend.delete(id);
	await invoke('convert_tool_remove', { id });
}

/** `17 MB`, or `0.2 MB` for small ones. */
export function megabytes(bytes: number): string {
	const mb = bytes / 1e6;
	return `${mb < 1 ? Math.max(0.1, mb).toFixed(1) : Math.round(mb)} MB`;
}

const list = (names: string[]) => (names.length > 1 ? t(`${names.slice(0, -1).join(', ')} and ${names.at(-1)}`) : (names[0] ?? ''));

/** Short text for a format that needs `tools`. */
export const needsText = (tools: WebTool[]) => `needs ${list(tools.map((t) => t.label))}, ${megabytes(tools.reduce((sum, t) => sum + t.download, 0))}`;

/** The question before downloading `tools` to convert to `target`. */
export function downloadQuestion(tools: WebTool[], target: string, without: boolean): { title: string; message: string } {
	const several = tools.length > 1;
	const about = tools.map((tool) => t(`${tool.label} (${megabytes(tool.download)} to download, ${megabytes(tool.size)} on disk): ${tool.description}`) + (tool.caution ? `\n${tool.caution}` : ''));
	return {
		title: `Download ${list(tools.map((t) => t.label))} to convert to ${target}?`,
		message: [
			...about,
			several
				? 'They come from CreaCore\'s releases on GitHub, and CreaCore checks every file before using it. You can remove them again under "Show Conversion Tools".'
				: 'It comes from CreaCore\'s releases on GitHub, and CreaCore checks every file before using it. You can remove it again under "Show Conversion Tools".',
			...(without ? [`The conversion is also possible without ${several ? 'them' : 'it'}, but the result may be worse.`] : [])
		].join('\n\n')
	};
}
