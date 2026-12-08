import Sparkles from '@lucide/svelte/icons/sparkles';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { openSingletonEditor, type SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';

const WELCOME = 'workbench.welcome';

/** The Welcome page with getting-started shortcuts. */
export const welcomeModule: ModuleDefinition = {
	id: 'welcome',
	name: 'Welcome Page',
	description: 'Getting-started page with common actions and shortcuts.',
	category: 'Help',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: WELCOME,
				label: 'Welcome',
				icon: Sparkles,
				owner: id,
				component: () => import('./WelcomeEditor.svelte'),
				session: {
					save: () => ({}),
					restore: () => ({ typeId: WELCOME, title: 'Welcome', singletonKey: WELCOME, model: { query: '' } satisfies SingletonEditorModel })
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'help.welcome',
				title: 'Welcome',
				category: 'Help',
				icon: Sparkles,
				owner: id,
				handler: () => openSingletonEditor(app, WELCOME, 'Welcome')
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'help', command: 'help.welcome', group: '1_start' }]));
	}
};
