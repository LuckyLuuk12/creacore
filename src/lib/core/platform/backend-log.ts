import type { Logger } from '../logging/log-service';

/**
 * Tells the Output panel about calls to the native side that fail or take
 * long. Many callers go on without the answer (a missing preview, a folder
 * that cannot be read), so without this nobody would know.
 */
export const backendLog: { logger?: Logger; /** Seconds until a call counts as slow; 0 for never. */ slowAfter: number } = { slowAfter: 10 };

/** The same failure is told once a minute. */
const AGAIN = 60_000;
const told = new Map<string, number>();

/** Wait for a person, or go on for as long as something is used. */
const LONG = /^(pick_|plugin:|kernel_|node_|terminal_|video_|convert_|net_|git_(clone|push|pull|fetch|sync)|spotify_sign|ai_|fs_(find|duplicates|usage))/;

/** Names the file or folder; other arguments can be private (tokens, texts). */
function about(command: string, args: unknown): string {
	if (typeof args !== 'object' || args === null) return command;
	const { path, root, from } = args as Record<string, unknown>;
	const place = [path, root, from].find((p) => typeof p === 'string');
	return place ? `${command} ${String(place)}` : command;
}

function describe(error: unknown): string {
	return typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error);
}

export async function logged<T>(command: string, args: unknown, call: () => Promise<T>): Promise<T> {
	const { logger, slowAfter } = backendLog;
	// The log's own calls would log themselves.
	if (!logger || command.startsWith('plugin:log|')) return call();
	const began = performance.now();
	let slow = false;
	const timer =
		slowAfter > 0 && !LONG.test(command)
			? setTimeout(() => {
					slow = true;
					logger.warn(`${about(command, args)} has not finished after ${slowAfter} s`);
				}, slowAfter * 1000)
			: undefined;
	try {
		const result = await call();
		if (slow) logger.info(`${about(command, args)} finished after ${Math.round((performance.now() - began) / 1000)} s`);
		return result;
	} catch (error) {
		const text = `${about(command, args)}: ${describe(error)}`;
		if (performance.now() - (told.get(text) ?? -AGAIN) >= AGAIN) {
			if (told.size > 500) told.clear();
			told.set(text, performance.now());
			// Looking for a file that is not there is how many things find out.
			logger[/os error [23]\)/.test(text) ? 'debug' : 'warn'](text);
		}
		throw error;
	} finally {
		clearTimeout(timer);
	}
}
