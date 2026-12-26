/**
 * Release notes from the commits since the previous release: what
 * `git log previous..tag` shows, grouped by Conventional Commit type, each
 * line linking its commit. The last line links the full comparison.
 */

export interface Commit {
	hash: string;
	subject: string;
	body: string;
	author: string;
}

const GROUPS: [type: string, title: string][] = [
	['feat', 'Features'],
	['fix', 'Fixes'],
	['perf', 'Performance'],
	['refactor', 'Refactoring'],
	['docs', 'Documentation'],
	['test', 'Tests'],
	['build', 'Build'],
	['ci', 'CI'],
	['chore', 'Chores']
];
const OTHER = 'Other Changes';

const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;

/** Splits `git log --format=%H%x1f%s%x1f%b%x1f%an%x1e` output. */
export function parseLog(text: string): Commit[] {
	return text
		.split('\x1e')
		.map((record) => record.replace(/^\s+/, ''))
		.filter(Boolean)
		.map((record) => {
			const [hash = '', subject = '', body = '', author = ''] = record.split('\x1f');
			return { hash: hash.trim(), subject: subject.trim(), body: body.trim(), author: author.trim() };
		})
		.filter((c) => c.hash);
}

/** Markdown special characters in commit text stay text. */
const escape = (text: string) => text.replace(/([\\`*_[\]<>|])/g, '\\$1');
/** Markers for the release (`[minor]`, `[major]`, `[skip ci]` and such) are not for readers. */
const clean = (text: string) => text.replace(/\s*\[(?:minor|major|skip[ -](?:ci|release|actions)|(?:ci|actions) skip|no ci)\]\s*/gi, ' ').trim();

export function releaseNotes(commits: Commit[], options: { repository: string; previous?: string; tag: string }): string {
	const base = `https://github.com/${options.repository}`;
	const groups = new Map<string, string[]>();
	for (const commit of commits) {
		const match = CONVENTIONAL.exec(clean(commit.subject));
		const type = match?.[1]?.toLowerCase();
		const title = GROUPS.find(([t]) => t === type)?.[1] ?? OTHER;
		const scope = match?.[2] ? `**${escape(match[2])}:** ` : '';
		const breaking = match?.[3] || /^BREAKING[ -]CHANGE:/m.test(commit.body) ? '**Breaking:** ' : '';
		const text = escape(match?.[4] ?? clean(commit.subject));
		let line = `- ${breaking}${scope}${text} ([${commit.hash.slice(0, 7)}](${base}/commit/${commit.hash}))`;
		// Bodies indent under their line; trailers (Co-Authored-By and such) are left out.
		const body = clean(commit.body)
			.split('\n')
			.filter((l) => l.trim() && !/^[\w-]+: .+@/.test(l.trim()) && !/^BREAKING[ -]CHANGE:/.test(l.trim()))
			.map((l) => `  ${escape(l.trim())}`);
		if (body.length) line += `\n${body.join('\n')}`;
		const list = groups.get(title) ?? [];
		list.push(line);
		groups.set(title, list);
	}
	const sections = [...GROUPS.map(([, title]) => title), OTHER]
		.filter((title) => groups.has(title))
		.map((title) => `### ${title}\n\n${groups.get(title)!.join('\n')}`);
	if (!sections.length) sections.push('No changes since the previous release.');
	const compare = options.previous ? `${base}/compare/${options.previous}...${options.tag}` : `${base}/commits/${options.tag}`;
	return `${sections.join('\n\n')}\n\n**Full Changelog**: ${compare}\n`;
}
