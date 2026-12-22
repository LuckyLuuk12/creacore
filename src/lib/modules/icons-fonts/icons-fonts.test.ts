import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readFont } from './font';
import { iconImages, iconTexts, writeIcns, writeIco } from './icon-set';

it('writes ico and icns files', () => {
	const png = new Uint8Array([1, 2, 3]);
	const ico = writeIco([{ size: 16, png }, { size: 256, png: new Uint8Array([9]) }]);
	expect([...ico.subarray(0, 6)]).toEqual([0, 0, 1, 0, 2, 0]);
	expect([ico[6], ico[22]]).toEqual([16, 0]);
	const v = new DataView(ico.buffer);
	expect([v.getUint32(14, true), v.getUint32(18, true), v.getUint32(34, true), ico[41]]).toEqual([3, 38, 41, 9]);
	const icns = writeIcns([{ type: 'ic07', png }]);
	expect(new TextDecoder().decode(icns.subarray(0, 4)) + new DataView(icns.buffer).getUint32(4)).toBe('icns19');
});

it('lists the files of each target', () => {
	const android = iconImages('android');
	expect(android).toContainEqual({ file: 'android/res/mipmap-xxxhdpi/ic_launcher_foreground.png', size: 432, shape: 'layer' });
	expect(android).toHaveLength(16);
	expect(iconTexts('android', { name: 'x', background: '#102030' })['android/res/values/ic_launcher_background.xml']).toContain('#102030');
	expect(JSON.parse(iconTexts('web', { name: 'My "App"', background: '#fff' })['web/site.webmanifest']!).name).toBe('My "App"');
});

const arial = 'C:/Windows/Fonts/arial.ttf';
it.runIf(existsSync(arial))('reads a font', async () => {
	const file = readFileSync(arial);
	const info = await readFont(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
	expect(info).toMatchObject({ family: 'Arial', style: 'Regular', axes: [] });
	expect(info.characters).toEqual(expect.arrayContaining([65, 0xe9, 0x20ac]));
	expect(info.characters!.length).toBeGreaterThan(1000);
});
const variable = 'C:/Windows/Fonts/bahnschrift.ttf';
it.runIf(existsSync(variable))('reads variable axes', async () => {
	const file = readFileSync(variable);
	const info = await readFont(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
	expect(info.axes.map((a) => a.tag)).toEqual(['wght', 'wdth']);
	expect(info.axes[0]).toMatchObject({ min: 300, default: 400, max: 700 });
});
it('stays calm with something else', async () => {
	expect(await readFont(new TextEncoder().encode('wOF2 and nothing more').buffer)).toEqual({ axes: [] });
});
