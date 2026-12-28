import { StateEffect, StateField, Transaction, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from '@codemirror/view';
import type { Presence } from './presence.svelte';

type Cursor = ReturnType<Presence['cursors']>[number];

class CursorWidget extends WidgetType {
	constructor(
		readonly name: string,
		readonly colour: string
	) {
		super();
	}
	override eq(other: CursorWidget) {
		return other.name === this.name && other.colour === this.colour;
	}
	toDOM() {
		const caret = document.createElement('span');
		caret.className = 'cm-live-caret';
		caret.style.setProperty('--live', this.colour);
		const label = document.createElement('span');
		label.textContent = this.name;
		caret.append(label);
		return caret;
	}
	override ignoreEvent() {
		return true;
	}
}

const setCursors = StateEffect.define<Cursor[]>();

const field = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, tr) {
		value = value.map(tr.changes);
		for (const effect of tr.effects) {
			if (!effect.is(setCursors)) continue;
			const most = tr.state.doc.length;
			value = Decoration.set(
				effect.value.flatMap((c) => {
					const head = Math.min(c.head, most);
					const [from, to] = [Math.min(c.anchor, head), Math.min(Math.max(c.anchor, head), most)];
					const caret = Decoration.widget({ widget: new CursorWidget(c.name, c.colour), side: 1 }).range(head);
					return from < to ? [Decoration.mark({ attributes: { style: `background: color-mix(in srgb, ${c.colour} 28%, transparent)` } }).range(from, to), caret] : [caret];
				}),
				true
			);
		}
		return value;
	},
	provide: (f) => EditorView.decorations.from(f)
});

const theme = EditorView.baseTheme({
	'.cm-live-caret': { position: 'relative', borderLeft: '2px solid var(--live)', marginLeft: '-1px', marginRight: '-1px' },
	'.cm-live-caret > span': {
		position: 'absolute',
		bottom: '100%',
		left: '-2px',
		padding: '0 5px',
		borderRadius: '4px 4px 4px 0',
		background: 'var(--live)',
		color: '#fff',
		font: '11px/1.5 var(--cc-font-family, sans-serif)',
		whiteSpace: 'nowrap',
		pointerEvents: 'none',
		zIndex: '5'
	},
	// There is no room above the first line.
	'.cm-line:first-child .cm-live-caret > span': { bottom: 'auto', top: '100%', borderRadius: '0 4px 4px 4px' }
});

/** Shows where the others are in a file, and tells them where this person is. */
export function cursorExtension(presence: Presence, doc: () => string, shown: () => boolean): Extension {
	return [
		field,
		theme,
		ViewPlugin.define((view) => {
			let waiting = false;
			let alive = true;
			let last: number | undefined;
			const refresh = () => {
				if (waiting) return;
				waiting = true;
				// Not in the middle of another update of the editor.
				queueMicrotask(() => {
					waiting = false;
					if (!alive) return;
					const cursors = presence.cursors(doc());
					const led = cursors.find((c) => c.id === presence.following);
					const effects: StateEffect<unknown>[] = [setCursors.of(shown() ? cursors : [])];
					if (led && led.head !== last) effects.push(EditorView.scrollIntoView(Math.min(led.head, view.state.doc.length), { y: 'center' }));
					last = led?.head;
					view.dispatch({ effects });
				});
			};
			const stop = presence.listen(refresh);
			refresh();
			return {
				update(update) {
					const own = update.transactions.some((tr) => tr.docChanged && !tr.annotation(Transaction.remote));
					if (own && presence.following) presence.follow(undefined);
					if (!update.view.hasFocus || !(update.selectionSet || update.docChanged || update.focusChanged)) return;
					const { anchor, head } = update.state.selection.main;
					presence.mine({ doc: doc(), anchor, head });
				},
				destroy() {
					alive = false;
					stop();
				}
			};
		})
	];
}
