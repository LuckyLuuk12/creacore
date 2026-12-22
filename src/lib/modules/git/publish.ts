import type { Application } from '#lib/app/application.svelte.ts';
import { openExternalUrl } from '#lib/app/native.ts';
import { git, nativeErrorMessage, type GitAccount, type GitProvider } from '#lib/app/native-project.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { accountsState } from '#lib/modules/accounts/state.svelte.ts';
import type { GitModel, Repository } from './git-model.svelte';

const LABELS: Record<GitProvider, string> = { github: 'GitHub', gitlab: 'GitLab', other: 'Git host' };

/** A repository name from the folder name: spaces and odd characters become dashes. */
export function suggestRepoName(folder: string): string {
	return (
		basename(folder)
			.trim()
			.replace(/[^A-Za-z0-9._-]+/g, '-')
			.replace(/^[.-]+|-+$/g, '') || 'repository'
	);
}

/**
 * Publishes the repository: pick an account (or sign in), a name and the
 * visibility; GitHub repositories are created through the API, GitLab
 * projects on the first push, other hosts take a remote URL. Says whether
 * it was published.
 */
export async function publishRepository(app: Application, model: GitModel, repo: Repository | undefined = model.active): Promise<boolean> {
	if (!repo) return false;
	const root = repo.root;
	const branch = repo.status?.branch;
	if (repo.remotes.length) {
		// Already has a remote: publishing means pushing the branch.
		return branch ? model.remote('publish', branch, { repo }) : false;
	}
	if (!branch || !repo.status?.head) {
		app.notifications.info('Commit something first', 'There is nothing to publish yet.');
		return false;
	}
	const accounts = accountsState.service?.list ?? [];
	const picked = await app.quickInput.show({
		placeholder: `Publish "${basename(root)}" to…`,
		items: [
			...accounts.map((a, i) => ({
				id: `account:${i}`,
				label: `${LABELS[a.provider]}: ${a.username}`,
				description: a.host,
				group: i === 0 ? 'Your accounts' : undefined
			})),
			...(accounts.some((a) => a.provider === 'github') ? [] : [{ id: 'signin:github', label: 'GitHub', description: 'sign in', group: 'Sign in' }]),
			...(accounts.some((a) => a.provider === 'gitlab') ? [] : [{ id: 'signin:gitlab', label: 'GitLab', description: 'sign in' }]),
			{ id: 'url', label: 'Another remote URL…', description: 'push to an existing empty repository', group: 'Other' }
		]
	});
	if (!picked) return false;
	const [kind, value] = picked.id.split(':');
	let account: GitAccount | undefined;
	let url: string | undefined;
	if (kind === 'account') account = accounts[Number(value)];
	else if (kind === 'signin') {
		account = await app.commands.execute<GitAccount | undefined>('accounts.signIn', value).catch(() => undefined);
		if (!account) return false;
	} else {
		url = (
			await app.dialogs.prompt({
				title: 'Remote URL',
				message: 'The URL of an empty repository, such as https://git.example.com/me/project.git.',
				placeholder: 'https://…',
				validate: (v) => (/^(https?:\/\/|git@|ssh:\/\/)\S+$/.test(v.trim()) ? undefined : 'Enter an https or ssh URL')
			})
		)?.trim();
		if (!url) return false;
	}

	let name = suggestRepoName(root);
	let isPrivate = true;
	if (account) {
		const entered = await app.dialogs.prompt({
			title: `Repository name on ${LABELS[account.provider]}`,
			message: `Created under ${account.username}.`,
			value: name,
			okLabel: 'Next',
			validate: (v) => (/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(v.trim()) ? undefined : "Use letters, digits, '-', '_' and '.'")
		});
		if (!entered) return false;
		name = entered.trim();
		const visibility = await app.quickInput.show({
			placeholder: `Who can see ${name}?`,
			items: [
				{ id: 'private', label: 'Private', description: 'only you and people you invite' },
				{ id: 'public', label: 'Public', description: 'anyone on the internet' }
			]
		});
		if (!visibility) return false;
		isPrivate = visibility.id === 'private';
	}

	repo.busy = 'Publish';
	try {
		const web = await app.notifications.withProgress({ title: `Publishing ${name}`, source: 'Git' }, () =>
			git.publish(root, {
				provider: account?.provider ?? 'other',
				host: account?.host ?? 'localhost',
				username: account?.username ?? '',
				name,
				private: isPrivate,
				url,
				branch
			})
		);
		const choice = await app.dialogs.confirm({
			title: `Published ${name}`,
			message: web,
			buttons: [
				{ id: 'open', label: 'Open in Browser', kind: 'primary' },
				{ id: 'ok', label: 'Close', kind: 'secondary' }
			],
			cancelId: 'ok'
		});
		if (choice === 'open' && /^https?:/.test(web)) await openExternalUrl(web);
		return true;
	} catch (error) {
		app.notifications.error('Could not publish', nativeErrorMessage(error));
		return false;
	} finally {
		repo.busy = undefined;
		await model.refresh(repo);
	}
}
