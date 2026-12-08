import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
	id: number;
	time: number;
	level: LogLevel;
	source: string;
	message: string;
}

/** Forwards entries to a persistent sink (the Tauri log file in the desktop app). */
export type LogSink = (entry: LogEntry) => void;

const MAX_ENTRIES = 1000;

/**
 * In-memory application log (shown in the Output panel) that also forwards
 * to a persistent sink. Used for error reporting and diagnostics.
 */
export class LogService {
	#entries: LogEntry[] = [];
	#nextId = 1;
	#sinks: LogSink[] = [];
	#tracker = new ChangeTracker();
	#onDidLog = new Emitter<LogEntry>();

	readonly onDidLog = this.#onDidLog.event;

	addSink(sink: LogSink): void {
		this.#sinks.push(sink);
	}

	entries(): readonly LogEntry[] {
		this.#tracker.track();
		return this.#entries;
	}

	log(level: LogLevel, source: string, message: string): void {
		const entry: LogEntry = { id: this.#nextId++, time: Date.now(), level, source, message };
		this.#entries = this.#entries.length >= MAX_ENTRIES ? [...this.#entries.slice(1), entry] : [...this.#entries, entry];
		for (const sink of this.#sinks) {
			try {
				sink(entry);
			} catch {
				// A failing sink must not break logging.
			}
		}
		this.#tracker.notify();
		this.#onDidLog.fire(entry);
	}

	clear(): void {
		this.#entries = [];
		this.#tracker.notify();
	}

	/** A logger bound to a source name, for use by a subsystem or module. */
	scoped(source: string): Logger {
		return {
			debug: (m) => this.log('debug', source, m),
			info: (m) => this.log('info', source, m),
			warn: (m) => this.log('warn', source, m),
			error: (m, error) => this.log('error', source, error === undefined ? m : `${m}: ${describeError(error)}`)
		};
	}
}

export interface Logger {
	debug(message: string): void;
	info(message: string): void;
	warn(message: string): void;
	error(message: string, error?: unknown): void;
}

export function describeError(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === 'object' && error !== null && 'message' in error) {
		return String((error as { message: unknown }).message);
	}
	return String(error);
}
