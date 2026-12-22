import { describe, expect, it } from 'vitest';
import { addCards, align, changeCard, cloneCards, curveOf, facingSide, freePlace, groupAround, moveCards, parseBoard, readingOrder, remove, renameFile, resizeRect, setColor, snapMove, withGroupContents, writeBoard, type Board, type Card } from './canvas';

/** As Obsidian saves it. */
const OBSIDIAN = `{
	"nodes":[
		{"id":"g1","type":"group","x":-300,"y":-460,"width":610,"height":200,"label":"Plan"},
		{"id":"a","type":"text","text":"# Hello\\n[[Note]]","x":-280,"y":-440,"width":250,"height":60,"color":"4"},
		{"id":"b","type":"file","file":"pics/cat.png","x":0,"y":-440,"width":290,"height":140},
		{"id":"c","type":"whiteboard-thing","x":0,"y":0,"width":10,"height":10,"extra":{"deep":[1,2]}}
	],
	"edges":[
		{"id":"e","fromNode":"a","fromSide":"right","toNode":"b","toSide":"left","label":"to"}
	]
}`;
const card = (id: string, x: number, y: number, width = 100, height = 100, more: Partial<Card> = {}): Card => ({ id, type: 'text', text: '', x, y, width, height, ...more });
const board = (...nodes: Card[]): Board => ({ nodes, edges: [] });
const set = (...ids: string[]) => new Set(ids);

describe('format', () => {
	it('saves an Obsidian board unchanged, unknown cards and fields included', () => {
		expect(writeBoard(parseBoard(OBSIDIAN))).toBe(OBSIDIAN);
		const more = '{\n\t"nodes":[],\n\t"edges":[],\n\t"metadata":{"version":"1.0"}\n}';
		expect(writeBoard(parseBoard(more))).toBe(more);
	});
	it('gives cards and lines that share an id their own', () => {
		const card = { id: 'a', type: 'text', x: 0, y: 0, width: 1, height: 1 };
		const board = parseBoard(JSON.stringify({ nodes: [card, card], edges: [{ fromNode: 'a', toNode: 'a' }, { fromNode: 'a', toNode: 'a' }] }));
		expect(board.nodes[0]!.id).toBe('a');
		expect(new Set([...board.nodes, ...board.edges].map((i) => i.id)).size).toBe(4);
	});

	it('reads empty files and refuses others', () => {
		expect(parseBoard('')).toEqual({ nodes: [], edges: [] });
		expect(parseBoard('{}')).toEqual({ nodes: [], edges: [] });
		expect(() => parseBoard('[1]')).toThrow();
		expect(() => parseBoard('{"nodes":[{"id":"a"}]}')).toThrow();
	});
});

describe('geometry', () => {
	it('draws lines from the sides named, or those that face each other', () => {
		const cards = new Map([card('a', 0, 0), card('b', 300, 0)].map((c) => [c.id, c]));
		const curve = curveOf({ id: 'e', fromNode: 'a', toNode: 'b' }, cards)!;
		expect([curve.from, curve.to]).toEqual([{ x: 100, y: 50 }, { x: 300, y: 50 }]);
		expect(curveOf({ id: 'e', fromNode: 'a', toNode: 'b', fromSide: 'top' }, cards)!.from).toEqual({ x: 50, y: 0 });
		expect(curveOf({ id: 'e', fromNode: 'a', toNode: 'gone' }, cards)).toBeUndefined();
		expect(facingSide(card('a', 0, 0), { x: 50, y: 400 })).toBe('bottom');
	});
	it('snaps to cards nearby, then to the grid', () => {
		const near = snapMove(card('a', 104, 333), [card('b', 100, 0)], 6);
		expect([near.dx, near.dy, near.guides.length]).toEqual([-4, 7, 1]);
		expect(snapMove(card('a', 109, 0), [], 6)).toEqual({ dx: -9, dy: 0, guides: [] });
	});
	it('resizes from each side and keeps a ratio', () => {
		const r = { x: 0, y: 0, width: 200, height: 100 };
		expect(resizeRect(r, 'nw', 50, 20)).toEqual({ x: 50, y: 20, width: 150, height: 80 });
		expect(resizeRect(r, 'w', 500, 0)).toEqual({ x: 160, y: 0, width: 40, height: 100 });
		expect(resizeRect(r, 'se', 100, 0, 2)).toEqual({ x: 0, y: 0, width: 300, height: 150 });
		expect(resizeRect(r, 'nw', -100, 0, 2)).toEqual({ x: -100, y: -50, width: 300, height: 150 });
	});
	it('finds a free place', () => {
		expect(freePlace(board(card('a', 0, 0)), { width: 50, height: 50 }, { x: 0, y: 0 })).toEqual({ x: 140, y: 0 });
	});
});

describe('changes', () => {
	const parsed = parseBoard(OBSIDIAN);
	it('move what lies in a group along with it', () => {
		const ids = withGroupContents(parsed, ['g1']);
		expect([...ids]).toEqual(['g1', 'a', 'b']);
		expect(moveCards(parsed, ids, 10, 5).nodes.map((n) => n.x)).toEqual([-290, -270, 10, 0]);
	});
	it('remove lines with their cards', () => {
		expect(remove(parsed, set('b'))).toMatchObject({ nodes: [{ id: 'g1' }, { id: 'a' }, { id: 'c' }], edges: [] });
		expect(remove(parsed, set('e')).nodes).toHaveLength(4);
	});
	it('colour, copy, add and change', () => {
		expect('color' in setColor(parsed, set('a'), undefined).nodes[1]!).toBe(false);
		expect(setColor(parsed, set('e'), '2').edges[0]!.color).toBe('2');
		const copy = cloneCards(parsed.nodes.slice(1, 3), parsed.edges, 20, 20);
		expect(copy.lines[0]).toMatchObject({ fromNode: copy.cards[0]!.id, toNode: copy.cards[1]!.id, label: 'to' });
		expect(copy.cards[0]!.id).not.toBe('a');
		expect(addCards(parsed, [groupAround([card('x', 0, 0)], 'G')!, card('n', 0, 0)]).nodes.map((n) => n.type)).toEqual(['group', 'group', 'text', 'file', 'whiteboard-thing', 'text']);
		expect(changeCard(parsed, 'a', { text: 'x' }).nodes[1]!.text).toBe('x');
	});
	it('align and spread', () => {
		const b = board(card('a', 0, 0), card('b', 50, 300), card('c', 500, 120));
		const all = set('a', 'b', 'c');
		expect(align(b, all, 'left').nodes.map((n) => n.x)).toEqual([0, 0, 0]);
		expect(align(b, all, 'bottom').nodes.map((n) => n.y)).toEqual([300, 300, 300]);
		expect(align(b, all, 'spread-x').nodes.map((n) => n.x)).toEqual([0, 250, 500]);
	});
	it('follow renamed files and folders', () => {
		expect(renameFile(parsed, 'pics', 'img').nodes[2]!.file).toBe('img/cat.png');
		expect(renameFile(parsed, 'pic', 'img')).toBe(parsed);
	});
	it('read rows left to right', () => {
		expect(readingOrder([card('d', 0, 200), card('b', 200, 20), card('a', 0, 0), card('c', 400, -10)]).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
	});
});
