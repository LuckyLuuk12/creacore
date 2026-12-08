import { describe, expect, it } from 'vitest';
import { bumpFromMessage, formatVersion, msiProblem, nextVersion, parseVersion } from './version';

const v = (s: string) => parseVersion(s)!;

describe('release versions', () => {
	it('parses plain and v-prefixed versions only', () => {
		expect(v('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
		expect(parseVersion('1.2')).toBeUndefined();
		expect(parseVersion('1.2.3-beta.1')).toBeUndefined();
	});

	it('starts from the base when nothing is released', () => {
		expect(formatVersion(nextVersion(v('0.1.0'), []))).toBe('0.1.0');
	});

	it('bumps the patch of the newest release', () => {
		expect(formatVersion(nextVersion(v('0.1.0'), ['v0.1.0', 'v0.1.4', 'v0.1.10', 'not-a-version']))).toBe('0.1.11');
	});

	it('follows a base raised by hand', () => {
		expect(formatVersion(nextVersion(v('0.2.0'), ['v0.1.7']))).toBe('0.2.0');
	});

	it('bumps minor or major on request', () => {
		expect(bumpFromMessage('feat: x [minor]')).toBe('minor');
		expect(formatVersion(nextVersion(v('0.1.0'), ['v0.1.7'], 'Merge [MINOR]'))).toBe('0.2.0');
		expect(formatVersion(nextVersion(v('0.1.0'), ['v0.1.7'], '[major] rewrite'))).toBe('1.0.0');
	});

	it('checks MSI limits', () => {
		expect(msiProblem(v('255.255.65535'))).toBeUndefined();
		expect(msiProblem(v('256.0.0'))).toMatch(/major/);
		expect(msiProblem(v('1.0.65536'))).toMatch(/patch/);
	});
});
