import Mail from '@lucide/svelte/icons/mail';
import type { ModuleParts } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';

export const MAIL_VIEWER = 'mail.viewer';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'mail.pictures': boolean;
		'mail.preferText': boolean;
	}
}

const mailDocument = (path: string): DocumentInit => ({ typeId: MAIL_VIEWER, title: basename(path), resource: path, singletonKey: `${MAIL_VIEWER}:${path}` });

/** Shows saved messages (.eml) with the files in them. */
export const mailParts: ModuleParts = {
	register({ app, subscriptions: subs, id }) {
		const category = 'Mail';
		subs.add(
			app.settings.register([
				{ key: 'mail.pictures', type: 'boolean', default: false, title: 'Load Pictures from the Internet', description: 'Always load the pictures that a message takes from the internet. The sender can see by them that you opened it, and from where.', category },
				{ key: 'mail.preferText', type: 'boolean', default: false, title: 'Prefer Plain Text', description: 'Show the plain text of a message when it has both that and a designed page.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: MAIL_VIEWER,
				label: 'Message',
				icon: Mail,
				owner: id,
				component: () => import('./MailViewer.svelte'),
				files: { extensions: ['eml', 'emlx'], first: ['eml', 'emlx'], priority: 'default', open: async (path) => mailDocument(path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						return typeof path === 'string' ? mailDocument(path) : undefined;
					}
				}
			})
		);
	}
};
