import type { Component } from 'svelte';
import { Emitter } from '#lib/core/events/emitter.ts';
import { ChangeTracker } from '#lib/core/events/reactive.ts';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { WorkspaceLayout } from '../layout/layout-spec';

/**
 * A workspace preset: how the application is arranged for a kind of work
 * (General, Graphics, Video …). Its layout describes only tool panels around
 * the editor area; open documents are independent of the workspace.
 */
export interface WorkspaceDescriptor {
	id: string;
	label: string;
	description?: string;
	icon?: Component;
	/** Sort order in the workspace selector. */
	order?: number;
	/**
	 * Declarative default layout. Used the first time the workspace is shown
	 * and when the user resets it.
	 */
	layout: WorkspaceLayout;
	/**
	 * Editor types this layout is made for. With `workbench.layoutFollowsEditor`
	 * it is shown while such an editor is active.
	 */
	editorTypes?: string[];
	owner?: string;
	/** Created by the user ("Save Layout as Workspace"). */
	custom?: boolean;
}

export class WorkspaceRegistry {
	#workspaces = new Map<string, WorkspaceDescriptor>();
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<void>();

	readonly onDidChange = this.#onDidChange.event;

	register(descriptor: WorkspaceDescriptor): Disposable {
		if (this.#workspaces.has(descriptor.id)) throw new Error(`Workspace "${descriptor.id}" is already registered`);
		this.#workspaces.set(descriptor.id, descriptor);
		this.#changed();
		return toDisposable(() => {
			this.#workspaces.delete(descriptor.id);
			this.#changed();
		});
	}

	get(id: string): WorkspaceDescriptor | undefined {
		this.#tracker.track();
		return this.#workspaces.get(id);
	}

	all(): WorkspaceDescriptor[] {
		this.#tracker.track();
		return [...this.#workspaces.values()].sort(
			(a, b) => Number(!!a.custom) - Number(!!b.custom) || (a.order ?? 100) - (b.order ?? 100) || a.label.localeCompare(b.label)
		);
	}

	#changed(): void {
		this.#tracker.notify();
		this.#onDidChange.fire();
	}
}
