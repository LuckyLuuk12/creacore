import { describe, expect, it } from 'vitest';
import { MemoryStateStorage } from '../persistence/state-storage';
import { CustomizationService, type CustomizableItem } from './customization-service';

function setup() {
	const service = new CustomizationService(new MemoryStateStorage());
	service.registerZone({ id: 'bar.start', label: 'Start', group: 'bar' });
	service.registerZone({ id: 'bar.end', label: 'End', group: 'bar' });
	const items: CustomizableItem[] = [
		{ id: 'a', label: 'A', zone: 'bar.start' },
		{ id: 'b', label: 'B', zone: 'bar.end' },
		{ id: 'c', label: 'C', zone: 'bar.end' },
		{ id: 'd', label: 'D', zone: 'bar.end', locked: true }
	];
	const ids = () => service.arrange('bar', items).map((z) => ({ zone: z.zone.id, visible: z.visible.map((i) => i.id), hidden: z.hidden.map((i) => i.id) }));
	return { service, ids };
}

describe('CustomizationService', () => {
	it('adds, sizes, moves and removes spaces', () => {
		const { service, ids } = setup();
		const bar = () => service.arrange('bar', [{ id: 'a', label: 'A', zone: 'bar.start' }, { id: 'b', label: 'B', zone: 'bar.start' }, ...service.spacesOf('bar')])[0]!.visible;
		ids();
		bar();
		const id = service.addSpace('bar.start', 'b')!;
		expect(bar().map((i) => i.id)).toEqual(['a', id, 'b']);
		service.changeSpace(id, { size: 5000, line: true });
		expect(bar()[1]!.space).toEqual({ size: 600, line: true });
		service.moveBy(id, 'bar.start', 1);
		expect(bar().map((i) => i.id)).toEqual(['a', 'b', id]);
		service.removeSpace(id);
		expect(bar().map((i) => i.id)).toEqual(['a', 'b']);
		service.addSpace('bar.start');
		service.reset('bar');
		expect(service.spacesOf('bar')).toEqual([]);
	});

	it('shows a space of its own only between buttons', () => {
		const { service } = setup();
		let unused: string | undefined;
		const bar = () =>
			service
				.arrange('bar', [{ id: 'a', label: 'A', zone: 'bar.start' }, service.builtinSpace('space.x', 'bar', 'bar.start', 16), { id: 'm', label: 'M', zone: 'bar.start', unused }, ...service.spacesOf('bar')])[0]!
				.visible.map((i) => (i.space ? `${i.id} ${i.space.size}` : i.id));
		expect(bar()).toEqual(['a', 'space.x 16', 'm']);
		unused = 'not here';
		expect(bar()).toEqual(['a']);
		unused = undefined;
		service.changeSpace('space.x', { size: 40 });
		expect(bar()).toEqual(['a', 'space.x 40', 'm']);
		service.removeSpace('space.x');
		expect(bar()).toEqual(['a', 'm']);
		service.reset('bar');
		expect(bar()).toEqual(['a', 'space.x 16', 'm']);
	});

	it('leaves out what has no use now, but keeps its place', () => {
		const { service } = setup();
		let unused: string | undefined = 'no media here';
		const bar = () => service.arrange('bar', ['a', 'm', 'b'].map((id) => ({ id, label: id, zone: 'bar.start', unused: id === 'm' ? unused : undefined })))[0]!;
		expect(bar().visible.map((i) => i.id)).toEqual(['a', 'b']);
		expect(bar().unused.map((i) => i.id)).toEqual(['m']);
		service.moveBy('b', 'bar.start', -1);
		expect(bar().visible.map((i) => i.id)).toEqual(['b', 'a']);
		service.setAlways('m', true);
		expect(bar().visible.map((i) => i.id)).toContain('m');
		service.setAlways('m', false);
		unused = undefined;
		expect(bar().visible).toHaveLength(3);
	});

	it('keeps the place of items that are not there now', () => {
		const { service } = setup();
		const bar = (...ids: string[]) => service.arrange('bar', ids.map((id) => ({ id, label: id, zone: 'bar.start' })))[0]!.visible.map((i) => i.id);
		bar('a', 'x', 'b');
		service.move('b', 'bar.start', 'a');
		expect(bar('a', 'x', 'b')).toEqual(['b', 'a', 'x']);
		bar('a', 'b');
		service.move('a', 'bar.start', 'b');
		expect(bar('a', 'x', 'b')).toEqual(['a', 'b', 'x']);
	});

	it('uses default zones and order', () => {
		const { ids } = setup();
		expect(ids()).toEqual([
			{ zone: 'bar.start', visible: ['a'], hidden: [] },
			{ zone: 'bar.end', visible: ['b', 'c', 'd'], hidden: [] }
		]);
	});

	it('reorders within a zone and moves between zones', () => {
		const { service, ids } = setup();
		ids();
		service.move('c', 'bar.end', 'b');
		expect(ids()[1]!.visible).toEqual(['c', 'b', 'd']);
		service.move('b', 'bar.start');
		expect(ids()).toEqual([
			{ zone: 'bar.start', visible: ['a', 'b'], hidden: [] },
			{ zone: 'bar.end', visible: ['c', 'd'], hidden: [] }
		]);
		service.moveBy('b', 'bar.start', -1);
		expect(ids()[0]!.visible).toEqual(['b', 'a']);
	});

	it('hides and shows items, but never locked ones', () => {
		const { service, ids } = setup();
		service.setHidden('b', true);
		service.setHidden('d', true);
		expect(ids()[1]).toEqual({ zone: 'bar.end', visible: ['c', 'd'], hidden: ['b'] });
		service.setHidden('b', false);
		expect(ids()[1]!.visible).toEqual(['b', 'c', 'd']);
	});

	it('resets a container and persists changes', async () => {
		const storage = new MemoryStateStorage();
		const first = new CustomizationService(storage);
		first.registerZone({ id: 'bar.end', label: 'End', group: 'bar' });
		const items = [
			{ id: 'x', label: 'X', zone: 'bar.end' },
			{ id: 'y', label: 'Y', zone: 'bar.end' }
		];
		first.arrange('bar', items);
		first.move('y', 'bar.end', 'x');
		first.setHidden('x', true);
		await first.flush();

		const second = new CustomizationService(storage);
		await second.load();
		second.registerZone({ id: 'bar.end', label: 'End', group: 'bar' });
		const arranged = second.arrange('bar', items)[0]!;
		expect(arranged.visible.map((i) => i.id)).toEqual(['y']);
		expect(arranged.hidden.map((i) => i.id)).toEqual(['x']);
		expect(second.isCustomized('bar')).toBe(true);
		second.reset('bar');
		expect(second.arrange('bar', items)[0]!.visible.map((i) => i.id)).toEqual(['x', 'y']);
	});

	it('hides items hidden by default until the user shows them', () => {
		const service = new CustomizationService(new MemoryStateStorage());
		service.registerZone({ id: 'bar.end', label: 'End', group: 'bar' });
		const items = [
			{ id: 'x', label: 'X', zone: 'bar.end' },
			{ id: 'y', label: 'Y', zone: 'bar.end', hiddenByDefault: true }
		];
		const visible = () => service.arrange('bar', items)[0]!.visible.map((i) => i.id);
		expect(visible()).toEqual(['x']);
		expect(service.isCustomized('bar')).toBe(false);
		service.setHidden('y', false);
		expect(visible()).toEqual(['x', 'y']);
		service.setHidden('y', true);
		expect(visible()).toEqual(['x']);
		service.setHidden('y', false);
		service.reset('bar');
		expect(visible()).toEqual(['x']);
	});

	it('hides controls of a hideable group and resets them', () => {
		const service = new CustomizationService(new MemoryStateStorage());
		const fill = service.registerHideable('tools', { id: 'tool.fill', label: 'Fill' });
		// A second editor mounts the same control; the list shows it once.
		const fillAgain = service.registerHideable('tools', { id: 'tool.fill', label: 'Fill' });
		service.registerHideable('tools', { id: 'tool.text', label: 'Text' });
		service.registerHideable('tools', { id: 'tool.pan', label: 'Pan', hiddenByDefault: true });
		expect(service.isHidden('tool.other', true)).toBe(true);
		service.setHidden('tool.fill', true);
		expect(service.hideablesOf('tools')).toEqual([
			{ id: 'tool.fill', label: 'Fill', hidden: true },
			{ id: 'tool.text', label: 'Text', hidden: false },
			{ id: 'tool.pan', label: 'Pan', hidden: true }
		]);
		expect(service.hideablesCustomized('tools')).toBe(true);
		fill.dispose();
		expect(service.hideablesOf('tools').map((i) => i.id)).toContain('tool.fill');
		fillAgain.dispose();
		// Unmounted controls leave the list but keep their state, and Reset still covers them.
		expect(service.hideablesOf('tools').map((i) => i.id)).toEqual(['tool.text', 'tool.pan']);
		expect(service.isHidden('tool.fill')).toBe(true);
		service.resetHideables('tools');
		expect(service.isHidden('tool.fill')).toBe(false);
		expect(service.isHidden('tool.pan')).toBe(true);
		expect(service.hideablesCustomized('tools')).toBe(false);
	});
});
