import { describe, expect, it } from 'vitest';
import { candidates } from './load';

describe('candidates', () => {
	it('looks where the model says, then next to it', () => {
		expect(candidates('/a/models/x.gltf', '../tex/my%20wood.png')).toEqual(['/a/tex/my wood.png', '/a/models/my wood.png', '/a/models/textures/my wood.png', '/a/textures/my wood.png']);
	});
	it('ignores folders of the computer a model was made on', () => {
		expect(candidates('/a/x.fbx', 'C:\\Users\\someone\\wood.png')[0]).toBe('/a/wood.png');
	});
	it('keeps names with a stray percent sign', () => {
		expect(candidates('/a/x.obj', '100%.png')[0]).toBe('/a/100%.png');
	});
});
