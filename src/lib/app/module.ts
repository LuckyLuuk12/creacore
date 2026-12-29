import type { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import type { Application } from './application.svelte';

/**
 * Module lifecycle (see docs/architecture.md#modules):
 *
 *   registered ─▶ initialized ─▶ active ─▶ deactivated ─▶ disposed
 *                     │                        │
 *                     └──────── failed ◀───────┘
 *
 * - Registration: the definition is added to the host.
 * - Initialization: `register()` runs once at startup and must only declare
 *   contributions (commands, panels, editors, workspaces, settings, menus).
 *   It must be cheap and synchronous: heavy code is imported lazily.
 * - Activation: `activate()` runs on first use: when one of the module's
 *   commands executes, one of its panels/editors is shown, or an activation
 *   event fires (e.g. `onWorkspace:graphics`), or at startup for
 *   `activation: 'startup'`.
 * - Deactivation/Disposal: `deactivate()` runs, then everything registered on
 *   the respective subscription store is disposed.
 * - Disabling (by the user, live): the module is disposed and stays
 *   `disabled` across restarts until enabled again, which re-runs
 *   `register()` and, if needed, `activate()`. Modules therefore must not
 *   keep state outside their subscription stores.
 */
export type ModuleState =
	| 'registered'
	| 'initialized'
	| 'activating'
	| 'active'
	| 'deactivated'
	| 'disposed'
	| 'disabled'
	| 'failed';

export interface ModuleContext {
	readonly id: string;
	/**
	 * Full application access. Internal modules are trusted; third-party
	 * plugins will receive a restricted, capability-checked facade instead.
	 */
	readonly app: Application;
	/** Disposed on deactivation (activate) or disposal (register). */
	readonly subscriptions: DisposableStore;
	readonly log: Logger;
}

/** What a module does, apart from what it is called and when it is on. */
export interface ModuleParts {
	register?(context: ModuleContext): void;
	activate?(context: ModuleContext): void | Promise<void>;
	deactivate?(): void | Promise<void>;
}

export interface ModuleDefinition extends ModuleParts {
	id: string;
	name: string;
	description?: string;
	/** Grouping in the Extensions editor, e.g. `Core`, `Editors`, `Tools`. */
	category?: string;
	/** Required modules cannot be disabled (the workbench itself). */
	required?: boolean;
	/** False for opt-in modules: off until the user turns them on in Extensions. */
	enabledByDefault?: boolean;
	/** For opt-in modules: when to offer turning it on. Asked once, and never after the user turned it off. */
	suggestFor?: {
		/** Extensions of opened files, lowercase without dot. */
		files?: string[];
		/** Looks at the names in an opened folder (not its subfolders), all lowercase. */
		folder?: (names: string[]) => boolean;
	};
	/** Needs the native side (a shell, git, Node, local networking): left out of the web version. */
	desktopOnly?: boolean;
	/** Left out on phones too, which lack something it needs. */
	computerOnly?: boolean;
	/** Modules that must be active before this one activates. */
	dependencies?: string[];
	/** `startup` activates immediately after initialization; default is lazy. */
	activation?: 'startup' | 'lazy';
	/**
	 * Brings the parts, for modules that are off by default: `about.ts` says
	 * what they are, and their code loads only when they are on.
	 */
	load?(): Promise<ModuleParts>;
	/** Additional activation events, e.g. `onWorkspace:graphics`. */
	activationEvents?: string[];
}
