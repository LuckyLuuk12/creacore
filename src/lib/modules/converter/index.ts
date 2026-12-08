import Repeat from '@lucide/svelte/icons/repeat';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { converter, nativeErrorMessage } from '#lib/app/native-project.ts';
import { MenuIds } from '#lib/core/menus/menu-registry.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { openSingletonEditor, type SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';
import { convertOnRename, describeSteps, formatOf, freeTarget, runConversion } from './convert';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'converter.convertOnRename': boolean;
		'converter.keepOriginal': boolean;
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
 * Converts files between formats by finding the cheapest chain of
 * converters (built-in, ffmpeg, ImageMagick, pandoc, LibreOffice) through a
 * graph of formats. Also converts when a rename changes the extension.
 */
export const converterModule: ModuleDefinition = {
	id: 'converter',
	name: 'File Converter',
	category: 'Tools',
	description: 'Convert images, audio, video, documents and data files, also by renaming their extension.',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		app.context.set('converterAvailable', converter.available());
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
					targets = await converter.targets(source);
				} catch (error) {
					app.notifications.error('Could not list conversions', nativeErrorMessage(error));
					return;
				}
				if (!targets.length) {
					const format = await formatOf(source);
					app.notifications.warn(
						`No conversions for "${basename(source)}"`,
						format ? `Nothing converts ${format.label} with the installed tools.` : 'The converter does not know this file format.'
					);
					return;
				}
				const picked = await app.quickInput.show({
					placeholder: `Convert ${basename(source)} to…`,
					items: [
						...targets.map((t) => ({
							id: t.format.id,
							label: t.format.label,
							description: `.${t.format.extensions[0]}`,
							hint: describeSteps(t.steps),
							group: t.format.category
						})),
						{ id: '+tools', label: 'Show conversion tools…', group: 'More' }
					]
				});
				if (!picked) return;
				if (picked.id === '+tools') return app.run('converter.showTools');
				const format = targets.find((t) => t.format.id === picked.id)!.format;
				const target = await freeTarget(source, format.extensions[0]!);
				try {
					await runConversion(app, source, target);
					app.notifications.success(`Converted to ${format.label}`, basename(target));
				} catch (error) {
					app.notifications.error(`Could not convert "${basename(source)}"`, error instanceof Error ? error.message : String(error));
				}
			})
		);
	}
};
