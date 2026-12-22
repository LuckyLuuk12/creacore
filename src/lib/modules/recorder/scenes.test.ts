import { describe, expect, it } from 'vitest';
import { contain, firstBox, freshName, itemAt, newSetup, readSetup, reorder, resized, snapped, unused, type Item } from './scenes';

const near = (a: object, b: object) => {
	for (const [k, v] of Object.entries(b)) expect((a as Record<string, number>)[k]).toBeCloseTo(v, 5);
};
const wide = 16 / 9;

describe('scenes of the recorder', () => {
	it('fits pictures without changing their shape', () => {
		near(contain(wide, wide), { x: 0, y: 0, w: 1, h: 1 });
		near(contain(1, wide), { x: 0.21875, y: 0, w: 0.5625, h: 1 });
		const camera = firstBox('camera', 4 / 3, wide, false);
		expect((camera.w * wide) / camera.h).toBeCloseTo(4 / 3);
		expect(camera.x + camera.w).toBeCloseTo(0.98);
		near(firstBox('camera', wide, wide, true), { x: 0, y: 0, w: 1, h: 1 });
	});

	it('finds the item in front that can be moved', () => {
		const box = { x: 0, y: 0, w: 1, h: 1 };
		const items: Item[] = [
			{ source: 'a', visible: true, locked: false, box },
			{ source: 'b', visible: true, locked: false, box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } },
			{ source: 'c', visible: true, locked: true, box },
			{ source: 'd', visible: false, locked: false, box }
		];
		expect(itemAt(items, 0.7, 0.7)?.source).toBe('b');
		expect(itemAt(items, 0.2, 0.2)?.source).toBe('a');
		expect(itemAt(items, 1.2, 0.2)).toBeUndefined();
	});

	it('snaps to edges, the middle and other boxes', () => {
		near(snapped({ x: 0.01, y: 0.26, w: 0.5, h: 0.5 }, [], 0.02, 0.02), { x: 0, y: 0.25 });
		near(snapped({ x: 0.31, y: 0.1, w: 0.1, h: 0.1 }, [{ x: 0.1, y: 0, w: 0.2, h: 0.05 }], 0.02, 0.02), { x: 0.3, y: 0.1 });
	});

	it('resizes from a corner, with or without its shape', () => {
		const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 };
		near(resized(box, 'se', 1, 0.5, false), { x: 0.2, y: 0.2, w: 0.8, h: 0.4 });
		near(resized(box, 'se', 0.5, 0.8, true), { x: 0.2, y: 0.2, w: 0.3, h: 0.6 });
		near(resized(box, 'nw', 0.4, 0.3, false), { x: 0.4, y: 0.3, w: 0.2, h: 0.1 });
		expect(resized(box, 'se', -1, -1, true).w).toBeGreaterThan(0);
	});

	it('reads saved setups and leaves out what makes no sense', () => {
		expect(readSetup(undefined)).toEqual(newSetup());
		const setup = readSetup({
			sources: [
				{ id: 's', kind: 'screen', name: 'Screen', gain: 99 },
				{ id: 's', kind: 'camera' },
				{ id: 'x', kind: 'virus' },
				{ id: 'm', kind: 'microphone', color: 'url(evil)' }
			],
			scenes: [{ id: 'one', items: [{ source: 's', box: { x: 0, y: 0, w: 1, h: 'no' } }, { source: 'gone' }, { source: 'm' }] }],
			current: 'nope'
		});
		expect(setup.sources.map((s) => [s.id, s.gain, s.color])).toEqual([['s', 12, undefined], ['m', 0, undefined]]);
		expect(setup.scenes[0]!.items).toEqual([{ source: 's', visible: true, locked: false, box: undefined, mirror: false, round: false }]);
		expect(setup.current).toBe('one');
		setup.scenes[0]!.items = [];
		expect(unused(setup).map((s) => s.id)).toEqual(['s']);
	});

	it('names and orders', () => {
		expect(freshName('Camera', [{ name: 'Camera' }, { name: 'Camera 2' }])).toBe('Camera 3');
		expect(reorder(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
	});
});
