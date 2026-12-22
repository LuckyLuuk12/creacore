import { expect, it } from 'vitest';
import { evenSize, recordingName } from './recording';

it('makes sizes even and not too large', () => {
	expect(evenSize(1921, 1081, 3840)).toEqual({ width: 1922, height: 1082 });
	expect(evenSize(7680, 4320, 3840)).toEqual({ width: 3840, height: 2160 });
	expect(evenSize(0, 0, 100)).toEqual({ width: 2, height: 2 });
});

it('names files by time, without characters Windows refuses', () => {
	expect(recordingName('Recording', new Date(2026, 0, 2, 3, 4, 5), 'mp4')).toBe('Recording 2026-01-02 03.04.05.mp4');
});
