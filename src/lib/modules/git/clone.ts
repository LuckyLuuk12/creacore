import type { Application } from '#lib/app/application.svelte.ts';
import { freePath, git, pickFolder } from '#lib/app/native-project.ts';
import { parseRepository } from '#lib/modules/templates/repository.ts';

/** Clones a repository into a folder of its own and opens it. */
export async function cloneRepository(app: Application): Promise<void> {
	const address = await app.dialogs.prompt({
		title: 'Clone Repository',
		message: 'It is saved in a new folder with the name of the repository.',
		placeholder: 'owner/name on GitHub, or a link',
		okLabel: 'Choose Folder…',
		validate: (v) => (parseRepository(v) ? undefined : 'Type owner/name for GitHub, or an https or ssh address.')
	});
	const at = address && parseRepository(address);
	if (!at) return;
	const parent = await pickFolder('Clone into this folder');
	if (!parent) return;
	const folder = await freePath(parent, at.name);
	try {
		await app.notifications.withProgress({ title: `Cloning ${at.name}`, source: 'Git' }, () => git.clone(at.url, folder));
		await app.project.open(folder);
	} catch (error) {
		app.reportError(error, 'The repository was not cloned');
	}
}
