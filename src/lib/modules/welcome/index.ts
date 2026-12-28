import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
import Sparkles from '@lucide/svelte/icons/sparkles';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { openSingletonEditor, type SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';
import { FirstStart } from './first-start';

const WELCOME = 'workbench.welcome';

/** The Welcome page with getting-started shortcuts. */
export const welcomeModule: ModuleDefinition = {
	id: 'welcome',
	name: 'Welcome Page',
	description: 'The first start, and a page with common actions and shortcuts.',
	category: 'Help',
	activation: 'startup',
	async activate({ app, subscriptions: subs }) {
		const setup = new FirstStart(app);
		subs.add(setup);
		subs.add(
			app.commands.register({
				id: 'help.firstStart',
				title: 'Set Up CreaCore…',
				category: 'Help',
				icon: WandSparkles,
				owner: 'welcome',
				handler: () => setup.open()
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'help', command: 'help.firstStart', group: '1_start' }]));
		await setup.prepare();
	},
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
