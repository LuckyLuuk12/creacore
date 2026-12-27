/**
 * The `vscode.tasks` part of the API. A task runs as a child process of the
 * Node.js host (or as a terminal its extension draws), and its output shows
 * in a terminal of its own.
 */
import { CancellationTokenSource, Disposable, Emitter } from './types';

export interface RunOptions {
	cwd?: string;
	env?: Record<string, string>;
	/** Through the system's shell: `command` is a whole command line. */
	shell: boolean;
}

export interface RunningProcess {
	pid?: number;
	write(data: string): void;
	kill(): void;
}

/** Starts a program; `exit` comes once, also when it could not start. */
export type RunProcess = (command: string, args: string[], options: RunOptions, on: { data(text: string): void; exit(code: number | undefined): void }) => RunningProcess;

type Argument = string | { value: string; quoting?: number };

export class ShellExecution {
	commandLine: string | undefined;
	command: Argument | undefined;
	args: Argument[] = [];
	options: { cwd?: string; env?: Record<string, string> } | undefined;
	constructor(command: Argument, second?: unknown, third?: unknown) {
		if (Array.isArray(second)) {
			this.command = command;
			this.args = second as Argument[];
			this.options = third as ShellExecution['options'];
		} else {
			this.commandLine = String(command);
			this.options = second as ShellExecution['options'];
		}
	}
}

export class ProcessExecution {
	args: string[] = [];
	options: { cwd?: string; env?: Record<string, string> } | undefined;
	constructor(
		readonly process: string,
		second?: unknown,
		third?: unknown
	) {
		if (Array.isArray(second)) this.args = second as string[];
		this.options = (Array.isArray(second) ? third : second) as ProcessExecution['options'];
	}
}

export class CustomExecution {
	constructor(readonly callback: (definition: unknown) => Promise<unknown>) {}
}

export class TaskGroup {
	static Clean = new TaskGroup('clean', 'Clean');
	static Build = new TaskGroup('build', 'Build');
	static Rebuild = new TaskGroup('rebuild', 'Rebuild');
	static Test = new TaskGroup('test', 'Test');
	isDefault: boolean | undefined;
	constructor(
		readonly id: string,
		readonly label: string
	) {}
}

export class Task {
	scope: unknown;
	name: string;
	source: string;
	execution: unknown;
	problemMatchers: string[];
	isBackground = false;
	detail: string | undefined;
	group: TaskGroup | undefined;
	presentationOptions: { reveal?: number } = {};
	runOptions = {};
	constructor(
		public definition: { type?: string },
		...rest: unknown[]
	) {
		// An older form has no scope: (definition, name, source, …).
		const [scope, name, source, execution, matchers] = typeof rest[0] === 'string' ? [undefined, ...rest] : rest;
		this.scope = scope;
		this.name = String(name ?? '');
		this.source = String(source ?? '');
		this.execution = execution;
		this.problemMatchers = typeof matchers === 'string' ? [matchers] : ((matchers as string[] | undefined) ?? []);
	}
}

export const taskClasses = { ShellExecution, ProcessExecution, CustomExecution, TaskGroup, Task };

/** One argument for a command line. */
function quote(argument: Argument, windows: boolean): string {
	const text = typeof argument === 'string' ? argument : argument.value;
	// Written out as it is when it already has quotes, or needs none.
	if (text && (typeof argument === 'string' ? !/\s/.test(text) || /^(["']).*\1$/.test(text) : /^[\w./:=\\-]+$/.test(text))) return text;
	return windows ? `"${text.replace(/"/g, '""')}"` : `'${text.replace(/'/g, `'\\''`)}'`;
}

export const commandLineOf = (e: ShellExecution, windows: boolean): string => e.commandLine ?? [e.command ?? '', ...e.args].map((a) => quote(a, windows)).join(' ');

interface TaskProvider {
	provideTasks(token: unknown): unknown;
	resolveTask?(task: Task, token: unknown): unknown;
}

export interface TaskBridge {
	/** Missing in the sandbox, where nothing can be started. */
	run?: RunProcess;
	windows: boolean;
	folder(): string | undefined;
	pathOf(uri: unknown): string;
	createTerminal(options: { name: string; pty: unknown; keep: boolean }): { show(): void; dispose(): void };
	log(message: string): void;
}

export function createTasks(b: TaskBridge) {
	const providers = new Map<TaskProvider, string>();
	const executions = new Set<{ task: Task; terminate(): void }>();
	const events = { start: new Emitter<unknown>(), end: new Emitter<unknown>(), startProcess: new Emitter<unknown>(), endProcess: new Emitter<unknown>() };
	/** What the user was shown last, by number. */
	let listed: Task[] = [];

	async function fetchTasks(filter?: { type?: string }): Promise<Task[]> {
		const lists = await Promise.all(
			[...providers].map(async ([provider, type]) => {
				if (filter?.type && filter.type !== type) return [];
				try {
					return ((await provider.provideTasks(new CancellationTokenSource().token)) as Task[] | undefined) ?? [];
				} catch (error) {
					b.log(`Tasks of type ${type} could not be read: ${String(error)}`);
					return [];
				}
			})
		);
		return lists.flat().filter(Boolean);
	}

	/** A terminal that shows a program's output and passes on what is typed. */
	function processTerminal(task: Task, ended: (code: number | undefined) => void, started: (pid: number | undefined) => void) {
		const write = new Emitter<string>();
		const close = new Emitter<number | void>();
		let running: RunningProcess | undefined;
		return {
			onDidWrite: write.event,
			onDidClose: close.event,
			open() {
				const e = task.execution as ShellExecution | ProcessExecution;
				const cwd = e.options?.cwd ? b.pathOf(e.options.cwd) : b.folder();
				const options = { cwd, env: e.options?.env };
				const on = {
					data: (text: string) => write.fire(text.replace(/\r?\n/g, '\r\n')),
					exit: (code: number | undefined) => {
						ended(code);
						close.fire(code);
					}
				};
				if (e instanceof ProcessExecution) {
					write.fire(`\x1b[2m> ${[e.process, ...e.args].join(' ')}\x1b[0m\r\n`);
					running = b.run!(e.process, e.args, { ...options, shell: false }, on);
				} else {
					const line = commandLineOf(e, b.windows);
					write.fire(`\x1b[2m> ${line}\x1b[0m\r\n`);
					running = b.run!(line, [], { ...options, shell: true }, on);
				}
				started(running.pid);
			},
			close: () => running?.kill(),
			handleInput(data: string) {
				// Without a real terminal behind it: Ctrl+C stops the program, Enter ends a line.
				if (data === '\x03') return running?.kill();
				const text = data.replace(/\r/g, '\n');
				write.fire(text.replace(/\n/g, '\r\n'));
				running?.write(text);
			}
		};
	}

	async function executeTask(task: Task) {
		if (!b.run) throw new Error('Extensions in the sandbox cannot run tasks');
		if (!task.execution) {
			const provider = [...providers].find(([, type]) => type === task.definition?.type)?.[0];
			task = ((await provider?.resolveTask?.(task, new CancellationTokenSource().token)) as Task | undefined) ?? task;
		}
		const custom = task.execution instanceof CustomExecution ? await task.execution.callback(task.definition) : undefined;
		if (!custom && !(task.execution instanceof ShellExecution) && !(task.execution instanceof ProcessExecution)) throw new Error(`The task "${task.name}" does not say what to run`);
		const execution = { task, terminate: () => terminal.dispose() };
		const ended = (exitCode: number | undefined) => {
			if (!executions.delete(execution)) return;
			events.endProcess.fire({ execution, exitCode });
			events.end.fire({ execution });
		};
		const pty = custom
			? watch(custom as Record<string, unknown>, ended)
			: processTerminal(task, ended, (processId) => queueMicrotask(() => processId !== undefined && events.startProcess.fire({ execution, processId })));
		const terminal = b.createTerminal({ name: task.name || 'Task', pty, keep: true });
		executions.add(execution);
		if (task.presentationOptions?.reveal !== 3) terminal.show();
		queueMicrotask(() => events.start.fire({ execution }));
		return execution;
	}

	/** A terminal an extension draws for its task: when it closes, the task is over. */
	function watch(pty: Record<string, unknown>, ended: (code: number | undefined) => void) {
		(pty.onDidClose as ((l: (code: unknown) => void) => unknown) | undefined)?.((code) => ended(typeof code === 'number' ? code : 0));
		return new Proxy(pty, {
			get(target, name) {
				const value = target[name as string];
				if (name === 'close')
					return () => {
						(value as (() => void) | undefined)?.call(target);
						ended(undefined);
					};
				return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
			}
		});
	}

	return {
		api: {
			registerTaskProvider(type: string, provider: TaskProvider) {
				providers.set(provider, type);
				return new Disposable(() => providers.delete(provider));
			},
			fetchTasks,
			executeTask,
			get taskExecutions() {
				return [...executions];
			},
			onDidStartTask: events.start.event,
			onDidEndTask: events.end.event,
			onDidStartTaskProcess: events.startProcess.event,
			onDidEndTaskProcess: events.endProcess.event
		},
		/** For the app's list of tasks. */
		async list() {
			listed = await fetchTasks();
			return listed.map((t) => ({ name: t.name, source: t.source, detail: t.detail }));
		},
		async start(index: number) {
			const task = listed[index];
			if (task) await executeTask(task);
		}
	};
}
