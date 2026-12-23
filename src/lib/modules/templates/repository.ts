/** Where a repository is, out of what somebody typed: `owner/name`, a link, or an address for git, with `#branch` behind it if wanted. */
export interface RepositoryAddress {
	url: string;
	branch?: string;
	name: string;
	/** On GitHub: `owner/name`. */
	github?: string;
}

export function parseRepository(input: string): RepositoryAddress | undefined {
	const [, address = '', hash] = /^([^#\s]*)(?:#(\S+))?$/.exec(input.trim()) ?? [];
	let url = address.replace(/\/+$/, '');
	let branch = hash;
	if (/^[\w-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
	else if (/^(www\.)?(github|gitlab|codeberg)\.(com|org)\//i.test(url)) url = `https://${url}`;
	const page = /^(https:\/\/(?:www\.)?github\.com\/[\w-]+\/[\w.-]+)\/tree\/(.+)$/i.exec(url);
	if (page) [url, branch] = [page[1]!, branch ?? page[2]];
	if (!/^(https:\/\/|ssh:\/\/)[^\s/-][^\s]*\/[^\s]+$/i.test(url) && !/^[\w.-]+@[\w][\w.-]*:[^\s-][^\s]*$/.test(url)) return undefined;
	if (branch?.startsWith('-') || url.includes('::')) return undefined;
	const name = /([^/:]+?)(\.git)?$/.exec(url)?.[1];
	if (!name) return undefined;
	const github = /^https:\/\/(?:www\.)?github\.com\/([\w-]+\/[\w.-]+?)(?:\.git)?$/i.exec(url)?.[1];
	return { url, branch, name, github };
}
