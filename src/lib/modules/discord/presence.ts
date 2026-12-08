/**
 * Pure helpers of the Discord module: what the activity says, and the web
 * address of a git remote. Kept apart from the module so they can be tested.
 */

export interface PresenceButton {
	label: string;
	url: string;
}

/** Sent to the native `discord_update` command. */
export interface Presence {
	details?: string;
	state?: string;
	start?: number;
	largeImage?: string;
	largeText?: string;
	smallImage?: string;
	smallText?: string;
	buttons: PresenceButton[];
}

export interface PresenceInput {
	/** The active document, if any. */
	document?: { typeId: string; title: string; hasFile: boolean };
	/** Name of the open folder. */
	project?: string;
	/** The project is on the hidden list. */
	hidden: boolean;
	idle: boolean;
	showFileName: boolean;
	showProjectName: boolean;
	repositoryUrl?: string;
	start: number;
	largeImage: string;
}

/** What working on a kind of editor is called; `file` reads "a file" when names are hidden. */
const VERBS: { match: (typeId: string) => boolean; verb: string; noun: string }[] = [
	{ match: (t) => t === 'graphics.image', verb: 'Editing', noun: 'an image' },
	{ match: (t) => t === 'graphics.compare', verb: 'Comparing', noun: 'images' },
	{ match: (t) => t === 'git.diff', verb: 'Reviewing changes in', noun: 'changes' },
	{ match: (t) => t.startsWith('documents.'), verb: 'Reading', noun: 'a document' },
	{ match: (t) => t === 'workbench.themeEditor', verb: 'Designing', noun: 'a theme' }
];

export function describeActivity(input: PresenceInput): Presence {
	const presence: Presence = { start: input.start, largeImage: input.largeImage || undefined, largeText: 'CreaCore', buttons: [] };
	if (input.hidden) {
		presence.details = 'Working on a private project';
		return presence;
	}
	if (input.idle) presence.details = 'Idle';
	else if (input.document) {
		const { typeId, title, hasFile } = input.document;
		const kind = VERBS.find((v) => v.match(typeId));
		const name = title.replace(/\s*[•●]$/, '');
		if (!hasFile) presence.details = kind ? `${kind.verb} ${kind.noun}` : `In ${name}`;
		else if (input.showFileName) presence.details = `${kind?.verb ?? 'Editing'} ${name}`;
		else presence.details = kind ? `${kind.verb === 'Reviewing changes in' ? 'Reviewing' : kind.verb} ${kind.noun}` : 'Editing a file';
	} else presence.details = input.project ? 'Browsing files' : 'Getting started';

	if (input.project) presence.state = input.showProjectName ? `Project: ${input.project}` : 'Working on a project';
	if (input.repositoryUrl && input.showProjectName) presence.buttons.push({ label: 'View Repository', url: input.repositoryUrl });
	return presence;
}

/**
 * The web page of a git remote on a known host, without credentials;
 * undefined for anything else (local paths, unknown hosts).
 */
export function repositoryWebUrl(remote: string): string | undefined {
	const hosts = ['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'];
	let host: string | undefined;
	let path: string | undefined;
	const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(remote.trim());
	if (scp) [host, path] = [scp[1], scp[2]];
	else {
		try {
			const url = new URL(remote.trim());
			if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return undefined;
			[host, path] = [url.hostname, url.pathname.replace(/^\//, '')];
		} catch {
			return undefined;
		}
	}
	if (!host || !path || !hosts.includes(host.toLowerCase())) return undefined;
	const clean = path.replace(/\.git$/, '').replace(/\/+$/, '');
	if (!/^[\w.-]+(\/[\w.-]+)+$/.test(clean)) return undefined;
	return `https://${host.toLowerCase()}/${clean}`;
}
