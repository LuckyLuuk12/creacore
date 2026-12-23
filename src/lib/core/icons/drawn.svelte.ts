type DrawnIcons = typeof import('./drawn-icons');

let icons = $state.raw<DrawnIcons | null>();
let asked = false;

/** The collections drawn by CreaCore, loaded when one is used: undefined until they are there. */
export function drawnIcons(): DrawnIcons | null | undefined {
	if (!asked) {
		asked = true;
		import('./drawn-icons').then(
			(loaded) => (icons = loaded),
			() => (icons = null)
		);
	}
	return icons;
}
