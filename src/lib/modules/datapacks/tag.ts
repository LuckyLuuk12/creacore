import { withSpace } from './ids';
import type { Json } from './recipe';

/** One name in a tag. */
export interface TagValue {
	id: string;
	/** The game leaves it out when it does not exist, instead of dropping the whole tag. */
	optional: boolean;
}
export function readTag(json: Json): TagValue[] {
	return (Array.isArray(json.values) ? json.values : []).flatMap((v: unknown) => {
		if (typeof v === 'string') return [{ id: v, optional: false }];
		const o = v as { id?: unknown; required?: unknown } | null;
		return o && typeof o.id === 'string' ? [{ id: o.id, optional: o.required === false }] : [];
	});
}
export function writeTag(json: Json, values: TagValue[], replace = json.replace === true): Json {
	const { replace: _r, values: _v, ...rest } = json;
	return { ...(replace && { replace: true }), ...rest, values: values.map((v) => (v.optional ? { id: v.id, required: false } : v.id)) };
}
export const sameName = (a: string, b: string): boolean => withSpace(a) === withSpace(b);
/** In order of the alphabet, with tags first. */
export const sorted = (values: TagValue[]): TagValue[] => [...values].sort((a, b) => Number(b.id.startsWith('#')) - Number(a.id.startsWith('#')) || withSpace(a.id).localeCompare(withSpace(b.id)));
