/** Lays out a graph with springs: linked notes pull together, close ones push apart. */

export interface GraphNode {
	id: string;
	x: number;
	y: number;
	vx: number;
	vy: number;
	links: number;
	exists: boolean;
	/** Held by the pointer. */
	held?: boolean;
}
export interface Graph {
	nodes: GraphNode[];
	edges: [GraphNode, GraphNode][];
}

export function buildGraph(links: ReadonlyMap<string, { to: string; exists: boolean }[]>, only: (file: string) => boolean, before?: Graph): Graph {
	const old = new Map(before?.nodes.map((n) => [n.id, n]));
	const nodes = new Map<string, GraphNode>();
	const node = (id: string, exists: boolean): GraphNode => {
		let n = nodes.get(id);
		if (!n) {
			// A spiral, so nothing starts on top of another.
			const i = nodes.size;
			const known = old.get(id);
			n = { id, x: known?.x ?? 14 * Math.sqrt(i) * Math.cos(i * 2.4), y: known?.y ?? 14 * Math.sqrt(i) * Math.sin(i * 2.4), vx: 0, vy: 0, links: 0, exists };
			nodes.set(id, n);
		}
		return n;
	};
	for (const file of links.keys()) if (only(file)) node(file, true);
	const edges = new Map<string, [GraphNode, GraphNode]>();
	for (const [from, list] of links) {
		if (!only(from)) continue;
		for (const { to, exists } of list) {
			if (exists && !only(to)) continue;
			const key = [from, to].sort().join('\n');
			if (from === to || edges.has(key)) continue;
			const edge: [GraphNode, GraphNode] = [node(from, true), node(to, exists)];
			edge.forEach((n) => n.links++);
			edges.set(key, edge);
		}
	}
	return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

const REACH = 160;

/** One step; `heat` goes from 1 to 0. Only near nodes push each other, so large graphs stay fast. */
export function step(graph: Graph, heat: number): void {
	const cells = new Map<string, GraphNode[]>();
	const cell = (v: number) => Math.floor(v / REACH);
	for (const n of graph.nodes) {
		const key = `${cell(n.x)},${cell(n.y)}`;
		const list = cells.get(key);
		if (list) list.push(n);
		else cells.set(key, [n]);
	}
	for (const n of graph.nodes) {
		const [cx, cy] = [cell(n.x), cell(n.y)];
		for (let i = -1; i <= 1; i++)
			for (let j = -1; j <= 1; j++)
				for (const o of cells.get(`${cx + i},${cy + j}`) ?? []) {
					if (o === n) continue;
					const [dx, dy] = [n.x - o.x || 0.1, n.y - o.y || 0.1];
					const d2 = dx * dx + dy * dy;
					if (d2 > REACH * REACH) continue;
					const push = (900 * heat) / Math.max(d2, 40);
					n.vx += (dx / Math.sqrt(d2 + 1)) * push;
					n.vy += (dy / Math.sqrt(d2 + 1)) * push;
				}
		n.vx -= n.x * 0.004 * heat;
		n.vy -= n.y * 0.004 * heat;
	}
	for (const [a, b] of graph.edges) {
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const d = Math.hypot(dx, dy) || 1;
		const pull = ((d - 60) / d) * 0.12 * heat;
		// A note with many links moves less.
		const [wa, wb] = [1 / Math.sqrt(a.links), 1 / Math.sqrt(b.links)];
		a.vx += dx * pull * wa;
		a.vy += dy * pull * wa;
		b.vx -= dx * pull * wb;
		b.vy -= dy * pull * wb;
	}
	for (const n of graph.nodes) {
		n.vx = Math.max(-40, Math.min(40, n.vx * 0.6));
		n.vy = Math.max(-40, Math.min(40, n.vy * 0.6));
		if (n.held) continue;
		n.x += n.vx;
		n.y += n.vy;
	}
}
