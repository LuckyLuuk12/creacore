import type { Component } from 'svelte';
import { Emitter } from '#lib/core/events/emitter.ts';
import { ChangeTracker } from '#lib/core/events/reactive.ts';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { ComponentLoader } from '../dockview/svelte-renderer.svelte';

export type PanelLocation = 'left' | 'right' | 'bottom';

/** Props every panel component receives. */
export interface PanelProps extends Record<string, unknown> {
	panel: PanelHandle;
}

/** What a panel component may do to its own container. */
export interface PanelHandle {
	readonly id: string;
	setTitle(title: string): void;
	close(): void;
}

/**
 * A tool panel (Explorer, Layers, Properties, Timeline …). Modules register
 * descriptors; the workbench decides where and whether they are shown. The
 * component is loaded only when the panel is first displayed.
 */
export interface PanelDescriptor {
	id: string;
	title: string;
	icon?: Component;
	component: ComponentLoader<PanelProps>;
	/** Where the panel opens when it is not part of the current layout. */
	defaultLocation: PanelLocation;
	/** Default keybinding for the generated "Toggle <title>" command. */
	toggleKeybinding?: string;
	owner?: string;
}

export class PanelRegistry {
	#panels = new Map<string, PanelDescriptor>();
	#tracker = new ChangeTracker();
	#onDidRegister = new Emitter<PanelDescriptor>();
	#onDidUnregister = new Emitter<PanelDescriptor>();

	readonly onDidRegister = this.#onDidRegister.event;
	readonly onDidUnregister = this.#onDidUnregister.event;

	register(descriptor: PanelDescriptor): Disposable {
		if (this.#panels.has(descriptor.id)) throw new Error(`Panel "${descriptor.id}" is already registered`);
		this.#panels.set(descriptor.id, descriptor);
		this.#tracker.notify();
		this.#onDidRegister.fire(descriptor);
		return toDisposable(() => {
			this.#panels.delete(descriptor.id);
			this.#tracker.notify();
			this.#onDidUnregister.fire(descriptor);
		});
	}

	get(id: string): PanelDescriptor | undefined {
		this.#tracker.track();
		return this.#panels.get(id);
	}

	all(): PanelDescriptor[] {
		this.#tracker.track();
		return [...this.#panels.values()];
	}
}
