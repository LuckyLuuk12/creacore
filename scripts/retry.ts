/** Seconds to wait before each new try: about four minutes in all, enough for a short outage. */
export const WAITS = [10, 30, 60, 120];

/** Waits without giving up the thread: the build scripts run their commands one after the other. */
function sleep(seconds: number) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

/**
 * Runs `step` again when it fails, for steps that download: servers such as
 * GitHub's now and then answer 503 for a moment. The last failure is thrown.
 */
export function retry<T>(name: string, step: () => T, waits: readonly number[] = WAITS, wait: (seconds: number) => void = sleep): T {
	for (const seconds of waits) {
		try {
			return step();
		} catch (error) {
			console.warn(`${name} failed (${error instanceof Error ? error.message : error}). Trying again in ${seconds} s.`);
			wait(seconds);
		}
	}
	return step();
}
