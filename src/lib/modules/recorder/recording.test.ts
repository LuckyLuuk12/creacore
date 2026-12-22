import { expect, it } from 'vitest';
import { fromDb, onMeter, toDb } from './mixer';
import { evenSize, recordingName } from './recording';

it('makes sizes even and not too large', () => {
	expect(evenSize(1921, 1081, 3840)).toEqual({ width: 1922, height: 1082 });
	expect(evenSize(7680, 4320, 3840)).toEqual({ width: 3840, height: 2160 });
	expect(evenSize(0, 0, 100)).toEqual({ width: 2, height: 2 });
});

it('shows loudness as ears hear it', () => {
	expect(toDb(0)).toBe(-Infinity);
	expect(toDb(0.5)).toBeCloseTo(-6.02, 2);
	expect(fromDb(-60)).toBe(0);
	expect(fromDb(0)).toBe(1);
	expect(onMeter(toDb(0))).toBe(0);
	expect(onMeter(-30)).toBe(0.5);
	expect(onMeter(3)).toBe(1);
});

it('names files by time, without characters Windows refuses', () => {
	expect(recordingName('Recording', new Date(2026, 0, 2, 3, 4, 5), 'mp4')).toBe('Recording 2026-01-02 03.04.05.mp4');
});
