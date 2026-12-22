/** What plugins draw: a tree of plain data that CreaCore turns into its own controls. */

export interface Call {
	call: string;
}
export type Node =
	| { type: 'column' | 'row'; children: Node[] }
	| { type: 'heading' | 'text' | 'code'; text: string; subtle?: boolean }
	| { type: 'button'; text: string; primary?: boolean; disabled?: boolean; onClick?: Call }
	| { type: 'input'; label: string; value: string; placeholder?: string; lines?: number; onChange?: Call }
	| { type: 'checkbox'; label: string; checked: boolean; onChange?: Call }
	| { type: 'select'; label: string; value: string; options: { value: string; label: string }[]; onChange?: Call }
	| { type: 'list'; items: { text: string; detail?: string }[]; onClick?: Call }
	| { type: 'table'; columns: string[]; rows: string[][] }
	| { type: 'image'; bytes: Uint8Array; mime: string; alt: string }
	| { type: 'progress'; value?: number }
	| { type: 'divider' };

/** `condition && part` leaves nothing when it is false. */
const shown = (v: unknown) => v !== undefined && v !== null && v !== false;
const MOST_NODES = 5000;
const MOST_TEXT = 200_000;
/** No SVG: it is a document of its own. */
const IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];

/** Makes a known tree of whatever a plugin sent. Unknown parts are an error, so that mistakes are seen. */
export function readTree(raw: unknown): Node {
	let left = MOST_NODES;
	const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).slice(0, MOST_TEXT));
	const call = (v: unknown): Call | undefined => (v && typeof (v as Call).call === 'string' ? { call: (v as Call).call } : undefined);
	const array = (v: unknown): unknown[] => {
		if (!Array.isArray(v)) return [];
		left -= v.length;
		if (left < 0) throw new Error(`There is too much to draw: at most ${MOST_NODES} parts.`);
		return v;
	};
	const read = (value: unknown, depth: number): Node => {
		if (--left < 0) throw new Error(`There is too much to draw: at most ${MOST_NODES} parts.`);
		if (depth > 20) throw new Error('This is nested too deeply to draw.');
		if (Array.isArray(value)) return { type: 'column', children: value.filter(shown).map((v) => read(v, depth + 1)) };
		if (typeof value === 'string' || typeof value === 'number') return { type: 'text', text: text(value) };
		const n = (value ?? {}) as Record<string, unknown>;
		switch (n.type) {
			case 'column':
			case 'row':
				return { type: n.type, children: array(n.children).filter(shown).map((v) => read(v, depth + 1)) };
			case 'heading':
			case 'text':
			case 'code':
				return { type: n.type, text: text(n.text), subtle: n.subtle === true };
			case 'button':
				return { type: 'button', text: text(n.text), primary: n.primary === true, disabled: n.disabled === true, onClick: call(n.onClick) };
			case 'input':
				return { type: 'input', label: text(n.label), value: text(n.value), placeholder: text(n.placeholder), lines: Math.min(40, Math.max(1, Math.floor(Number(n.lines) || 1))), onChange: call(n.onChange) };
			case 'checkbox':
				return { type: 'checkbox', label: text(n.label), checked: n.checked === true, onChange: call(n.onChange) };
			case 'select':
				return {
					type: 'select',
					label: text(n.label),
					value: text(n.value),
					options: array(n.options).map((o) => (o && typeof o === 'object' ? { value: text((o as { value: unknown }).value), label: text((o as { label?: unknown }).label ?? (o as { value: unknown }).value) } : { value: text(o), label: text(o) })),
					onChange: call(n.onChange)
				};
			case 'list':
				return { type: 'list', items: array(n.items).map((o) => (o && typeof o === 'object' ? { text: text((o as { text: unknown }).text), detail: text((o as { detail?: unknown }).detail) } : { text: text(o) })), onClick: call(n.onClick) };
			case 'table':
				return { type: 'table', columns: array(n.columns).map(text), rows: array(n.rows).map((r) => array(r).map(text)) };
			case 'image':
				if (!(n.bytes instanceof Uint8Array) || !IMAGES.includes(String(n.mime))) throw new Error('An image needs its bytes and a type such as image/png.');
				return { type: 'image', bytes: n.bytes, mime: String(n.mime), alt: text(n.alt) };
			case 'progress':
				return { type: 'progress', value: typeof n.value === 'number' && Number.isFinite(n.value) ? Math.min(1, Math.max(0, n.value)) : undefined };
			case 'divider':
				return { type: 'divider' };
			default:
				throw new Error(`There is no part "${text(n.type)}" to draw.`);
		}
	};
	return read(raw, 0);
}
