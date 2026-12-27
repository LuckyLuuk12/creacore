/**
 * Node.js extension host: runs the Node.js builds (`main` entry) of VS Code
 * extensions, as VS Code's own extension host does. Started by the app
 * with the Node.js the user chose; built into a single CommonJS file
 * (`bun run build:node-host`).
 *
 * Protocol: one JSON message per line. Lines from the app arrive on stdin;
 * messages to the app go to stdout prefixed with \u0001, so anything else an
 * extension prints there is passed on as a log line instead.
 */
import { createHost, type ExtensionModule, type HostFileSystem } from './api';
import type { FromHost, LoadMessage, ToHost } from './protocol';
import type { RunProcess } from './tasks';

/* eslint-disable @typescript-eslint/no-require-imports */
declare const require: (id: string) => any;
declare const process: any;

const Module = require('module');
const nodePath = require('path');
const fsp = require('fs/promises');
const readline = require('readline');
const childProcess = require('child_process');

const MARK = '\u0001';
const writeOut: (s: string) => boolean = process.stdout.write.bind(process.stdout);

function post(message: FromHost) {
	writeOut(`${MARK}${JSON.stringify(message)}\n`);
}

function hostLog(level: 'info' | 'warn' | 'error', text: string) {
	post({ type: 'log', id: 'extension-host', level, message: text });
}

// Whatever extensions print on stdout must not break the protocol.
process.stdout.write = (chunk: unknown, ...rest: unknown[]) => {
	const text = String(chunk).trimEnd();
	if (text) hostLog('info', text);
	const callback = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
	callback?.();
	return true;
};
const format = (args: unknown[]) => args.map((a) => (a instanceof Error ? (a.stack ?? a.message) : typeof a === 'object' ? safeJson(a) : String(a))).join(' ');
console.log = (...a: unknown[]) => hostLog('info', format(a));
console.info = console.log;
console.debug = () => undefined;
console.warn = (...a: unknown[]) => hostLog('warn', format(a));
console.error = (...a: unknown[]) => hostLog('error', format(a));

function safeJson(v: unknown) {
	try {
		return JSON.stringify(v);
	} catch {
		return String(v);
	}
}

// Language servers are child processes: on Windows they must not open console windows.
if (process.platform === 'win32') {
	for (const name of ['spawn', 'fork', 'exec', 'execFile', 'spawnSync', 'execSync', 'execFileSync']) {
		const original = childProcess[name];
		childProcess[name] = function (...args: any[]) {
			const at = args.findIndex((a, i) => i > 0 && a && typeof a === 'object' && !Array.isArray(a));
			if (at >= 0) args[at] = { windowsHide: true, ...args[at] };
			else {
				// Options go after the command and its argument list, before a callback.
				const withList = ['spawn', 'fork', 'execFile', 'spawnSync', 'execFileSync'].includes(name);
				if (withList && !Array.isArray(args[1])) args.splice(1, 0, []);
				args.splice(withList ? 2 : 1, 0, { windowsHide: true });
			}
			return original.apply(this, args);
		};
	}
}

// `require('vscode')` gives each extension its own API, found by the requiring file's folder.
const apis = new Map<string, object>();
const originalLoad = Module._load;
Module._load = function (request: string, parent: { filename?: string } | undefined, ...rest: unknown[]) {
	if (request === 'vscode') {
		const file = (parent?.filename ?? '').replace(/\\/g, '/').toLowerCase();
		let best: [string, object] | undefined;
		for (const [folder, api] of apis) if (file.startsWith(folder) && (!best || folder.length > best[0].length)) best = [folder, api];
		if (best) return best[1];
		throw new Error('vscode can only be required by an extension');
	}
	return originalLoad.call(this, request, parent, ...rest);
};

const fileSystem: HostFileSystem = {
	// A Buffer, as VS Code gives here: extensions call `toString()` on it for the text.
	readFile: (p) => fsp.readFile(p),
	writeFile: (p, data) => fsp.writeFile(p, data),
	async stat(p) {
		const s = await fsp.stat(p);
		return { type: s.isDirectory() ? 2 : s.isSymbolicLink() ? 64 : 1, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs };
	},
	async readDirectory(p) {
		const entries = await fsp.readdir(p, { withFileTypes: true });
		return entries.map((e: any) => [e.name, e.isDirectory() ? 2 : e.isSymbolicLink() ? 64 : 1]);
	},
	createDirectory: async (p) => void (await fsp.mkdir(p, { recursive: true })),
	delete: (p, recursive) => fsp.rm(p, { recursive, force: false }),
	rename: (from, to) => fsp.rename(from, to)
};

/** Starts the program of a task. Its output comes as text, for a terminal. */
const run: RunProcess = (command, args, options, on) => {
	let ended = false;
	const exit = (code: number | undefined) => {
		if (ended) return;
		ended = true;
		on.exit(code);
	};
	const child = childProcess.spawn(command, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, shell: options.shell });
	for (const stream of [child.stdout, child.stderr]) {
		stream?.setEncoding('utf8');
		stream?.on('data', (text: string) => on.data(text));
	}
	child.stdin?.on('error', () => undefined);
	child.on('error', (error: Error) => {
		on.data(`${error.message}\n`);
		exit(undefined);
	});
	child.on('close', (code: number | null) => exit(code ?? undefined));
	return {
		pid: child.pid,
		write: (data) => void child.stdin?.write(data),
		kill() {
			if (ended || !child.pid) return;
			// On Windows only the shell would stop, not what it started.
			if (process.platform === 'win32') childProcess.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']).on('error', () => child.kill());
			else child.kill();
		}
	};
};

const host = createHost({
	kind: 'node',
	post,
	fs: fileSystem,
	windows: process.platform === 'win32',
	run,
	join: (...parts) => nodePath.join(...parts),
	load(message: LoadMessage, api): ExtensionModule {
		const folder = `${message.extensionPath.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase()}/`;
		apis.set(folder, api);
		return require(nodePath.resolve(message.extensionPath, message.main));
	}
});

process.on('uncaughtException', (error: Error) => hostLog('error', `Uncaught: ${error?.stack ?? error}`));
process.on('unhandledRejection', (reason: unknown) => hostLog('error', `Unhandled: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`));

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line: string) => {
	if (!line.trim()) return;
	let message: ToHost;
	try {
		message = JSON.parse(line);
	} catch {
		hostLog('warn', `Unreadable message: ${line.slice(0, 200)}`);
		return;
	}
	void host.receive(message);
});
// The app closed: stop extensions, then exit (language servers are ended with us).
lines.on('close', async () => {
	const timer = setTimeout(() => process.exit(0), 3000);
	await host.deactivateAll();
	clearTimeout(timer);
	process.exit(0);
});

post({ type: 'ready' });
