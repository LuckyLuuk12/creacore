import type { Component } from 'svelte';
import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';
import { evaluateWhen, type ContextReader } from '../context/when';

export type CommandHandler = (...args: unknown[]) => unknown;

export interface CommandDescriptor {
	/** Globally unique id, conventionally `<owner>.<action>` (e.g. `workbench.togglePanel`). */
	id: string;
	/** Human-readable name shown in menus and the command palette. */
	title: string;
	/** Groups commands in the palette, shown as `Category: Title`. */
	category?: string;
	description?: string;
	icon?: Component;
	/** Default keybinding(s), e.g. `Mod+Shift+P`. Users can override them. */
	keybinding?: string | string[];
	/**
	 * Availability: when false the command is hidden from the palette and its
	 * keybindings do not fire.
	 */
	when?: string;
	/** Enablement: when false the command is visible but disabled. */
	enablement?: string;
	/** Hide from the command palette (e.g. commands that require arguments). */
	hideFromPalette?: boolean;
	/** Module that contributed the command; used for lazy activation. */
	owner?: string;
	/**
	 * Optional. Commands may be declared before their module is active; the
	 * handler is then supplied later via `setHandler` during activation.
	 */
	handler?: CommandHandler;
}

export class CommandNotFoundError extends Error {
	constructor(readonly commandId: string) {
		super(`Command "${commandId}" is not registered`);
		this.name = 'CommandNotFoundError';
	}
}

export class CommandUnavailableError extends Error {
	constructor(readonly commandId: string) {
		super(`Command "${commandId}" is not available in the current context`);
		this.name = 'CommandUnavailableError';
	}
}

export interface CommandExecutedEvent {
	id: string;
	args: unknown[];
}

/**
 * Activates the owner of a command whose handler has not been provided yet.
 * Installed by the module host.
 */
export type CommandActivator = (command: CommandDescriptor) => Promise<void>;

export class CommandRegistry {
	#commands = new Map<string, CommandDescriptor>();
	#onDidChange = new Emitter<void>();
	#onDidExecute = new Emitter<CommandExecutedEvent>();
	#tracker = new ChangeTracker();
	#activator: CommandActivator | undefined;

	readonly onDidChange = this.#onDidChange.event;
	readonly onDidExecute = this.#onDidExecute.event;

	constructor(private readonly context: ContextReader) {}

	setActivator(activator: CommandActivator): void {
		this.#activator = activator;
	}

	register(descriptor: CommandDescriptor): Disposable {
		if (this.#commands.has(descriptor.id)) {
			throw new Error(`Command "${descriptor.id}" is already registered`);
		}
		const entry = { ...descriptor };
		this.#commands.set(descriptor.id, entry);
		this.#changed();
		return toDisposable(() => {
			if (this.#commands.get(descriptor.id) === entry) {
				this.#commands.delete(descriptor.id);
				this.#changed();
			}
		});
	}

	/** Supplies (or replaces) the handler of a declared command. */
	setHandler(id: string, handler: CommandHandler): Disposable {
		const entry = this.#commands.get(id);
		if (!entry) throw new CommandNotFoundError(id);
		entry.handler = handler;
		return toDisposable(() => {
			if (entry.handler === handler) entry.handler = undefined;
		});
	}

	get(id: string): CommandDescriptor | undefined {
		this.#tracker.track();
		return this.#commands.get(id);
	}

	has(id: string): boolean {
		return this.#commands.has(id);
	}

	all(): CommandDescriptor[] {
		this.#tracker.track();
		return [...this.#commands.values()];
	}

	/** True when the command exists and its `when` clause holds. */
	isAvailable(id: string): boolean {
		const command = this.get(id);
		return !!command && evaluateWhen(command.when, this.context);
	}

	/** True when the command is available and its enablement clause holds. */
	isEnabled(id: string): boolean {
		const command = this.get(id);
		return (
			!!command &&
			evaluateWhen(command.when, this.context) &&
			evaluateWhen(command.enablement, this.context)
		);
	}

	async execute<T = unknown>(id: string, ...args: unknown[]): Promise<T> {
		const command = this.#commands.get(id);
		if (!command) throw new CommandNotFoundError(id);
		if (!this.isEnabled(id)) throw new CommandUnavailableError(id);
		if (!command.handler && this.#activator) await this.#activator(command);
		const handler = command.handler;
		if (!handler) throw new Error(`Command "${id}" has no handler (owner: ${command.owner ?? 'none'})`);
		const result = (await handler(...args)) as T;
		this.#onDidExecute.fire({ id, args });
		return result;
	}

	#changed(): void {
		this.#tracker.notify();
		this.#onDidChange.fire();
	}
}

/** `Category: Title` label used in the palette. */
export function commandLabel(command: Pick<CommandDescriptor, 'title' | 'category'>): string {
	return command.category ? `${command.category}: ${command.title}` : command.title;
}
