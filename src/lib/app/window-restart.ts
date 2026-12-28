import { t } from '#lib/i18n/index.ts';
import { hasWindows } from './native';

/**
 * Installing an update ends every window at once, so the window that installs
 * first asks the others to save their state and to say what would be lost
 * (ADR 0008).
 */
const ASK = 'creacore:restart-ask';
const ANSWER = 'creacore:restart-answer';

interface Question {
	id: string;
	from: string;
}

interface Answer {
	id: string;
	from: string;
	losses: string[];
}

/** Answers other windows: `prepare` saves this window's state and names what a restart would lose. */
export async function answerRestartQuestions(prepare: () => Promise<string[]>): Promise<() => void> {
	if (!hasWindows()) return () => {};
	const [{ emit, listen }, { getCurrentWindow }] = await Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/window')]);
	const own = getCurrentWindow().label;
	return listen<Question>(ASK, async ({ payload }) => {
		if (payload.from === own) return;
		const losses = await prepare().catch(() => ['A window could not save its state.']);
		await emit(ANSWER, { id: payload.id, from: own, losses } satisfies Answer);
	});
}

/** What a restart would lose in the other windows. A window that stays silent counts as a loss. */
export async function lossesInOtherWindows(timeout = 5000): Promise<string[]> {
	if (!hasWindows()) return [];
	const [{ emit, listen }, { getAllWindows, getCurrentWindow }] = await Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/window')]);
	const own = getCurrentWindow().label;
	const waiting = new Set((await getAllWindows()).map((w) => w.label).filter((label) => label !== own));
	if (!waiting.size) return [];
	const id = crypto.randomUUID();
	const losses: string[] = [];
	let done = () => {};
	const finished = new Promise<void>((resolve) => (done = resolve));
	const stop = await listen<Answer>(ANSWER, ({ payload }) => {
		if (payload.id !== id || !waiting.delete(payload.from)) return;
		losses.push(...payload.losses);
		if (!waiting.size) done();
	});
	const timer = setTimeout(done, timeout);
	try {
		await emit(ASK, { id, from: own } satisfies Question);
		await finished;
	} finally {
		clearTimeout(timer);
		stop();
	}
	if (waiting.size) losses.push(waiting.size === 1 ? 'Another window did not answer.' : t(`${waiting.size} other windows did not answer.`));
	return losses;
}
