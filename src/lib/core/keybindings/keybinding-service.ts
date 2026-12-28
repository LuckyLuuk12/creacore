import { keyNames } from '#lib/i18n/keys.ts';
import type { CommandRegistry } from '../commands/command-registry';
import { ContextKeys } from '../context/context-key-service';
import { evaluateWhen, type ContextReader } from '../context/when';
import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { DisposableStore, type Disposable } from '../lifecycle/disposable';
import {
	isTypingKeybinding,
	keybindingFromEvent,
	normalizeKeybinding,
	formatKeybinding,
	type KeyEventLike
} from './keybinding';

/**
 * A user keybinding as stored in the `keybindings` setting. Prefixing the
 * command with `-` removes a default binding for that key (VS Code style).
 */
export interface UserKeybinding {
	key: string;
	command: string;
	when?: string;
	args?: unknown[];
}

export interface ResolvedKeybinding {
	/** Canonical form, e.g. `ctrl+shift+p`. */
	key: string;
	command: string;
	when?: string;
	args?: unknown[];
	source: 'default' | 'user';
}

export interface KeybindingProblem {
	binding: UserKeybinding;
	message: string;
}

/**
 * Central keyboard-shortcut management. Default bindings come from command
 * descriptors; user bindings come from settings. Components never listen for
 * shortcuts themselves: the dispatcher installed by `attach()` resolves a
 * keystroke to a command and executes it through the command registry.
 */
export class KeybindingService implements Disposable {
	#user: UserKeybinding[] = [];
	#resolved: ResolvedKeybinding[] = [];
	#problems: KeybindingProblem[] = [];
	#dirty = true;
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<void>();
	#disposables = new DisposableStore();

	readonly onDidChange = this.#onDidChange.event;

	constructor(
		private readonly commands: CommandRegistry,
		private readonly context: ContextReader,
		private readonly mac: boolean,
		private readonly onError: (error: unknown, commandId: string) => void = (e) => console.error(e)
	) {
		this.#disposables.add(commands.onDidChange(() => this.#invalidate()));
	}

	setUserKeybindings(bindings: readonly UserKeybinding[]): void {
		this.#user = [...bindings];
		this.#invalidate();
	}

	/** All effective bindings, user bindings first (highest priority). */
	all(): readonly ResolvedKeybinding[] {
		this.#tracker.track();
		this.#rebuild();
		return this.#resolved;
	}

	problems(): readonly KeybindingProblem[] {
		this.#tracker.track();
		this.#rebuild();
		return this.#problems;
	}

	/** Effective bindings of a command in priority order. */
	forCommand(commandId: string): ResolvedKeybinding[] {
		return this.all().filter((b) => b.command === commandId);
	}

	/** Display label of a command's primary binding, e.g. `Ctrl+Shift+P`. */
	labelFor(commandId: string): string | undefined {
		const binding = this.forCommand(commandId)[0];
		return binding ? this.format(binding.key) : undefined;
	}

	format(canonical: string): string {
		const shown = formatKeybinding(canonical, this.mac);
		return this.mac ? shown : keyNames(shown);
	}

	normalize(input: string): string {
		return normalizeKeybinding(input, this.mac);
	}

	/** The first of two keys that was pressed, waiting for the second. */
	#first: { key: string; timer: ReturnType<typeof setTimeout> } | undefined;

	/** Whether `key` starts a shortcut of two keys that could run now. */
	#startsPair(key: string): boolean {
		const inInput = Boolean(this.context.get(ContextKeys.inputFocus));
		return this.all().some((b) => b.key.startsWith(`${key} `) && !(inInput && isTypingKeybinding(b.key)) && evaluateWhen(b.when, this.context) && this.commands.isEnabled(b.command));
	}

	#forgetFirst(): void {
		clearTimeout(this.#first?.timer);
		this.#first = undefined;
	}

	/** Finds the binding that should handle a keystroke in the current context. */
	resolve(key: string): ResolvedKeybinding | undefined {
		const inInput = Boolean(this.context.get(ContextKeys.inputFocus));
		for (const binding of this.all()) {
			if (binding.key !== key) continue;
			if (inInput && isTypingKeybinding(binding.key)) continue;
			if (!evaluateWhen(binding.when, this.context)) continue;
			if (!this.commands.isEnabled(binding.command)) continue;
			return binding;
		}
		return undefined;
	}

	/** Handles a keyboard event. Returns true when a command was dispatched. */
	handleKeyEvent(event: KeyEventLike & { preventDefault?(): void; stopPropagation?(): void }): boolean {
		const key = keybindingFromEvent(event);
		if (!key) return false;
		const first = this.#first?.key;
		this.#forgetFirst();
		let binding = first ? this.resolve(`${first} ${key}`) : undefined;
		if (!binding) {
			binding = this.resolve(key);
			// A shortcut of one key wins; otherwise wait a moment for the second.
			if (!binding && this.#startsPair(key)) {
				this.#first = { key, timer: setTimeout(() => (this.#first = undefined), 3000) };
				event.preventDefault?.();
				event.stopPropagation?.();
				return true;
			}
		}
		if (!binding) return false;
		event.preventDefault?.();
		event.stopPropagation?.();
		this.commands.execute(binding.command, ...(binding.args ?? [])).catch((error: unknown) => {
			this.onError(error, binding.command);
		});
		return true;
	}

	/** Installs the global keydown dispatcher. */
	attach(target: Window): Disposable {
		const listener = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			this.handleKeyEvent(event);
		};
		target.addEventListener('keydown', listener);
		return this.#disposables.add({ dispose: () => target.removeEventListener('keydown', listener) });
	}

	dispose(): void {
		this.#forgetFirst();
		this.#disposables.dispose();
		this.#onDidChange.dispose();
	}

	#invalidate(): void {
		this.#dirty = true;
		this.#tracker.notify();
		this.#onDidChange.fire();
	}

	#rebuild(): void {
		if (!this.#dirty) return;
		this.#dirty = false;
		const problems: KeybindingProblem[] = [];
		const removed = new Set<string>(); // `${key}\u0000${command}`
		const user: ResolvedKeybinding[] = [];

		for (const binding of this.#user) {
			let key: string;
			try {
				key = this.normalize(binding.key);
			} catch (error) {
				problems.push({ binding, message: (error as Error).message });
				continue;
			}
			if (binding.command.startsWith('-')) {
				removed.add(`${key}\u0000${binding.command.slice(1)}`);
				continue;
			}
			if (!this.commands.has(binding.command)) {
				problems.push({ binding, message: `Unknown command "${binding.command}"` });
			}
			user.push({ key, command: binding.command, when: binding.when, args: binding.args, source: 'user' });
		}

		const defaults: ResolvedKeybinding[] = [];
		for (const command of this.commands.all()) {
			// Reversed here because the whole list is reversed below: a command's
			// first-declared binding stays its primary one.
			const keys = command.keybinding === undefined ? [] : [command.keybinding].flat().reverse();
			for (const raw of keys) {
				let key: string;
				try {
					key = this.normalize(raw);
				} catch (error) {
					console.warn(`Invalid default keybinding for ${command.id}`, error);
					continue;
				}
				if (removed.has(`${key}\u0000${command.id}`)) continue;
				defaults.push({ key, command: command.id, source: 'default' });
			}
		}
		// Later registrations win among defaults, so a module can shadow a core binding.
		defaults.reverse();
		this.#resolved = [...user.reverse(), ...defaults];
		this.#problems = problems;
	}
}
