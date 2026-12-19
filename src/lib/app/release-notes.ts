/**
 * Release notes from the GitHub releases of CreaCore, for the title bar's
 * CreaCore card. Read once per version and kept for the session.
 */

export const REPOSITORY = 'https://github.com/LuckyLuuk12/creacore';
const API = 'https://api.github.com/repos/LuckyLuuk12/creacore/releases';

export interface ReleaseNotes {
	version: string;
	/** Markdown, may be empty. */
	body: string;
	/** The release page. */
	url: string;
	/** The comparison with the previous release, taken out of the body. */
	changelog?: string;
}

/** Takes GitHub's "**Full Changelog**: <url>" line out of the notes, to show as a link. */
export function splitChangelog(body: string): { body: string; changelog?: string } {
	let changelog: string | undefined;
	const rest = body.replace(/^[ \t]*\*{0,2}Full Changelog\*{0,2}:?\*{0,2}[ \t]*<?(https:\/\/\S+?)>?[ \t]*$/gim, (_, url: string) => {
		changelog ??= url;
		return '';
	});
	return { body: rest.trim(), changelog };
}

interface GitHubRelease {
	tag_name: string;
	body?: string | null;
	html_url: string;
}

const cache = new Map<string, Promise<ReleaseNotes | undefined>>();

async function fetchRelease(path: string): Promise<GitHubRelease | undefined> {
	const response = await fetch(`${API}/${path}`, { headers: { Accept: 'application/vnd.github+json' } });
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
	return (await response.json()) as GitHubRelease;
}

/**
 * The notes of `version` (the release tagged `v<version>`), or of the latest
 * release when that version has none. `notes` from the updater win when given.
 */
export function releaseNotes(version: string, notes?: string): Promise<ReleaseNotes | undefined> {
	const key = `${version}\n${notes ?? ''}`;
	let pending = cache.get(key);
	if (!pending) {
		pending = (async () => {
			const release = (await fetchRelease(`tags/v${encodeURIComponent(version)}`)) ?? (await fetchRelease('latest'));
			const url = release?.html_url ?? `${REPOSITORY}/releases`;
			if (notes?.trim()) return { version, url, ...splitChangelog(notes) };
			if (!release) return undefined;
			return { version: release.tag_name.replace(/^v/, ''), url, ...splitChangelog(release.body ?? '') };
		})();
		// A failure is not kept, so opening again retries.
		pending.catch(() => cache.delete(key));
		cache.set(key, pending);
	}
	return pending;
}
