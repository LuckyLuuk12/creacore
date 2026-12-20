import { describe, expect, it } from 'vitest';
import { deviceRoot, isRemotePath, parseRemotePath } from './remote-fs';
import { parentFolder } from '#lib/modules/files/folder-path.ts';

describe('device paths', () => {
	it('splits device, shared folder and path', () => {
		expect(parseRemotePath('/@device/ab12/Photos/2024/a.jpg')).toEqual({ device: 'ab12', share: 'Photos', rel: '2024/a.jpg' });
		expect(parseRemotePath('/@device/ab12')).toEqual({ device: 'ab12', share: '', rel: '' });
		expect(parseRemotePath('/@device')).toBeUndefined();
		expect(parseRemotePath('/home/me')).toBeUndefined();
	});

	it('only treats /@device paths as remote', () => {
		expect(isRemotePath(deviceRoot('x'))).toBe(true);
		expect(isRemotePath('/@devices/x')).toBe(false);
		expect(isRemotePath('C:\\@device\\x')).toBe(false);
	});

	it('stops going up at the device', () => {
		expect(parentFolder('/@device/ab12/Photos')).toBe('/@device/ab12');
		expect(parentFolder('/@device/ab12')).toBeUndefined();
	});
});
