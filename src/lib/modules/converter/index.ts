import { t } from '#lib/i18n/index.ts';
import Repeat from '@lucide/svelte/icons/repeat';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { OperationCancelledError } from '#lib/core/notifications/notification-service.ts';
import { MenuIds } from '#lib/core/menus/menu-registry.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { openSingletonEditor, type SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';
import { convertOnRename, describeTarget, formatLabel, freeTarget, listTargets, runConversion } from './convert';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'converter.convertOnRename': boolean;
		'converter.keepOriginal': boolean;
		'converter.useNativeTools': boolean;
		'converter.offerDownloads': boolean;
	}
}

export const CONVERTER_TOOLS = 'converter.tools';

/** The file a command acts on: an explorer path, an editor tab, or the active editor. */
function fileOf(app: Application, arg: unknown): string | undefined {
	if (typeof arg === 'string') {
		const document = app.editorArea.documentOfView(arg);
		if (document) return document.resource;
		return arg;
	}
	return app.editorArea.activeDocument?.resource;
}

/**
 * Converts files between formats with p2r3/convert ("Convert to it!"),
 * which finds a chain of its tools through a graph of about 770 formats.
 * Installed programs (FFmpeg, ImageMagick, pandoc, LibreOffice) are the
 * fallback. Also converts when a rename changes the extension.
 */
export const converterModule: ModuleDefinition = {
	id: 'converter',
	name: 'File Converter',
	desktopOnly: true,
	category: 'Tools',
	description: 'Convert images, audio, video, documents and data files, also by renaming their extension.',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		app.context.set('converterAvailable', true);
		subs.add(
			app.settings.register([
				{
					key: 'converter.convertOnRename',
					title: 'Convert on Rename',
					description: 'When a rename changes the extension to another known format, convert the file. If that fails you are asked whether to rename anyway.',
					category: 'Converter',
					type: 'boolean',
					default: true
				},
				{
					key: 'converter.keepOriginal',
					title: 'Keep Original on Rename',
					description: 'Keep the original file after converting through a rename, instead of moving it to the trash.',
					category: 'Converter',
					type: 'boolean',
					default: false
				},
				{
					key: 'converter.useNativeTools',
					title: 'Use Installed Programs',
					description: 'Also convert with installed programs (FFmpeg, ImageMagick, pandoc, LibreOffice) when convert.to.it has no route or its route fails. Video and audio through FFmpeg only work this way in the app.',
					category: 'Converter',
					type: 'boolean',
					default: true
				},
				{
					key: 'converter.offerDownloads',
					title: 'Offer Tools to Download',
					description: 'Some conversions need a tool that is not in the installer (Pandoc, Typst, GopherJS, the program maker). When on, "Convert To…" lists those formats too and asks before downloading anything. When off, only what is already here is used.',
					category: 'Converter',
					type: 'boolean',
					default: true
				}
			])
		);
		subs.add(
			app.editors.register({
				typeId: CONVERTER_TOOLS,
				label: 'Conversion Tools',
				icon: Repeat,
				owner: id,
				component: () => import('./ConverterTools.svelte'),
				session: {
					save: () => ({}),
					restore: () => ({ typeId: CONVERTER_TOOLS, title: 'Conversion Tools', singletonKey: CONVERTER_TOOLS, model: { query: '' } satisfies SingletonEditorModel })
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'converter.convertTo',
				title: 'Convert To…',
				category: 'Converter',
				when: '!simpleMode',
				icon: Repeat,
				owner: id,
				enablement: 'converterAvailable'
			})
		);
		subs.add(
			app.commands.register({
				id: 'converter.showTools',
				title: 'Show Conversion Tools',
				category: 'Converter',
				when: '!simpleMode',
				icon: Repeat,
				owner: id,
				handler: () => openSingletonEditor(app, CONVERTER_TOOLS, 'Conversion Tools')
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'explorer/context', command: 'converter.convertTo', group: '2_open', order: 5, when: 'explorerIsFile && !explorerMulti' },
				{ menu: MenuIds.editorTabContext, command: 'converter.convertTo', group: '5_convert', order: 1 }
			])
		);
	},

	activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		subs.add(app.files.registerRenameParticipant(({ from, to }) => convertOnRename(app, from, to)));
		subs.add(
			app.commands.setHandler('converter.convertTo', async (arg: unknown) => {
				const source = fileOf(app, arg);
				if (!source) {
					app.notifications.info('Open or select a file to convert');
					return;
				}
				let targets;
				try {
					targets = await app.notifications.withProgress({ title: 'Looking up conversions', source: 'Converter' }, () => listTargets(app, source));
				} catch (error) {
					app.notifications.error('Could not list conversions', error instanceof Error ? error.message : String(error));
					return;
				}
				if (!targets.length) {
					const label = await formatLabel(source);
					app.notifications.warn(
						`No conversions for "${basename(source)}"`,
						label ? `Nothing converts ${label}.` : 'The converter does not know this file format.'
					);
					return;
				}
				const picked = await app.quickInput.show({
					placeholder: `Convert ${basename(source)} to…`,
					items: [
						...targets.map((t) => ({
							id: t.key,
							label: t.label,
							description: `.${t.extension}`,
							hint: describeTarget(t),
							group: t.category
						})),
						{ id: '+tools', label: 'Show conversion tools…', group: 'More' }
					]
				});
				if (!picked) return;
				if (picked.id === '+tools') return app.run('converter.showTools');
				const route = targets.find((t) => t.key === picked.id)!;
				const target = await freeTarget(source, route.extension);
				try {
					const result = await runConversion(app, source, target, route);
					const what = result.outputs.length > 1 ? t(`${result.outputs.length} files in ${basename(dirname(result.outputs[0]!))}`) : basename(result.outputs[0]!);
					app.notifications.success(`Converted to ${route.label}`, `${what} (${result.via})`);
				} catch (error) {
					if (error instanceof OperationCancelledError) return;
					app.notifications.error(`Could not convert "${basename(source)}"`, error instanceof Error ? error.message : String(error));
				}
			})
		);
	}
};
