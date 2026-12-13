import { describe, expect, it } from 'vitest';
import { stringify } from './json';
import { partReferences, readJem, readJpm, writeJem, writeJpm, type PartFile } from './optifine';
import type { Cube, Group, ModelData } from './types';

const COW = {
	credit: 'kept',
	texture: 'textures/entity/cow/cow.png',
	textureSize: [64, 32],
	shadowSize: 0.7,
	models: [
		{
			part: 'head',
			id: 'head',
			invertAxis: 'xy',
			translate: [0, -20, 8],
			attach: false,
			animations: [{ 'head.rx': 'torad(head_pitch)' }],
			boxes: [{ coordinates: [-4, 16, -14, 8, 8, 6], textureOffset: [0, 0] }],
			submodels: [
				{
					id: 'horn',
					invertAxis: 'xy',
					translate: [4, 24, -12],
					rotate: [0, 0, 15],
					boxes: [{ coordinates: [0, 0, 0, 1, 3, 1], textureOffset: [22, 0], sizeAdd: 0.25 }],
					submodels: [{ id: 'tip', invertAxis: 'xy', translate: [0, 3, 0], mirrorTexture: 'u', boxes: [{ coordinates: [0, 0, 0, 1, 1, 1], uvNorth: [1, 2, 3, 4], uvUp: [5, 6, 7, 8] }] }]
				}
			]
		},
		{ part: 'body', id: 'body', invertAxis: 'xy', translate: [0, -19, -2], rotate: [90, 0, 0], boxes: [{ coordinates: [-6, 11, -5, 12, 18, 10], textureOffset: [18, 4] }] },
		{ part: 'leg1', id: 'leg1', model: 'leg.jpm', scale: 1.5 }
	]
};

const LEG = { textureSize: [64, 32], invertAxis: 'xy', translate: [-4, -12, -7], boxes: [{ coordinates: [-6, 0, 5, 4, 12, 4], textureOffset: [0, 16] }] };

const byName = (data: ModelData, name: string) => Object.values(data.groups).find((g) => g.name === name) as Group;
const cubesOf = (data: ModelData, group: Group) => group.children.map((c) => data.elements[c]).filter((e): e is Cube => e?.kind === 'cube');
const parts = new Map<string, PartFile>([['leg.jpm', { path: '/pack/leg.jpm', json: LEG }]]);

describe('OptiFine models', () => {
	it('reads parts, submodels and boxes in Blockbench coordinates', () => {
		const data = readJem(structuredClone(COW), 'cow', parts);
		expect(data.format).toBe('optifine');
		expect(data.resolution).toEqual({ width: 64, height: 32 });
		expect(data.root.map((id) => data.groups[id]!.name)).toEqual(['head', 'body', 'leg1']);
		const head = byName(data, 'head');
		// The pivot is minus the translate; top-level boxes are absolute.
		expect(head.origin).toEqual([0, 20, -8]);
		expect(cubesOf(data, head)[0]!.from).toEqual([-4, 16, -14]);
		expect(cubesOf(data, head)[0]!.to).toEqual([4, 24, -8]);
		// A part's submodel has an absolute translate; its boxes are relative to it.
		const horn = byName(data, 'horn');
		expect(horn.origin).toEqual([4, 24, -12]);
		expect(horn.rotation).toEqual([0, 0, 15]);
		expect(cubesOf(data, horn)[0]!.from).toEqual([4, 24, -12]);
		expect(cubesOf(data, horn)[0]!.inflate).toBe(0.25);
		// Deeper submodels are relative to their parent.
		const tip = byName(data, 'tip');
		expect(tip.origin).toEqual([4, 27, -12]);
		const tipCube = cubesOf(data, tip)[0]!;
		expect(tipCube.from).toEqual([4, 27, -12]);
		expect(tipCube.boxUv).toBe(false);
		expect(tipCube.mirrorUv).toBe(true);
		expect(tipCube.faces.north!.uv).toEqual([1, 2, 3, 4]);
		expect(tipCube.faces.east).toBeUndefined();
		expect(byName(data, 'body').rotation).toEqual([90, 0, 0]);
		// The jpm part is merged in.
		const leg = byName(data, 'leg1');
		expect(leg.origin).toEqual([4, 12, 7]);
		expect(cubesOf(data, leg)[0]!.uvOffset).toEqual([0, 16]);
		expect(data.textures[0]!.resource).toBe('textures/entity/cow/cow.png');
		expect(head.extra.animations).toEqual(COW.models[0]!.animations);
		expect(partReferences(COW)).toEqual(['leg.jpm']);
	});

	it('writes the same model back, and parts from a jpm back to it', () => {
		const out = writeJem(readJem(structuredClone(COW), 'cow', parts));
		expect(out.warnings).toEqual([]);
		const json = JSON.parse(out.text);
		expect(json.credit).toBe('kept');
		expect(json.shadowSize).toBe(0.7);
		expect(json.models[0]).toEqual({ ...COW.models[0], submodels: [{ ...COW.models[0]!.submodels![0], submodels: [COW.models[0]!.submodels![0]!.submodels[0]] }] });
		expect(json.models[1]).toEqual(COW.models[1]);
		expect(json.models[2]).toEqual({ part: 'leg1', id: 'leg1', model: 'leg.jpm', scale: 1.5 });
		expect(out.files).toHaveLength(1);
		expect(out.files[0]!.path).toBe('/pack/leg.jpm');
		expect(JSON.parse(out.files[0]!.text)).toEqual(LEG);
		// A second round gives the same text.
		expect(writeJem(readJem(JSON.parse(out.text), 'cow', new Map([['leg.jpm', { path: '/pack/leg.jpm', json: JSON.parse(out.files[0]!.text) }]]))).text).toBe(out.text);
		// Inline copies carry the part's boxes themselves.
		const inline = JSON.parse(writeJem(readJem(structuredClone(COW), 'cow', parts), true).text);
		expect(inline.models[2].boxes).toEqual(LEG.boxes);
		expect(inline.models[2].model).toBeUndefined();
	});

	it('reads and writes a part model on its own', () => {
		const data = readJpm(structuredClone(LEG), 'leg');
		expect(data.modelFormat).toBe('optifine_part');
		expect(byName(data, 'leg').origin).toEqual([4, 12, 7]);
		const out = writeJpm(data);
		expect(JSON.parse(out.text)).toEqual(LEG);
		expect(out.text).toBe(stringify(JSON.parse(out.text)));
	});

	it('reports what OptiFine models cannot hold', () => {
		const data = readJem(structuredClone(COW), 'cow', parts);
		const cube = cubesOf(data, byName(data, 'body'))[0]!;
		cube.rotation = [0, 22.5, 0];
		expect(writeJem(data).warnings.join(' ')).toContain('Cube rotation');
	});
});
