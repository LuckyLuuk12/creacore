import { t } from '#lib/i18n/index.ts';
import { columnName, numberOf } from './csv';
import type { TableModel } from './table-model.svelte';

export interface ChartData {
	labels: string[];
	series: { name: string; values: (number | undefined)[] }[];
	/** Numeric columns or rows that did not fit. */
	leftOut: string | undefined;
}

export const MAX_SERIES = 5;
const MAX_POINTS = 2000;

/**
 * What the selection plots: every column that holds numbers is a series,
 * and the first other column names the points. One selected cell means the
 * whole table.
 */
export function chartData(model: TableModel): ChartData {
	const { top, bottom, left, right } = model.range;
	const single = top === bottom && left === right;
	const all = single || top === bottom ? model.visible : model.visible.slice(top, bottom + 1);
	const rows = all.slice(0, MAX_POINTS);
	const columns = Array.from({ length: model.columns }, (_, i) => i).filter((c) => single || (c >= left && c <= right));
	const numeric = columns.filter((c) => {
		const cells = rows.map((r) => model.cell(r, c)).filter((v) => v.trim());
		return cells.length > 0 && cells.filter((v) => numberOf(v) !== undefined).length >= cells.length * 0.8;
	});
	// A column of names may lie left of the selection.
	const others = [...columns.filter((c) => !numeric.includes(c)), ...(numeric.includes(0) || columns.includes(0) ? [] : [0])];
	const label = others[0];
	const plotted = numeric.slice(0, MAX_SERIES);
	const left_ = [numeric.length > plotted.length ? t(`${numeric.length - plotted.length} more columns`) : '', all.length > rows.length ? t(`${all.length - rows.length} more rows`) : ''].filter(Boolean).join(t(' and '));
	return {
		labels: rows.map((r) => (label === undefined ? String(r + 1) : model.cell(r, label))),
		series: plotted.map((c) => ({ name: model.titles[c]?.trim() || `Column ${columnName(c)}`, values: rows.map((r) => numberOf(model.cell(r, c))) })),
		leftOut: left_ || undefined
	};
}

/** Round axis steps that cover `min` to `max`, zero included when `zero`. */
export function axis(min: number, max: number, zero: boolean, count = 5): number[] {
	let low = zero ? Math.min(0, min) : min;
	let high = zero ? Math.max(0, max) : max;
	if (low === high) {
		low -= Math.abs(low) || 1;
		high += Math.abs(high) || 1;
	}
	const raw = (high - low) / count;
	const power = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= raw * 0.999)!;
	const ticks: number[] = [];
	for (let i = Math.floor(low / step + 1e-9); i <= Math.ceil(high / step - 1e-9); i++) ticks.push(Number((i * step).toPrecision(12)));
	return ticks;
}
