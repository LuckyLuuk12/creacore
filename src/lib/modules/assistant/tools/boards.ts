import { addCards, contains, FILE_SIZE, freePlace, GRID, newId, parseBoard, remove, TEXT_SIZE, writeBoard, type Board, type Card, type Line } from '#lib/modules/boards/canvas.ts';
import { t } from '#lib/i18n/index.ts';
import { Access } from './access';
import { never } from './files';
import { capped, number, PATH, string, type Input, type Tool } from './tool';

const nameOf = (c: Card) => (c.text ?? c.file ?? c.url ?? c.label ?? c.type).split('\n')[0]!.slice(0, 80);
const COLORS = { red: '1', orange: '2', yellow: '3', green: '4', cyan: '5', purple: '6' };
const colorOf = (value: string | undefined) => (value === undefined ? undefined : ((COLORS as Record<string, string>)[value.toLowerCase()] ?? (/^([1-6]|#[\da-f]{6})$/i.test(value) ? value : undefined)));
const only = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

/** A board in few words: its cards by id, their places, and its lines. */
export function describeBoard(board: Board): string {
	const place = (c: Card) => `at ${Math.round(c.x)},${Math.round(c.y)} size ${Math.round(c.width)}x${Math.round(c.height)}`;
	const groups = board.nodes.filter((n) => n.type === 'group');
	const cards = board.nodes.map((c) => {
		const group = c.type !== 'group' && groups.find((g) => contains(g, c));
		return `[${c.id}] ${c.type} ${place(c)}${group ? ` in group ${group.id}` : ''}${c.color ? ` color ${c.color}` : ''}: ${c.text ?? c.file ?? c.url ?? c.label ?? ''}`;
	});
	const lines = board.edges.map((e) => `[${e.id}] ${e.fromNode} -> ${e.toNode}${e.label ? `: ${e.label}` : ''}`);
	return `Cards (${cards.length}):\n${cards.join('\n') || 'none'}\n\nLines (${lines.length}):\n${lines.join('\n') || 'none'}`;
}

/** The board changed as asked, with the changes in words. New cards are named, so that lines can go to them. */
export function changeBoard(board: Board, input: Input): { board: Board; lines: string[] } {
	const lines: string[] = [];
	const names = new Map<string, string>();
	const find = (id: string) => {
		const card = board.nodes.find((n) => n.id === (names.get(id) ?? id));
		if (!card) throw new Error(`There is no card "${id}".`);
		return card;
	};
	const removed = new Set(input.list('remove').map(String));
	for (const id of removed) {
		const [card, line] = [board.nodes.find((n) => n.id === id), board.edges.find((e) => e.id === id)];
		if (!card && !line) throw new Error(`There is no card or line "${id}".`);
		lines.push(card ? t('Remove the card "{0}"', nameOf(card)) : t('Remove a line'));
	}
	if (removed.size) board = remove(board, removed);
	for (const c of input.items('change')) {
		const card = find(c.text('id'));
		const { type } = card;
		const next = {
			...card,
			...only({ x: c.number('x'), y: c.number('y'), width: c.number('width'), height: c.number('height'), color: colorOf(c.maybe('color')) }),
			...(type === 'text' && c.has('text') ? { text: c.text('text') } : {}),
			...(type === 'group' && c.has('label') ? { label: c.text('label') } : {})
		};
		if (next.width < 40 || next.height < 40) throw new Error('A card is at least 40 wide and high.');
		lines.push(t('Change the card "{0}"', nameOf(next)));
		board = { ...board, nodes: board.nodes.map((n) => (n === card ? next : n)) };
	}
	for (const c of input.items('add')) {
		const kind = (['text', 'file', 'url', 'group'] as const).find((k) => c.has(k));
		if (!kind) throw new Error('A new card needs text, file, url or group.');
		const value = c.text(kind);
		if (kind === 'url' && !/^https?:\/\//i.test(value)) throw new Error('A link starts with https://');
		if (kind === 'file' && value.split(/[\\/]/).some((p) => p.startsWith('.') || !p)) throw new Error('This file cannot be used.');
		const size = kind === 'file' ? FILE_SIZE : TEXT_SIZE;
		const box = { width: Math.max(40, c.number('width') ?? size.width), height: Math.max(40, c.number('height') ?? size.height) };
		const [x, y] = [c.number('x'), c.number('y')];
		const place = x !== undefined && y !== undefined ? { x, y } : freePlace(board, box, { x: x ?? 0, y: y ?? 0 });
		const card: Card = { id: newId(), type: kind === 'url' ? 'link' : kind, ...place, ...box, ...(kind === 'group' ? { label: value } : { [kind]: value }), ...only({ color: colorOf(c.maybe('color')) }) };
		const name = c.maybe('name');
		if (name) names.set(name, card.id);
		// Groups lie behind the cards in them.
		board = kind === 'group' ? { ...board, nodes: [card, ...board.nodes] } : addCards(board, [card]);
		lines.push(t('Add the card "{0}"', nameOf(card)));
	}
	for (const c of input.items('connect')) {
		const [from, to] = [find(c.text('from')), find(c.text('to'))];
		const line: Line = { id: newId(), fromNode: from.id, toNode: to.id, ...only({ label: c.maybe('label') }) };
		board = { ...board, edges: [...board.edges, line] };
		lines.push(t('Connect "{0}" with "{1}"', nameOf(from), nameOf(to)));
	}
	if (!lines.length) throw new Error('There are no changes.');
	return { board, lines };
}

const isBoard = (path: string) => {
	if (!/\.canvas$/i.test(path)) throw new Error('A board is a .canvas file.');
	return path;
};
const place = { x: number('Left edge.'), y: number('Top edge; down is more.'), width: number('Width, 260 without it.'), height: number('Height, 120 without it.'), color: string('red, orange, yellow, green, cyan or purple, or #rrggbb') };

export const boardTools: Tool[] = [
	{
		name: 'read_board',
		kind: 'read',
		description: 'Reads a board (.canvas): its cards with their ids and places, and the lines between them.',
		input: { type: 'object', properties: { path: PATH }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			return capped(describeBoard(parseBoard(await access.needText(await access.path(isBoard(input.text('path')))))));
		}
	},
	{
		name: 'edit_board',
		kind: 'edit',
		description: `Changes a board (.canvas), or makes one: adds, changes, connects and removes cards. Give a new card a name to connect it in the same call. Leave ${GRID * 2} or more between cards.`,
		input: {
			type: 'object',
			properties: {
				path: PATH,
				add: {
					type: 'array',
					items: { type: 'object', properties: { name: string('Your name for it, for connect.'), text: string('A text card, in Markdown.'), file: string('A card that shows a file: its path.'), url: string('A card with a web page.'), group: string('A box around cards: its label. Give its place and size.'), ...place } }
				},
				change: { type: 'array', items: { type: 'object', properties: { id: string('Id of the card.'), text: string('New text.'), label: string('New label of a group.'), ...place }, required: ['id'] } },
				connect: { type: 'array', items: { type: 'object', properties: { from: string('Id or name of a card.'), to: string('Id or name of a card.'), label: string('Text on the line.') }, required: ['from', 'to'] } },
				remove: { type: 'array', items: string('Id of a card or line.') }
			},
			required: ['path']
		},
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const full = await access.path(isBoard(input.text('path')));
			const before = await access.text(full);
			const { board, lines } = changeBoard(parseBoard(before ?? ''), input);
			return `${await access.write(full, before, writeBoard(board), lines)}\n\n${capped(describeBoard(board))}`;
		}
	}
];
