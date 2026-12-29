import { describe, expect, it } from 'vitest';
import { molang, sampleChannel } from './animation';
import { readBbmodel, writeBbmodel } from './bbmodel';
import { readBedrock, writeBedrock } from './bedrock';
import { detectModel } from './detect';
import { readJava, resolveJava, writeJava } from './java';
import type { Cube } from './types';
import { boxUv } from './uv';
import { stringify } from './json';

const BBMODEL = {
	meta: { format_version: '4.10', model_format: 'free', box_uv: false },
	name: 'crate',
	resolution: { width: 16, height: 16 },
	custom: { kept: true },
	elements: [
		{
			name: 'body',
			type: 'cube',
			uuid: 'c1',
			from: [0, 0, 0],
			to: [16, 8, 16],
			origin: [8, 0, 8],
			rotation: [0, 45, 0],
			faces: { north: { uv: [0, 0, 16, 8], texture: 0 }, up: { uv: [0, 0, 16, 16], texture: null }, south: { uv: [0, 0, 16, 8], texture: false } }
		},
		{ name: 'spot', type: 'locator', uuid: 'l1', position: [1, 2, 3] }
	],
	outliner: [{ name: 'root', uuid: 'g1', origin: [8, 0, 8], children: ['c1', { name: 'inner', uuid: 'g2', origin: [0, 0, 0], children: ['l1'] }] }],
	textures: [{ name: 'crate.png', uuid: 't1', source: 'data:image/png;base64,AAAA', width: 16, height: 16 }],
	animations: [
		{
			uuid: 'a1',
			name: 'spin',
			loop: 'loop',
			length: 2,
			animators: {
				g1: {
					name: 'root',
					type: 'bone',
					keyframes: [
						{ channel: 'rotation', time: 0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
						{ channel: 'rotation', time: 2, interpolation: 'linear', data_points: [{ x: 0, y: '360', z: 0 }] }
					]
				}
			}
		}
	]
};

describe('bbmodel', () => {
	it('reads elements, groups, textures and animations', () => {
		const data = readBbmodel(JSON.stringify(BBMODEL));
		expect(data.root).toEqual(['g1']);
		expect(data.groups.g1!.children).toEqual(['c1', 'g2']);
		const cube = data.elements.c1 as Cube;
		expect(cube.faces.north!.texture).toBe('t1');
		expect(cube.faces.up!.disabled).toBe(true);
		expect(cube.faces.south!.texture).toBeNull();
		expect(data.elements.l1!.kind).toBe('marker');
		expect(data.animations[0]!.bones.g1).toHaveLength(2);
	});

	it('writes back what it read', () => {
		const data = readBbmodel(JSON.stringify(BBMODEL));
		const out = JSON.parse(writeBbmodel(data));
		expect(out.custom).toEqual({ kept: true });
		expect(out.elements[0].faces.north.texture).toBe(0);
		expect(out.elements[0].faces.up.texture).toBeNull();
		expect(out.elements[0].faces.south.texture).toBe(false);
		expect(out.outliner[0].children[1].children).toEqual(['l1']);
		expect(out.elements[1].position).toEqual([1, 2, 3]);
		expect(out.animations).toEqual(BBMODEL.animations);
		// Missing faces are written as hidden ones; after that, saving is stable.
		const again = writeBbmodel(readBbmodel(JSON.stringify(out)));
		expect(JSON.parse(again)).toEqual(out);
	});

	it('reads groups listed apart from the outliner', () => {
		const json = { ...BBMODEL, groups: [{ uuid: 'g1', name: 'listed', origin: [1, 2, 3] }], outliner: [{ uuid: 'g1', isOpen: true, children: ['c1'] }] };
		const data = readBbmodel(JSON.stringify(json));
		expect(data.groups.g1!.name).toBe('listed');
		const out = JSON.parse(writeBbmodel(data));
		expect(out.groups[0].name).toBe('listed');
		expect(out.outliner[0]).toEqual({ uuid: 'g1', isOpen: true, children: ['c1'] });
	});
});

describe('java', () => {
	it('builds cube_all models from the built-in parent', async () => {
		const own = { parent: 'minecraft:block/cube_all', textures: { all: 'block/stone' } };
		const resolved = await resolveJava(own, async () => undefined);
		const data = readJava(resolved, own);
		const cubes = Object.values(data.elements) as Cube[];
		expect(cubes).toHaveLength(1);
		const stone = data.textures.find((t) => t.resource === 'block/stone')!;
		expect(cubes[0]!.faces.up!.texture).toBe(stone.uuid);
		expect(cubes[0]!.faces.north!.uv).toEqual([0, 0, 16, 16]);
		// Unchanged inherited elements stay with the parent.
		const out = JSON.parse(writeJava(data).text);
		expect(out.elements).toBeUndefined();
		expect(out.parent).toBe('minecraft:block/cube_all');
		expect(out.textures.all).toBe('block/stone');
	});

	it('writes edited parent cubes with only its own textures', async () => {
		const own = { parent: 'block/cube_all', textures: { all: 'block/stone' } };
		const data = readJava(await resolveJava(own, async () => undefined), own);
		data.extra = { ...data.extra, __inheritedElements: false };
		const { text } = writeJava(data);
		const out = JSON.parse(text);
		expect(out.textures).toEqual({ all: 'block/stone' });
		expect(out.elements[0].faces.up.texture).toBe('#all');
		expect(text).toContain('"from": [0, 0, 0]');
	});

	it('round-trips elements, rotation and groups', async () => {
		const own = {
			textures: { side: 'block/oak_planks', particle: '#side' },
			elements: [{ name: 'slab', from: [0, 0, 0], to: [16, 8, 16], rotation: { angle: 22.5, axis: 'y', origin: [8, 8, 8] }, faces: { north: { uv: [0, 8, 16, 16], texture: '#side', cullface: 'north' } } }],
			groups: [{ name: 'g', origin: [8, 8, 8], color: 0, children: [0] }],
			display: { gui: { rotation: [30, 225, 0] } }
		};
		const data = readJava(await resolveJava(own, async () => undefined), own);
		const cube = Object.values(data.elements)[0] as Cube;
		expect(cube.rotation).toEqual([0, 22.5, 0]);
		expect(Object.values(data.groups)[0]!.children).toEqual([cube.uuid]);
		const { text, warnings } = writeJava(data);
		const out = JSON.parse(text);
		expect(warnings).toEqual([]);
		expect(out.elements[0].rotation).toEqual({ angle: 22.5, axis: 'y', origin: [8, 8, 8] });
		expect(out.elements[0].faces.north).toEqual({ uv: [0, 8, 16, 16], texture: '#side', cullface: 'north' });
		expect(out.textures).toEqual({ side: 'block/oak_planks', particle: '#side' });
		expect(out.groups).toEqual([{ name: 'g', origin: [8, 8, 8], color: 0, children: [0] }]);
		expect(out.display).toEqual(own.display);
	});

	it('warns about what Java models cannot hold', async () => {
		const own = { elements: [{ from: [0, 0, 0], to: [1, 1, 1], faces: {} }] };
		const data = readJava(await resolveJava(own, async () => undefined), own);
		(Object.values(data.elements)[0] as Cube).rotation = [10, 30, 0];
		expect(writeJava(data).warnings.length).toBe(2);
	});
});

describe('bedrock', () => {
	const geo = {
		format_version: '1.12.0',
		'minecraft:geometry': [
			{
				description: { identifier: 'geometry.pig', texture_width: 64, texture_height: 32, visible_bounds_width: 2 },
				bones: [
					{ name: 'body', pivot: [0, 13, 2], rotation: [90, 0, 0], cubes: [{ origin: [-5, 7, -5], size: [10, 16, 8], uv: [28, 8] }] },
					{ name: 'head', parent: 'body', pivot: [0, 12, -6], cubes: [{ origin: [-4, 8, -14], size: [8, 8, 8], uv: [0, 0], mirror: true }] }
				]
			}
		]
	};

	it('mirrors X like Blockbench and nests bones', () => {
		const data = readBedrock(geo);
		const body = Object.values(data.groups).find((g) => g.name === 'body')!;
		expect(body.origin).toEqual([-0, 13, 2]);
		expect(body.rotation).toEqual([-90, -0, 0]);
		const head = Object.values(data.groups).find((g) => g.name === 'head')!;
		expect(body.children).toContain(head.uuid);
		const cube = data.elements[body.children[0]!] as Cube;
		expect(cube.from).toEqual([-5, 7, -5]);
		expect(cube.to).toEqual([5, 23, 3]);
		expect(data.resolution).toEqual({ width: 64, height: 32 });
	});

	it('writes the same geometry back', () => {
		const out = JSON.parse(writeBedrock(readBedrock(geo)).text);
		const g = out['minecraft:geometry'][0];
		expect(g.description).toEqual(geo['minecraft:geometry'][0]!.description);
		expect(g.bones).toEqual(geo['minecraft:geometry'][0]!.bones);
	});
});

describe('uv and detection', () => {
	it('lays out box UV like Minecraft entities', () => {
		const uv = boxUv({ from: [0, 0, 0], to: [8, 8, 8], uvOffset: [0, 0], mirrorUv: false });
		expect(uv.north).toEqual([8, 8, 16, 16]);
		expect(uv.east).toEqual([0, 8, 8, 16]);
		expect(uv.up).toEqual([16, 8, 8, 0]);
		expect(uv.down).toEqual([24, 0, 16, 8]);
	});

	it('tells models from other JSON', () => {
		expect(detectModel(JSON.stringify(BBMODEL))).toBe('bbmodel');
		expect(detectModel('{"parent":"block/cube_all","textures":{"all":"block/stone"}}')).toBe('java');
		expect(detectModel('{"format_version":"1.12.0","minecraft:geometry":[{"bones":[]}]}')).toBe('bedrock');
		expect(detectModel('{"name":"x","version":"1.0.0","dependencies":{}}')).toBeUndefined();
		expect(detectModel('{"compilerOptions":{}}')).toBeUndefined();
	});
});

describe('animation', () => {
	it('evaluates Molang', () => {
		expect(molang('math.sin(q.anim_time * 90) * 10', 1)).toBeCloseTo(10);
		expect(molang('1 + 2 * 3', 0)).toBe(7);
		expect(molang('q.anim_time > 1 ? 5 : -5', 2)).toBe(5);
		expect(molang('variable.x = 3; return math.clamp(9, 0, 4);', 0)).toBe(4);
		expect(molang('nonsense(', 0)).toBe(0);
	});

	it('interpolates keyframes', () => {
		const frames = readBbmodel(JSON.stringify(BBMODEL)).animations[0]!.bones.g1!;
		expect(sampleChannel(frames, 'rotation', 1)).toEqual([0, 180, 0]);
		expect(sampleChannel(frames, 'position', 1)).toBeUndefined();
		expect(sampleChannel(frames, 'rotation', 5)).toEqual([0, 360, 0]);
	});
});

describe('json', () => {
	it('keeps short arrays on one line', () => {
		expect(stringify({ a: [1, -2.5, 3], b: ['x', 'y'], c: [{ d: 1 }] })).toBe('{\n\t"a": [1, -2.5, 3],\n\t"b": ["x", "y"],\n\t"c": [\n\t\t{\n\t\t\t"d": 1\n\t\t}\n\t]\n}');
	});
});

it('writes JSON with short arrays on one line, quickly', () => {
	expect(stringify({ a: [0, -1.5], b: ['x "y"', null], c: [], d: {}, e: [{ f: 1 }, [2]], g: undefined, h: 'a [ 1,2 ]' })).toBe(
		'{\n\t"a": [0, -1.5],\n\t"b": ["x \\"y\\"", null],\n\t"c": [],\n\t"d": {},\n\t"e": [\n\t\t{\n\t\t\t"f": 1\n\t\t},\n\t\t[2]\n\t],\n\t"h": "a [ 1,2 ]"\n}'
	);
	const start = performance.now();
	stringify({ a: [...Array(40).fill(-1), {}] });
	expect(performance.now() - start).toBeLessThan(1000);
});
