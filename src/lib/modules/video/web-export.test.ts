import { describe, expect, it } from 'vitest';
import type { ExportGeometry } from './timeline';
import { canvasFilter, fadeFactor, wavOf } from './web-export';

const geometry = (over: Partial<ExportGeometry> = {}): ExportGeometry => ({
	cropX: 0,
	cropY: 0,
	cropW: 1,
	cropH: 1,
	width: 100,
	height: 100,
	cx: 50,
	cy: 50,
	rotation: 0,
	opacity: 1,
	flipH: false,
	flipV: false,
	brightness: 1,
	contrast: 1,
	saturation: 1,
	blur: 0,
	fadeIn: 0,
	fadeOut: 0,
	...over
});

describe('browser export', () => {
	it('fades in and out over the clip', () => {
		const g = geometry({ fadeIn: 1, fadeOut: 2 });
		expect(fadeFactor(g, 0, 10)).toBe(0);
		expect(fadeFactor(g, 0.5, 10)).toBe(0.5);
		expect(fadeFactor(g, 5, 10)).toBe(1);
		expect(fadeFactor(g, 9, 10)).toBe(0.5);
		expect(fadeFactor(undefined, 0, 10)).toBe(1);
	});

	it('turns colour effects into a canvas filter', () => {
		expect(canvasFilter(geometry())).toBe('none');
		expect(canvasFilter(geometry({ brightness: 1.5, saturation: 0, blur: 3 }))).toBe('brightness(1.5) saturate(0) blur(3px)');
	});

	it('writes 16-bit stereo WAV', () => {
		const left = new Float32Array([0, 1, -1]);
		const right = new Float32Array([0.5, 0, 2]);
		const buffer = { numberOfChannels: 2, length: 3, sampleRate: 48000, getChannelData: (c: number) => (c ? right : left) } as unknown as AudioBuffer;
		const bytes = wavOf(buffer);
		const view = new DataView(bytes.buffer);
		expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
		expect(bytes.length).toBe(44 + 3 * 2 * 2);
		expect(view.getUint32(24, true)).toBe(48000);
		expect(view.getInt16(46, true)).toBe(0x3fff);
		expect(view.getInt16(48, true)).toBe(0x7fff);
		expect(view.getInt16(52, true)).toBe(-0x8000);
		// Clipped to full scale.
		expect(view.getInt16(54, true)).toBe(0x7fff);
	});
});
