import { describe, expect, it } from 'vitest';
import { platformKeys, updaterManifest } from './updater';

describe('updater manifest', () => {
	it('maps bundle names to platforms', () => {
		expect(platformKeys('CreaCore_aarch64.app.tar.gz')).toEqual([{ key: 'darwin-aarch64-app', primary: true }]);
		expect(platformKeys('CreaCore_x64.app.tar.gz')).toEqual([{ key: 'darwin-x86_64-app', primary: true }]);
		expect(platformKeys('CreaCore_0.1.5_x64-setup.exe')[0]!.key).toBe('windows-x86_64-nsis');
		expect(platformKeys('CreaCore_0.1.5_x64_en-US.msi')[0]!.key).toBe('windows-x86_64-msi');
		expect(platformKeys('CreaCore_0.1.5_amd64.AppImage')[0]!.key).toBe('linux-x86_64-appimage');
		expect(platformKeys('CreaCore_0.1.5_x64.dmg')).toEqual([]);
		expect(platformKeys('CreaCore_0.1.5_android.apk')).toEqual([{ key: 'android-universal', primary: true }]);
	});

	it('lists every platform once, preferring the default installer', () => {
		const m = updaterManifest(
			'0.1.5',
			'https://github.com/o/r/releases/download/v0.1.5',
			{
				'CreaCore_0.1.5_aarch64.app.tar.gz.sig': 'A\n',
				'CreaCore_0.1.5_x64.app.tar.gz.sig': 'B',
				'CreaCore_0.1.5_x64_en-US.msi.sig': 'M',
				'CreaCore_0.1.5_x64-setup.exe.sig': 'N',
				'CreaCore_0.1.5_amd64.deb.sig': 'D',
				'CreaCore_0.1.5_amd64.AppImage.sig': 'I'
			},
			new Date('2026-01-01T00:00:00Z')
		);
		expect(m.platforms['darwin-aarch64']).toEqual({ signature: 'A', url: 'https://github.com/o/r/releases/download/v0.1.5/CreaCore_0.1.5_aarch64.app.tar.gz' });
		expect(m.platforms['darwin-x86_64']!.signature).toBe('B');
		expect(m.platforms['windows-x86_64']!.signature).toBe('N');
		expect(m.platforms['windows-x86_64-msi']!.signature).toBe('M');
		expect(m.platforms['linux-x86_64']!.signature).toBe('I');
		expect(m.pub_date).toBe('2026-01-01T00:00:00.000Z');
	});
});
