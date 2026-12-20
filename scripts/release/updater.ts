/**
 * The updater's `latest.json`, written once after every build has uploaded
 * its signed bundles. Each build writing it in turn raced (two jobs
 * replacing the same release asset) and could drop a platform.
 */

export interface UpdaterPlatform {
	signature: string;
	url: string;
}

export interface UpdaterManifest {
	version: string;
	notes: string;
	pub_date: string;
	platforms: Record<string, UpdaterPlatform>;
}

function arch(name: string): string {
	return /aarch64|arm64/i.test(name) ? 'aarch64' : 'x86_64';
}

/**
 * Updater keys a signed bundle serves, from its file name (without ".sig"):
 * the specific `{os}-{arch}-{installer}` key, and the plain `{os}-{arch}` key
 * for the installer used by default on that system (NSIS, AppImage, .app).
 */
export function platformKeys(bundle: string): { key: string; primary: boolean }[] {
	const a = arch(bundle);
	if (bundle.endsWith('.app.tar.gz')) return [{ key: `darwin-${a}-app`, primary: true }];
	if (/-setup\.exe$/i.test(bundle)) return [{ key: `windows-${a}-nsis`, primary: true }];
	if (/\.msi$/i.test(bundle)) return [{ key: `windows-${a}-msi`, primary: false }];
	if (/\.AppImage$/i.test(bundle)) return [{ key: `linux-${a}-appimage`, primary: true }];
	if (/\.deb$/i.test(bundle)) return [{ key: `linux-${a}-deb`, primary: false }];
	if (/\.rpm$/i.test(bundle)) return [{ key: `linux-${a}-rpm`, primary: false }];
	// One APK for every Android architecture, read by the app's own updater (commands/mobile_update.rs).
	if (/\.apk$/i.test(bundle)) return [{ key: 'android-universal', primary: true }];
	return [];
}

/** Builds the manifest from signature files (`name.sig` → contents) of the release. */
export function updaterManifest(version: string, downloadBase: string, signatures: Record<string, string>, date = new Date()): UpdaterManifest {
	const platforms: Record<string, UpdaterPlatform> = {};
	const plain: Record<string, UpdaterPlatform> = {};
	for (const [sigName, signature] of Object.entries(signatures).sort(([a], [b]) => a.localeCompare(b))) {
		if (!sigName.endsWith('.sig')) continue;
		const bundle = sigName.slice(0, -'.sig'.length);
		const entry = { signature: signature.trim(), url: `${downloadBase}/${encodeURIComponent(bundle)}` };
		for (const { key, primary } of platformKeys(bundle)) {
			platforms[key] = entry;
			const generic = key.split('-').slice(0, 2).join('-');
			if (primary || !plain[generic]) plain[generic] = entry;
		}
	}
	return { version, notes: '', pub_date: date.toISOString(), platforms: { ...plain, ...platforms } };
}
