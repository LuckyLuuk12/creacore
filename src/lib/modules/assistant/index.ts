import Sparkles from '@lucide/svelte/icons/sparkles';
import type { ModuleParts } from '#lib/app/module.ts';
import { SECRET_FILES } from '#lib/app/inside-folder.ts';
import { t } from '#lib/i18n/index.ts';
import { assistant, assistantState, forget } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'assistant.edits': boolean;
		'assistant.acceptEdits': boolean;
		'assistant.commands': boolean;
		'assistant.pictures': boolean;
		'assistant.context': boolean;
		'assistant.hidden': string;
		'assistant.steps': number;
		'assistant.keep': boolean;
		'assistant.server': boolean;
		'assistant.serverPort': number;
	}
}

const PANEL = 'assistant.panel';

/** The AI module (docs/decisions/0074). Nothing is sent anywhere until the person set up a connection and asks something. */
export const assistantParts: ModuleParts = {
	register({ app, subscriptions: subs, id }) {
		subs.add(app.panels.register({ id: PANEL, title: 'AI Assistant', icon: Sparkles, defaultLocation: 'right', owner: id, component: () => import('./AssistantPanel.svelte') }));

		const show = async (page?: 'chat' | 'setup' | 'server') => {
			const a = await assistant(app);
			if (page) a.page = page;
			app.workbench.showPanel(PANEL);
			return a;
		};
		const commands = [
			{ id: 'assistant.show', title: 'Show AI Assistant', handler: () => void show() },
			{ id: 'assistant.new', title: 'New Chat', handler: async () => (await show('chat')).newChat() },
			{ id: 'assistant.connect', title: 'Set Up a Connection…', handler: () => void show('setup') },
			{ id: 'assistant.programs', title: 'Let Other AI Programs In…', handler: () => void show('server') },
			{
				id: 'assistant.askSelection',
				title: 'Ask AI About This',
				enablement: 'projectOpen',
				handler: async () => {
					const a = await show('chat');
					a.withFile = true;
					a.draft = t('Explain this: ');
				}
			},
			{ id: 'assistant.stop', title: 'Stop the Answer', handler: () => assistantState.current?.chat.stop() }
		];
		for (const c of commands) subs.add(app.commands.register({ icon: Sparkles, category: 'AI Assistant', owner: id, ...c }));

		const category = 'AI Assistant';
		subs.add(
			app.settings.register([
				{ key: 'assistant.edits', title: 'Let It Change Files', description: 'The AI can make, change, move and delete files in the open folder. You see each change first. When this is off it only reads.', category, type: 'boolean', default: true, owner: id },
				{
					key: 'assistant.acceptEdits',
					title: 'Accept Changes Without Asking',
					description: 'Changes the AI makes in the chat are done at once. You are still asked before something is deleted, for files that can run something, and for commands. Local History keeps what files were before.',
					category,
					type: 'boolean',
					default: false,
					owner: id
				},
				{ key: 'assistant.commands', title: 'Let It Run Commands', description: 'The AI can ask to run a command in the open folder. You always see the exact command and decide. Programs outside CreaCore never can.', category, type: 'boolean', default: true, owner: id },
				{ key: 'assistant.pictures', title: 'Let It Look at Pictures', description: 'Turn this off for a model that only knows text.', category, type: 'boolean', default: true, owner: id },
				{ key: 'assistant.context', title: 'Tell It What You Look At', description: 'With each question goes the name of the file in front, and what is selected in it.', category, type: 'boolean', default: true, owner: id },
				{
					key: 'assistant.hidden',
					title: 'Files the AI Never Sees',
					description: 'Names of files and folders, separated by commas; * stands for any text. The AI cannot see, open or make them. Everything whose name starts with a dot is always hidden.',
					category,
					type: 'string',
					default: SECRET_FILES,
					keywords: 'secret password env key',
					owner: id
				},
				{ key: 'assistant.steps', title: 'Most Steps for One Question', description: 'After this many it stops and asks whether to go on, so that it does not work, and cost, without end.', category, type: 'number', min: 1, max: 500, step: 1, default: 50, owner: id },
				{ key: 'assistant.keep', title: 'Keep Chats', description: 'Chats are kept on this computer, the last 50 of them. Turn this off to forget each when you close it.', category, type: 'boolean', default: true, owner: id },
				{ key: 'assistant.server', title: 'Let Other AI Programs In', description: 'AI programs on this computer can use the open folder through CreaCore (an MCP server). Only with a secret token, and you see each change first.', category, type: 'boolean', default: false, keywords: 'mcp server', owner: id, edit: { label: 'Set up', command: 'assistant.programs' } },
				{ key: 'assistant.serverPort', title: 'Port for Other AI Programs', category, type: 'number', min: 1024, max: 65_535, step: 1, default: 7411, keywords: 'mcp server', owner: id }
			])
		);

		subs.add(
			app.statusBar.register({
				id: 'assistant.status',
				name: 'AI Assistant',
				alignment: 'right',
				priority: 12,
				icon: Sparkles,
				text: () => {
					const a = assistantState.current;
					const waiting = a?.approvals.waiting.length ?? 0;
					return waiting ? t('AI: {0} to look at', waiting) : a?.chat.busy ? t('AI works…') : t('AI');
				},
				tooltip: () => t('Show the AI Assistant'),
				command: 'assistant.show'
			})
		);

		const server = () => {
			if (assistantState.current || app.settings.get('assistant.server')) void assistant(app).then((a) => a.updateServer());
		};
		subs.add(app.events.on('project:changed', () => assistantState.current?.folderChanged()));
		subs.add(app.settings.onDidChange(({ keys }) => keys.some((k) => k.startsWith('assistant.server')) && server()));
		// After the start of the app, which it must not slow down.
		const timer = setTimeout(server, 1500);
		subs.add({ dispose: () => clearTimeout(timer) });
		subs.add({ dispose: forget });
	}
};
