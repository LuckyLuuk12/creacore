/**
 * "Go back": the phone's back button or gesture, and the mouse's back button
 * on desktop. Handlers say whether they used the press; the highest priority
 * goes first and, within one priority, the latest registered. When none takes
 * it, Android leaves the app as usual.
 */
export type BackHandler = () => boolean;

/** Overlays (dialogs, menus) before the workbench, the workbench before views. */
export const BackPriority = { overlay: 30, workbench: 20, view: 10 } as const;

interface Entry {
	handler: BackHandler;
	priority: number;
	order: number;
}

const entries: Entry[] = [];
let counter = 0;

export function onBack(handler: BackHandler, priority: number = BackPriority.view): () => void {
	const entry = { handler, priority, order: counter++ };
	entries.push(entry);
	return () => {
		const index = entries.indexOf(entry);
		if (index >= 0) entries.splice(index, 1);
	};
}

/** Runs the handlers; true when one of them used the press. */
export function goBack(): boolean {
	const ordered = [...entries].sort((a, b) => b.priority - a.priority || b.order - a.order);
	for (const { handler } of ordered) {
		try {
			if (handler()) return true;
		} catch (error) {
			console.error('back handler failed', error);
		}
	}
	return false;
}

/** An open dialog or menu closes first, as Escape would close it. */
function closeOverlay(): boolean {
	const overlay = document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]');
	if (!overlay) return false;
	const target = document.activeElement ?? document.body;
	target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
	return true;
}

/**
 * Connects the triggers: Android's MainActivity calls `__creacoreBack()`, and
 * the mouse's back button anywhere in the window (a view that handles it
 * itself stops the event first).
 */
export function installBack(): () => void {
	const g = globalThis as { __creacoreBack?: () => boolean };
	g.__creacoreBack = goBack;
	const removeOverlay = onBack(closeOverlay, BackPriority.overlay);
	const onMouseUp = (event: MouseEvent) => {
		if (event.button !== 3) return;
		event.preventDefault();
		goBack();
	};
	// Without this the webview would navigate its own history on the back button.
	const onMouseDown = (event: MouseEvent) => {
		if (event.button === 3 || event.button === 4) event.preventDefault();
	};
	window.addEventListener('mouseup', onMouseUp);
	window.addEventListener('mousedown', onMouseDown);
	return () => {
		delete g.__creacoreBack;
		removeOverlay();
		window.removeEventListener('mouseup', onMouseUp);
		window.removeEventListener('mousedown', onMouseDown);
	};
}
