import { mount, unmount, type Component } from 'svelte';
import type {
	GroupPanelPartInitParameters,
	IContentRenderer,
	ITabRenderer,
	PanelUpdateEvent,
	Parameters,
	TabPartInitParameters
} from 'dockview-core';

/**
 * Bridges dockview-core's framework-agnostic renderer interface to Svelte 5.
 *
 * dockview asks for a renderer object with an `element` and lifecycle
 * methods; we mount a Svelte component into that element with `mount()` and
 * keep its props in a `$state` object so `update()` calls re-render it
 * reactively. The component may be loaded lazily (modules provide
 * `() => import(...)`), so panels contributed by inactive modules cost nothing
 * until they are shown.
 *
 * This replaces the community `dockview-svelte` package; see
 * docs/decisions/0002-docking-library.md.
 */

/**
 * Lazily provides a component: `() => import('./Panel.svelte')` for code
 * splitting, or `async () => Panel` for an already-imported component.
 */
export type ComponentLoader<P extends Record<string, unknown>> = () => Promise<
	{ default: Component<P> } | Component<P>
>;

export interface SvelteRendererOptions<P extends Record<string, unknown>> {
	/**
	 * Loader for the component, resolved once per renderer. It receives the
	 * init parameters because during `fromJSON` the panel is not yet
	 * retrievable through the dockview API.
	 */
	component: (init: GroupPanelPartInitParameters) => ReturnType<ComponentLoader<P>>;
	/** Maps dockview init parameters to component props. */
	props: (init: GroupPanelPartInitParameters) => P;
	/** Svelte context made available to the mounted tree (e.g. the app). */
	context?: Map<unknown, unknown>;
	className?: string;
	/** Rendered when loading fails. */
	onError?: (error: unknown) => void;
}

export async function resolveComponent<P extends Record<string, unknown>>(
	loader: ComponentLoader<P>
): Promise<Component<P>> {
	const loaded = await loader();
	return typeof loaded === 'object' && loaded !== null && 'default' in loaded ? loaded.default : loaded;
}

export class SvelteContentRenderer<P extends Record<string, unknown>> implements IContentRenderer {
	readonly element: HTMLElement;
	#instance: ReturnType<typeof mount> | undefined;
	#props: P | undefined;
	#disposed = false;

	constructor(private readonly options: SvelteRendererOptions<P>) {
		this.element = document.createElement('div');
		this.element.className = `cc-dock-content ${options.className ?? ''}`.trim();
	}

	init(parameters: GroupPanelPartInitParameters): void {
		const props = $state(this.options.props(parameters));
		this.#props = props;
		resolveComponent(() => this.options.component(parameters))
			.then((component) => {
				if (this.#disposed) return;
				this.#instance = mount(component, {
					target: this.element,
					props,
					context: this.options.context
				});
			})
			.catch((error: unknown) => {
				this.element.textContent = 'This view failed to load.';
				this.element.classList.add('cc-dock-content--error');
				this.options.onError?.(error);
			});
	}

	update(event: PanelUpdateEvent<Parameters>): void {
		if (this.#props && 'params' in this.#props) {
			(this.#props as Record<string, unknown>).params = {
				...((this.#props as Record<string, unknown>).params as object),
				...event.params
			};
		}
	}

	dispose(): void {
		this.#disposed = true;
		if (this.#instance) {
			void unmount(this.#instance);
			this.#instance = undefined;
		}
	}
}

// Svelte's `mount` constrains props to Record<string, any>; component Props interfaces satisfy it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface SvelteTabRendererOptions<P extends Record<string, any>> {
	component: Component<P>;
	props: (init: TabPartInitParameters) => P;
	context?: Map<unknown, unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class SvelteTabRenderer<P extends Record<string, any>> implements ITabRenderer {
	readonly element: HTMLElement;
	#instance: ReturnType<typeof mount> | undefined;

	constructor(private readonly options: SvelteTabRendererOptions<P>) {
		this.element = document.createElement('div');
		this.element.className = 'cc-dock-tab';
	}

	init(parameters: TabPartInitParameters): void {
		const props = $state(this.options.props(parameters));
		this.#instance = mount(this.options.component, {
			target: this.element,
			props,
			context: this.options.context
		});
	}

	dispose(): void {
		if (this.#instance) {
			void unmount(this.#instance);
			this.#instance = undefined;
		}
	}
}
