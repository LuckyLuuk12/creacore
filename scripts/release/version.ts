/**
 * Release version numbers. Windows installers (MSI) only accept
 * MAJOR.MINOR.PATCH with major and minor at most 255 and patch at most
 * 65535, and no pre-release labels, so every release version is checked
 * against those limits.
 */

export interface Version {
	major: number;
	minor: number;
	patch: number;
}

export const MSI_LIMITS = { major: 255, minor: 255, patch: 65535 } as const;

export function parseVersion(text: string): Version | undefined {
	const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
	if (!m) return undefined;
	return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export function formatVersion(v: Version): string {
	return `${v.major}.${v.minor}.${v.patch}`;
}

export function compareVersions(a: Version, b: Version): number {
	return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** Why `v` cannot be an MSI version, or undefined when it can. */
export function msiProblem(v: Version): string | undefined {
	for (const part of ['major', 'minor', 'patch'] as const) {
		if (!Number.isInteger(v[part]) || v[part] < 0) return `${part} must be a whole number`;
		if (v[part] > MSI_LIMITS[part]) return `${part} ${v[part]} is above the MSI limit of ${MSI_LIMITS[part]}`;
	}
	return undefined;
}

export type Bump = 'major' | 'minor' | 'patch';

/** `[major]` or `[minor]` in the commit message asks for that bump; otherwise patch. */
export function bumpFromMessage(message: string): Bump {
	if (/\[major\]/i.test(message)) return 'major';
	if (/\[minor\]/i.test(message)) return 'minor';
	return 'patch';
}

export function bump(v: Version, kind: Bump): Version {
	if (kind === 'major') return { major: v.major + 1, minor: 0, patch: 0 };
	if (kind === 'minor') return { major: v.major, minor: v.minor + 1, patch: 0 };
	return { ...v, patch: v.patch + 1 };
}

/**
 * The version of the next release:
 * - no release yet: the version in package.json (the base);
 * - the base is ahead of the last release (raised by hand): the base;
 * - otherwise the last release, bumped (patch unless the message asks more).
 */
export function nextVersion(base: Version, tags: string[], message = ''): Version {
	const released = tags.map(parseVersion).filter((v): v is Version => !!v).sort(compareVersions).at(-1);
	if (!released || compareVersions(base, released) > 0) return base;
	return bump(released, bumpFromMessage(message));
}
