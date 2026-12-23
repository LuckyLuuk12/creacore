type MaterialIcons = typeof import('./material-icons');

let icons = $state.raw<MaterialIcons | null>();
let asked = false;

/**
 * The Material file icons. Their tables are large, so they load beside the
 * start instead of before it: undefined until they are there, null when they
 * cannot be loaded.
 */
export function materialIcons(): MaterialIcons | null | undefined {
	if (!asked) {
		asked = true;
		import('./material-icons').then(
			(loaded) => (icons = loaded),
			() => (icons = null)
		);
	}
	return icons;
}
