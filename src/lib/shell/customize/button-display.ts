import { getContext, setContext } from 'svelte';
import type { ButtonDisplay } from '#lib/core/customization/customization-service.ts';

/** What an IconButton asks of the customizable place it sits in. */
export interface ButtonPlace {
	/** The style the user picked, if any. */
	display(): ButtonDisplay;
	/** Short name for the button, when it is the only one there. */
	text(): string | undefined;
	/** Called by each button while it is mounted. */
	mount(): () => void;
}

const KEY = Symbol('button-place');

export function setButtonPlace(place: ButtonPlace): void {
	setContext(KEY, place);
}

export function getButtonPlace(): ButtonPlace | undefined {
	return getContext<ButtonPlace | undefined>(KEY);
}
