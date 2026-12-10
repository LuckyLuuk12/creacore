import type { Component } from 'svelte';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';

/**
 * A bar above the code editor offering another way to open a file ("Open
 * as Blockbench Model"), shown when `matches` recognises the file. Other
 * modules add them; the first one that matches shows.
 */
export interface TextFileBar {
	id: string;
	icon?: Component;
	/** What the file looks like it is. */
	message: string;
	/** The button. */
	action: string;
	/** Lower-case extensions the bar is for; it is only tested on these. */
	extensions: string[];
	matches(path: string, text: string): boolean;
	run(path: string): unknown;
}

export const textFileBars = $state<TextFileBar[]>([]);

export function registerTextFileBar(bar: TextFileBar): Disposable {
	textFileBars.push(bar);
	return toDisposable(() => {
		const i = textFileBars.findIndex((b) => b.id === bar.id);
		if (i >= 0) textFileBars.splice(i, 1);
	});
}
