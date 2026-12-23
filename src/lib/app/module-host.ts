import { ChangeTracker } from '#lib/core/events/reactive.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { describeError, type LogService } from '#lib/core/logging/log-service.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import type { Application } from './application.svelte';
import type { ModuleContext, ModuleDefinition, ModuleState } from './module';

interface ModuleRecord {
	definition: ModuleDefinition;
	state: ModuleState;
	contributions: DisposableStore;
	activation: DisposableStore | undefined;
	activating: Promise<void> | undefined;
	loading?: Promise<void>;
	error?: string;
}

export interface ModuleInfo {
	id: string;
	name: string;
	description?: string;
	category?: string;
	required: boolean;
	dependencies: string[];
	state: ModuleState;
	enabled: boolean;
	/** Turned off by the user, not only by default. */
	declined: boolean;
	suggestFor?: ModuleDefinition['suggestFor'];
	error?: string;
}

interface ModuleStoreData {
	disabled: string[];
	/** Opt-in modules (`enabledByDefault: false`) the user turned on. */
	enabled: string[];
}

const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);

/** Owns module registration, initialization and on-demand activation. */
export class ModuleHost {
	#modules = new Map<string, ModuleRecord>();
	#tracker = new ChangeTracker();
	#store: PersistedDocument<ModuleStoreData> | undefined;
	/** Called after a module was enabled, so the app can re-run activation triggers. */
	onDidEnable: ((moduleId: string) => void) | undefined;

	constructor(
		private readonly app: Application,
		private readonly logs: LogService,
		storage?: StateStorage
	) {
		if (storage) {
			this.#store = new PersistedDocument<ModuleStoreData>(storage, {
				key: 'modules',
				version: 1,
				defaults: () => ({ disabled: [], enabled: [] }),
				validate: (raw) => {
					const d = (raw ?? {}) as Partial<ModuleStoreData>;
					return { disabled: ids(d.disabled), enabled: ids(d.enabled) };
				},
				onError: (error, phase) => logs.scoped('modules').error(`Module state ${phase} failed`, error)
			});
		}
	}

	/** Loads which modules the user disabled. Call before `initializeAll`. */
	async load(): Promise<void> {
		await this.#store?.load();
	}

	flush(): Promise<void> {
		return this.#store?.flush() ?? Promise.resolve();
	}

	isEnabled(moduleId: string): boolean {
		this.#tracker.track();
		const record = this.#modules.get(moduleId);
		return !!record && record.state !== 'disabled';
	}

	/** Modules that depend on `moduleId`, directly or indirectly. */
	dependents(moduleId: string): string[] {
		const result = new Set<string>();
		const visit = (id: string) => {
			for (const r of this.#modules.values()) {
				const rid = r.definition.id;
				if (!result.has(rid) && r.definition.dependencies?.includes(id)) {
					result.add(rid);
					visit(rid);
				}
			}
		};
		visit(moduleId);
		return [...result];
	}

	/**
	 * Disables a module and everything that depends on it, live: their
	 * contributions are removed and they stay disabled across restarts.
	 */
	async disable(moduleId: string): Promise<void> {
		const record = this.#modules.get(moduleId);
		if (!record || record.state === 'disabled') return;
		if (record.definition.required) throw new Error(`"${record.definition.name}" is required and cannot be disabled`);
		for (const dependent of this.dependents(moduleId)) await this.disable(dependent);
		await this.dispose(moduleId);
		record.state = 'disabled';
		record.error = undefined;
		this.#store?.update((d) => {
			if (!d.disabled.includes(moduleId)) d.disabled.push(moduleId);
			d.enabled = d.enabled.filter((id) => id !== moduleId);
		});
		this.logs.scoped('modules').info(`Disabled ${moduleId}`);
		this.#tracker.notify();
	}

	/** Enables a module (and its dependencies) live. */
	async enable(moduleId: string): Promise<void> {
		const record = this.#modules.get(moduleId);
		if (!record) throw new Error(`Unknown module "${moduleId}"`);
		const loaded = await this.#load(record);
		for (const dependency of record.definition.dependencies ?? []) await this.enable(dependency);
		this.#store?.update((d) => {
			d.disabled = d.disabled.filter((id) => id !== moduleId);
			if (record.definition.enabledByDefault === false && !d.enabled.includes(moduleId)) d.enabled.push(moduleId);
		});
		if (record.state !== 'disabled' && record.state !== 'disposed' && record.state !== 'failed') return;
		record.state = 'registered';
		if (loaded) record.error = undefined;
		// One that failed while starting still has what it registered.
		record.contributions.dispose();
		record.contributions = new DisposableStore();
		if (loaded) this.#initialize(record);
		else record.state = 'failed';
		this.#tracker.notify();
		// #initialize() changes the state; re-read it without the narrowing above.
		if ((record.state as ModuleState) === 'initialized') {
			this.logs.scoped('modules').info(`Enabled ${moduleId}`);
			if (record.definition.activation === 'startup') await this.activate(moduleId).catch(() => undefined);
			this.onDidEnable?.(moduleId);
		}
	}

	/** Registration: adds a module definition. */
	add(definition: ModuleDefinition): void {
		if (this.#modules.has(definition.id)) throw new Error(`Module "${definition.id}" is already registered`);
		this.#modules.set(definition.id, {
			definition,
			state: 'registered',
			contributions: new DisposableStore(),
			activation: undefined,
			activating: undefined
		});
		this.#tracker.notify();
	}

	/** Adds a module while the app runs (an installed plugin) and turns it on. */
	install(definition: ModuleDefinition): void {
		this.add(definition);
		this.#store?.update((d) => {
			d.disabled = d.disabled.filter((id) => id !== definition.id);
		});
		const record = this.#modules.get(definition.id)!;
		if (definition.dependencies?.some((id) => !this.isEnabled(id))) record.state = 'disabled';
		else this.#initialize(record);
		this.#tracker.notify();
	}

	/** Takes a module out entirely. */
	async remove(moduleId: string): Promise<void> {
		await this.dispose(moduleId);
		this.#modules.delete(moduleId);
		this.#tracker.notify();
	}

	/**
	 * Initialization: runs every module's `register()` in dependency order.
	 * A failing module is marked failed; the others continue.
	 */
	async initializeAll(): Promise<void> {
		const disabled = new Set(this.#store?.value.disabled ?? []);
		const enabled = new Set(this.#store?.value.enabled ?? []);
		const off = (id: string) => disabled.has(id) || (this.#modules.get(id)?.definition.enabledByDefault === false && !enabled.has(id));
		const on: ModuleRecord[] = [];
		for (const record of this.#ordered()) {
			if (record.state !== 'registered') continue;
			const blocked = !record.definition.required && (off(record.definition.id) || record.definition.dependencies?.some(off));
			if (blocked) record.state = 'disabled';
			else on.push(record);
		}
		await Promise.all(on.map((record) => this.#load(record)));
		for (const record of on) if (record.state === 'registered') this.#initialize(record);
		this.#tracker.notify();
	}

	/** Gets the code of a module that comes apart from the app (`load`). Returns whether it is there. */
	async #load(record: ModuleRecord): Promise<boolean> {
		const { load } = record.definition;
		if (!load) return true;
		record.loading ??= load().then((parts) => {
			record.definition = { ...record.definition, ...parts, load: undefined };
		});
		try {
			await record.loading;
			return true;
		} catch (error) {
			record.loading = undefined;
			this.#fail(record, 'loading', error);
			return false;
		}
	}

	#initialize(record: ModuleRecord): void {
		try {
			record.definition.register?.(this.#context(record, record.contributions));
			record.state = 'initialized';
		} catch (error) {
			record.contributions.dispose();
			this.#fail(record, 'initialization', error);
		}
	}

	/** Activates every module declared with `activation: 'startup'`. */
	async activateStartupModules(): Promise<void> {
		const startup = this.#ordered().filter((r) => r.definition.activation === 'startup');
		for (const record of startup) await this.activate(record.definition.id).catch(() => undefined);
	}

	/** Activates modules that listen for an activation event. */
	async fireActivationEvent(event: string): Promise<void> {
		const targets = [...this.#modules.values()].filter(
			(r) => r.state !== 'disabled' && r.definition.activationEvents?.includes(event)
		);
		await Promise.all(targets.map((r) => this.activate(r.definition.id).catch(() => undefined)));
	}

	/** Ensures a module is active. Resolves immediately if it already is. */
	async ensureActive(moduleId: string | undefined): Promise<void> {
		if (!moduleId) return;
		const record = this.#modules.get(moduleId);
		if (!record || record.state === 'active') return;
		await this.activate(moduleId);
	}

	activate(moduleId: string): Promise<void> {
		const record = this.#modules.get(moduleId);
		if (!record) return Promise.reject(new Error(`Unknown module "${moduleId}"`));
		if (record.state === 'active') return Promise.resolve();
		if (record.activating) return record.activating;
		if (record.state === 'failed') return Promise.reject(new Error(`Module "${moduleId}" failed: ${record.error}`));
		if (record.state === 'disposed') return Promise.reject(new Error(`Module "${moduleId}" is disposed`));
		if (record.state === 'disabled') return Promise.reject(new Error(`"${record.definition.name}" is disabled`));

		const log = this.logs.scoped('modules');
		record.activating = (async () => {
			record.state = 'activating';
			this.#tracker.notify();
			for (const dependency of record.definition.dependencies ?? []) await this.activate(dependency);
			const store = new DisposableStore();
			record.activation = store;
			const started = performance.now();
			await record.definition.activate?.(this.#context(record, store));
			record.state = 'active';
			log.info(`Activated ${moduleId} in ${Math.round(performance.now() - started)} ms`);
		})()
			.catch((error: unknown) => {
				this.#fail(record, 'activation', error);
				const half = record.activation;
				record.activation = undefined;
				half?.dispose();
				throw error;
			})
			.finally(() => {
				record.activating = undefined;
				this.#tracker.notify();
			});
		return record.activating;
	}

	async deactivate(moduleId: string): Promise<void> {
		const record = this.#modules.get(moduleId);
		if (!record || record.state !== 'active') return;
		try {
			await record.definition.deactivate?.();
		} finally {
			record.activation?.dispose();
			record.activation = undefined;
			record.state = 'deactivated';
			this.#tracker.notify();
		}
	}

	/** Deactivates and removes all contributions of a module. */
	async dispose(moduleId: string): Promise<void> {
		const record = this.#modules.get(moduleId);
		if (!record || record.state === 'disabled') return;
		// One that is still starting would go on running after it is gone.
		await record.activating?.catch(() => undefined);
		await this.deactivate(moduleId);
		record.contributions.dispose();
		record.state = 'disposed';
		this.#tracker.notify();
	}

	async disposeAll(): Promise<void> {
		for (const record of this.#ordered().reverse()) await this.dispose(record.definition.id);
	}

	list(): ModuleInfo[] {
		this.#tracker.track();
		return [...this.#modules.values()].map((r) => ({
			id: r.definition.id,
			name: r.definition.name,
			description: r.definition.description,
			category: r.definition.category,
			required: !!r.definition.required,
			dependencies: r.definition.dependencies ?? [],
			state: r.state,
			enabled: r.state !== 'disabled',
			declined: this.#store?.value.disabled.includes(r.definition.id) ?? false,
			suggestFor: r.definition.suggestFor,
			error: r.error
		}));
	}

	state(moduleId: string): ModuleState | undefined {
		this.#tracker.track();
		return this.#modules.get(moduleId)?.state;
	}

	#context(record: ModuleRecord, subscriptions: DisposableStore): ModuleContext {
		return {
			id: record.definition.id,
			app: this.app,
			subscriptions,
			log: this.logs.scoped(record.definition.id)
		};
	}

	#fail(record: ModuleRecord, phase: string, error: unknown): void {
		record.state = 'failed';
		record.error = describeError(error);
		this.logs.scoped('modules').error(`Module ${record.definition.id} failed during ${phase}`, error);
	}

	/** Topological order by dependencies; cycles are reported and broken. */
	#ordered(): ModuleRecord[] {
		const result: ModuleRecord[] = [];
		const visiting = new Set<string>();
		const done = new Set<string>();
		const visit = (id: string) => {
			if (done.has(id)) return;
			const record = this.#modules.get(id);
			if (!record) return;
			if (visiting.has(id)) {
				this.logs.scoped('modules').warn(`Dependency cycle involving ${id}`);
				return;
			}
			visiting.add(id);
			for (const dep of record.definition.dependencies ?? []) visit(dep);
			visiting.delete(id);
			done.add(id);
			result.push(record);
		};
		for (const id of this.#modules.keys()) visit(id);
		return result;
	}
}
