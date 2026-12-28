import Users from '@lucide/svelte/icons/users';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import type { HostOptions } from './host.svelte';
import { live } from './state.svelte';
import { watchSession } from './watch.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'liveShare.minutes': number;
		'liveShare.guests': number;
		'liveShare.hidden': string;
		'liveShare.cursors': boolean;
		'liveShare.relay': string;
		'liveShare.relayUser': string;
		'liveShare.relayPassword': string;
	}
}

export const LIVE_PANEL = 'liveShare.panel';

/** Names of files that often hold passwords or keys. */
export const HIDDEN =
	'.env, .env.*, *.pem, *.key, *.pfx, *.p12, *.kdbx, *.keystore, *.jks, id_rsa*, id_ed25519*, id_ecdsa*, .ssh, .aws, .gnupg, .npmrc, .pypirc, .netrc, .git-credentials, secrets.*, credentials*.json';

async function people(app: Application) {
	if (!live.people) live.people = await new (await import('./people.svelte')).People(app).load();
	return live.people;
}

/** One session at a time. */
async function ready(app: Application): Promise<boolean> {
	if (!(await import('./peer')).canConnect()) {
		app.notifications.warn('Live Share does not work in this app', 'The part of your system that shows CreaCore cannot connect to others directly. The web version at creacore.kablan.nl can, in Firefox or Chrome.');
		return false;
	}
	if (!live.session) return true;
	const choice = await app.dialogs.confirm({
		title: 'Leave the current Live Share session?',
		message: live.session.kind === 'host' ? 'Your guests are disconnected.' : 'You can come back with a new link.',
		buttons: [
			{ id: 'leave', label: 'Leave', kind: 'primary' },
			{ id: 'stay', label: 'Stay' }
		],
		cancelId: 'stay'
	});
	if (choice !== 'leave') return false;
	stop();
	return true;
}

function stop(): void {
	const { session } = live;
	if (session?.kind === 'host') session.stop();
	else session?.leave();
}

async function share(app: Application, options: HostOptions): Promise<void> {
	if (!(await ready(app))) return;
	const known = await people(app);
	if (!(await known.named())) return;
	const { HostSession } = await import('./host.svelte');
	live.ended = undefined;
	const session = new HostSession(app, known, options, () => {
		if (live.session === session) live.session = undefined;
	});
	live.session = session;
	app.workbench.showPanel(LIVE_PANEL);
	try {
		await session.makeLink();
	} catch (error) {
		session.stop();
		app.notifications.error('Live Share could not start', nativeErrorMessage(error));
	}
}

async function join(app: Application, given?: unknown): Promise<void> {
	const { parseLink } = await import('./link');
	const text =
		typeof given === 'string' && parseLink(given)
			? given
			: await app.dialogs.prompt({
					title: 'Join a Live Share session',
					message: 'Paste the link you got from the person who shares.',
					placeholder: 'https://creacore.kablan.nl/site/join#…',
					okLabel: 'Join',
					validate: (value) => (parseLink(value) ? undefined : t('This is not a Live Share link'))
				});
	const link = text && parseLink(text);
	if (!link || !(await ready(app))) return;
	const known = await people(app);
	if (!(await known.named())) return;
	const { GuestSession } = await import('./guest.svelte');
	live.ended = undefined;
	const session = new GuestSession(app, known, (why) => {
		if (live.session !== session) return;
		live.session = undefined;
		live.ended = why;
		if (why) app.notifications.info('Live Share ended', why);
	});
	live.session = session;
	app.workbench.showPanel(LIVE_PANEL);
	await session.join(link);
}

/**
 * Live Share: work together in one folder or file (docs/decisions/0073).
 * Guests join with a link that works for a few minutes, are let in one by
 * one, and connect directly and encrypted. Nothing runs, and nothing is
 * looked up, until somebody shares or joins.
 */
export const liveShareModule: ModuleDefinition = {
	id: 'live-share',
	name: 'Live Share',
	category: 'Tools',
	description: 'Work together in one folder with others: they join with a link, you let each of them in, and you type in the same files. Encrypted, directly between your devices, without an account.',

	register({ app, subscriptions: subs, id }) {
		subs.add(app.panels.register({ id: LIVE_PANEL, title: 'Live Share', icon: Users, defaultLocation: 'right', owner: id, component: () => import('./LiveSharePanel.svelte') }));

		const commands = [
			{ id: 'liveShare.show', title: 'Show Live Share', handler: async () => (await people(app), app.workbench.showPanel(LIVE_PANEL)) },
			{
				id: 'liveShare.shareFolder',
				title: 'Share This Folder…',
				enablement: 'projectOpen',
				handler: () => (app.project.root ? share(app, { root: app.project.root }) : void app.notifications.info('Open a folder first', 'It is the folder you share.'))
			},
			{
				id: 'liveShare.shareFile',
				title: 'Share Only This File…',
				handler: (path?: unknown) => {
					const file = typeof path === 'string' ? path : app.editorArea.activeDocument?.resource;
					return file ? share(app, { root: dirname(file), only: basename(file) }) : void app.notifications.info('Open a file first', 'It is the file you share.');
				}
			},
			{ id: 'liveShare.join', title: 'Join with a Link…', handler: (link?: unknown) => join(app, link) },
			{ id: 'liveShare.stop', title: 'Stop or Leave Session', when: 'liveShare', handler: stop }
		];
		for (const c of commands) subs.add(app.commands.register({ icon: Users, category: 'Live Share', owner: id, ...c }));

		subs.add(
			app.menus.registerItems([
				{ menu: 'file', command: 'liveShare.shareFolder', title: 'Share This Folder (Live Share)…', group: '4_live', order: 1 },
				{ menu: 'file', command: 'liveShare.join', title: 'Join Live Share…', group: '4_live', order: 2 },
				{ menu: 'explorer/context', command: 'liveShare.shareFile', title: 'Share Only This File (Live Share)…', group: '5_tools', order: 5, when: 'explorerIsFile && !explorerInArchive && !explorerMulti' }
			])
		);

		const category = 'Live Share';
		subs.add(
			app.settings.register([
				{ key: 'liveShare.minutes', title: 'Minutes a Link Works', description: 'After this nobody new can join with it. Guests who are in stay, and you can make a new link any time.', category, type: 'number', min: 1, max: 15, step: 1, default: 5, owner: id },
				{ key: 'liveShare.guests', title: 'Most Guests', description: 'How many people can be in your session at once. Each has a connection to your device.', category, type: 'number', min: 1, max: 20, step: 1, default: 8, owner: id },
				{
					key: 'liveShare.hidden',
					title: 'Files Guests Never See',
					description: 'Names of files and folders, separated by commas; * stands for any text. Guests cannot see, open or make them. The .git folder is always hidden.',
					category,
					type: 'string',
					default: HIDDEN,
					keywords: 'secret password env key',
					owner: id
				},
				{ key: 'liveShare.cursors', title: 'Show Cursors of Others', description: 'Shows where others are in a file, with their name.', category, type: 'boolean', default: true, owner: id },
				{
					key: 'liveShare.relay',
					title: 'Own Relay Server',
					description: 'Only if you have one: the address of a TURN server, such as turn:example.com:3478. It passes on the encrypted data when two networks do not allow a direct connection. One of the two people needs it.',
					category,
					type: 'string',
					placeholder: 'turn:example.com:3478',
					default: '',
					keywords: 'turn stun firewall',
					owner: id
				},
				{ key: 'liveShare.relayUser', title: 'Relay User Name', category, type: 'string', default: '', owner: id },
				{ key: 'liveShare.relayPassword', title: 'Relay Password', description: 'Kept readable in the settings of CreaCore on this device.', category, type: 'string', default: '', owner: id }
			])
		);

		subs.add(
			app.statusBar.register({
				id: 'liveShare.status',
				name: 'Live Share',
				alignment: 'right',
				priority: 13,
				icon: Users,
				text: () => {
					const { session } = live;
					if (session?.kind === 'host') return session.requests.length ? t('{0} waiting', session.requests.length) : session.paused ? t('Sharing paused') : t('Sharing ({0})', session.guests.length);
					if (session?.phase === 'paused') return t('Sharing paused');
					return session?.phase === 'open' ? t('With {0}', session.host.name) : t('Joining…');
				},
				tooltip: () => (live.session?.kind === 'host' ? 'You share this folder: click to see who is there' : 'You are a guest: click to see who is there'),
				command: 'liveShare.show',
				when: 'liveShare'
			})
		);

		const stopWatching = watchSession(app, () => app.workbench.showPanel(LIVE_PANEL));
		// Says goodbye, so that the others do not wait for the connection to time out.
		window.addEventListener('pagehide', stop);
		subs.add({
			dispose: () => {
				window.removeEventListener('pagehide', stop);
				stop();
				stopWatching();
				live.people = undefined;
			}
		});
	}
};
