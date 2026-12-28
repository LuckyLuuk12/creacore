import { t } from '#lib/i18n/index.ts';
import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';
import { PersistedDocument, type LoadOutcome } from '../persistence/persisted-document';
import type { StateStorage } from '../persistence/state-storage';

/**
 * Typed setting values. Each system/module declares its keys by merging into
 * this interface, which makes `settings.get('workbench.colorTheme')` typed:
 *
 * ```ts
 * declare module '#lib/core/settings/settings-service.ts' {
 *   interface SettingValues { 'graphics.renderer': 'webgl' | 'webgpu' }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface SettingValues {}

export type SettingKey = keyof SettingValues & string;

/**
 * - `application`: one value for the whole application.
 * - `workspace`: may be overridden per workspace (e.g. a Graphics workspace
 *   with its own panel behaviour).
 */
export type SettingScope = 'application' | 'workspace';

interface BaseDefinition<K extends SettingKey> {
	key: K;
	title: string;
	description?: string;
	/** Settings editor grouping, e.g. `Appearance`, `Graphics`. */
	category: string;
	scope?: SettingScope;
	/** Contributing module or integration id. */
	owner?: string;
	default: SettingValues[K];
	/** Not shown in the settings editor (edited elsewhere, e.g. keybindings). */
	hidden?: boolean;
	/** More words the search finds it by. */
	keywords?: string;
	/** Opens a page where the value is easier to change, as a button in the settings editor. */
	edit?: { label: string; command: string };
}

export type SettingDefinition<K extends SettingKey = SettingKey> = BaseDefinition<K> &
	(
		| { type: 'boolean' }
		| { type: 'string'; placeholder?: string }
		| { type: 'number'; min?: number; max?: number; step?: number }
		| {
				type: 'enum';
				/**
				 * Allowed values. A function makes the list dynamic (e.g. installed
				 * themes); dynamic enums accept any string when validating, because
				 * the options may not be known yet while settings load.
				 */
				options: readonly EnumOption[] | (() => readonly EnumOption[]);
		  }
		| { type: 'json' }
	);

export interface EnumOption {
	value: string;
	label: string;
}

/** Current options of an enum setting. */
export function enumOptions(def: { options: readonly EnumOption[] | (() => readonly EnumOption[]) }): readonly EnumOption[] {
	return typeof def.options === 'function' ? def.options() : def.options;
}

/** Untyped view used where definitions of any key are handled uniformly. */
export type AnySettingDefinition = { [K in SettingKey]: SettingDefinition<K> }[SettingKey];

export type SettingTarget = 'user' | 'workspace';

export interface SettingChangeEvent {
	keys: readonly string[];
}

export interface SettingInspection<T> {
	default: T;
	user: T | undefined;
	workspace: T | undefined;
	value: T;
}

interface StoredSettings {
	user: Record<string, unknown>;
	workspaces: Record<string, Record<string, unknown>>;
}

const SETTINGS_VERSION = 1;

/**
 * Layered settings: default < user < active workspace. Values are validated
 * against their definition; invalid stored values fall back to the next
 * layer. Values for unknown keys are retained so that settings of modules
 * that are not (yet) registered survive a save.
 */
export class SettingsService {
	#definitions = new Map<string, SettingDefinition>();
	#doc: PersistedDocument<StoredSettings>;
	#activeWorkspace: string | undefined;
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<SettingChangeEvent>();
	#onDidChangeDefinitions = new Emitter<void>();

	readonly onDidChange = this.#onDidChange.event;
	readonly onDidChangeDefinitions = this.#onDidChangeDefinitions.event;

	constructor(storage: StateStorage, onError?: (error: unknown, phase: 'load' | 'save') => void) {
		this.#doc = new PersistedDocument<StoredSettings>(storage, {
			key: 'settings',
			version: SETTINGS_VERSION,
			defaults: () => ({ user: {}, workspaces: {} }),
			validate: (data) => {
				const d = data as Partial<StoredSettings>;
				return {
					user: isRecord(d.user) ? d.user : {},
					workspaces: isRecord(d.workspaces) ? (d.workspaces as StoredSettings['workspaces']) : {}
				};
			},
			onError
		});
	}

	async load(): Promise<LoadOutcome> {
		const outcome = await this.#doc.load();
		this.#changed([...this.#definitions.keys()]);
		return outcome;
	}

	flush(): Promise<void> {
		return this.#doc.flush();
	}

	register(definitions: readonly AnySettingDefinition[]): Disposable {
		for (const def of definitions) {
			if (this.#definitions.has(def.key)) throw new Error(`Setting "${def.key}" is already registered`);
			const problem = validateValue(def as SettingDefinition, def.default);
			if (problem) throw new Error(`Invalid default for setting "${def.key}": ${problem}`);
		}
		for (const def of definitions) this.#definitions.set(def.key, def as SettingDefinition);
		this.#tracker.notify();
		this.#onDidChangeDefinitions.fire();
		return toDisposable(() => {
			for (const def of definitions) this.#definitions.delete(def.key);
			this.#tracker.notify();
			this.#onDidChangeDefinitions.fire();
		});
	}

	definitions(): SettingDefinition[] {
		this.#tracker.track();
		return [...this.#definitions.values()];
	}

	definition(key: string): SettingDefinition | undefined {
		this.#tracker.track();
		return this.#definitions.get(key);
	}

	/** Switches the workspace layer; fires changes for affected keys. */
	setActiveWorkspace(workspaceId: string | undefined): void {
		if (this.#activeWorkspace === workspaceId) return;
		const before = this.#activeWorkspace ? this.#doc.value.workspaces[this.#activeWorkspace] : undefined;
		this.#activeWorkspace = workspaceId;
		const after = workspaceId ? this.#doc.value.workspaces[workspaceId] : undefined;
		const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
		if (keys.size) this.#changed([...keys]);
	}

	get<K extends SettingKey>(key: K): SettingValues[K] {
		return this.inspect(key).value;
	}

	inspect<K extends SettingKey>(key: K): SettingInspection<SettingValues[K]> {
		this.#tracker.track();
		const def = this.#definitions.get(key) as SettingDefinition<K> | undefined;
		if (!def) throw new Error(`Setting "${key}" is not registered`);
		const valid = (value: unknown): value is SettingValues[K] =>
			value !== undefined && validateValue(def as SettingDefinition, value) === undefined;

		const userRaw = this.#doc.value.user[key];
		const user = valid(userRaw) ? userRaw : undefined;
		let workspace: SettingValues[K] | undefined;
		if (def.scope === 'workspace' && this.#activeWorkspace) {
			const raw = this.#doc.value.workspaces[this.#activeWorkspace]?.[key];
			workspace = valid(raw) ? raw : undefined;
		}
		return { default: def.default, user, workspace, value: workspace ?? user ?? def.default };
	}

	set<K extends SettingKey>(key: K, value: SettingValues[K], target: SettingTarget = 'user'): void {
		const def = this.#definitions.get(key);
		if (!def) throw new Error(`Setting "${key}" is not registered`);
		const problem = validateValue(def, value);
		if (problem) throw new Error(`Invalid value for setting "${key}": ${problem}`);
		const layer = this.#layer(target, def, true)!;
		if (Object.is(layer[key], value)) return;
		layer[key] = structuredClone(value);
		this.#doc.scheduleSave();
		this.#changed([key]);
	}

	/** Removes the value from a layer so the next layer applies. */
	reset(key: SettingKey, target: SettingTarget = 'user'): void {
		const def = this.#definitions.get(key);
		if (!def) return;
		const layer = this.#layer(target, def, false);
		if (!layer || !(key in layer)) return;
		delete layer[key];
		this.#doc.scheduleSave();
		this.#changed([key]);
	}

	/** Convenience: subscribe to one key. */
	watch<K extends SettingKey>(key: K, listener: (value: SettingValues[K]) => void): Disposable {
		return this.onDidChange((event) => {
			if (event.keys.includes(key)) listener(this.get(key));
		});
	}

	#layer(target: SettingTarget, def: SettingDefinition, create: boolean): Record<string, unknown> | undefined {
		if (target === 'user') return this.#doc.value.user;
		if (def.scope !== 'workspace') throw new Error(`Setting "${def.key}" cannot be set per workspace`);
		if (!this.#activeWorkspace) throw new Error('No active workspace');
		const workspaces = this.#doc.value.workspaces;
		if (!workspaces[this.#activeWorkspace] && create) workspaces[this.#activeWorkspace] = {};
		return workspaces[this.#activeWorkspace];
	}

	#changed(keys: readonly string[]): void {
		this.#tracker.notify();
		this.#onDidChange.fire({ keys });
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns a problem description, or undefined when the value is valid. */
export function validateValue(def: SettingDefinition, value: unknown): string | undefined {
	switch (def.type) {
		case 'boolean':
			return typeof value === 'boolean' ? undefined : 'expected a boolean';
		case 'string':
			return typeof value === 'string' ? undefined : 'expected a string';
		case 'number':
			if (typeof value !== 'number' || Number.isNaN(value)) return 'expected a number';
			if (def.min !== undefined && value < def.min) return t(`must be at least ${def.min}`);
			if (def.max !== undefined && value > def.max) return t(`must be at most ${def.max}`);
			return undefined;
		case 'enum':
			if (typeof def.options === 'function') return typeof value === 'string' ? undefined : 'expected a string';
			return def.options.some((o) => o.value === value)
				? undefined
				: t(`expected one of ${def.options.map((o) => o.value).join(', ')}`);
		case 'json':
			return value === undefined ? 'expected a value' : undefined;
	}
}
