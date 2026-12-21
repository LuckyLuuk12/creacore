import type { ModuleDefinition } from './module';
import { isTauri } from '#lib/core/platform/platform.ts';
import { workbenchModule } from '#lib/modules/workbench/index.ts';
import { explorerModule } from '#lib/modules/explorer/index.ts';
import { gitModule } from '#lib/modules/git/index.ts';
import { accountsModule } from '#lib/modules/accounts/index.ts';
import { converterModule } from '#lib/modules/converter/index.ts';
import { openEditorsModule } from '#lib/modules/open-editors/index.ts';
import { outputModule } from '#lib/modules/output/index.ts';
import { notificationsModule } from '#lib/modules/notifications/index.ts';
import { terminalModule } from '#lib/modules/terminal/index.ts';
import { themeEditorModule } from '#lib/modules/theme-editor/index.ts';
import { welcomeModule } from '#lib/modules/welcome/index.ts';
import { textFilesModule } from '#lib/modules/text-files/index.ts';
import { scratchModule } from '#lib/modules/scratch/index.ts';
import { graphicsModule } from '#lib/modules/graphics/index.ts';
import { videoModule } from '#lib/modules/video/index.ts';
import { markdownModule } from '#lib/modules/markdown/index.ts';
import { fileTypesModule } from '#lib/modules/file-types/index.ts';
import { documentsModule } from '#lib/modules/documents/index.ts';
import { discordModule } from '#lib/modules/discord/index.ts';
import { externalFilesModule } from '#lib/modules/external-files/index.ts';
import { vscodeModule } from '#lib/modules/vscode/index.ts';
import { spotifyModule } from '#lib/modules/spotify/index.ts';
import { blockbenchModule } from '#lib/modules/blockbench/index.ts';
import { filesModule } from '#lib/modules/files/index.ts';
import { syncModule } from '#lib/modules/sync/index.ts';

/**
 * Internal modules compiled into the application. Every module except the
 * workbench can be turned off live in the Plugins editor. Adding a module
 * means adding it here; no other core code changes. (Third-party plugins
 * will be discovered at runtime instead; see docs/architecture.md.)
 * The web version leaves out modules marked `desktopOnly` (docs/decisions/0044).
 */
const allModules: ModuleDefinition[] = [
	workbenchModule,
	explorerModule,
	filesModule,
	syncModule,
	accountsModule,
	gitModule,
	converterModule,
	openEditorsModule,
	outputModule,
	notificationsModule,
	terminalModule,
	themeEditorModule,
	welcomeModule,
	textFilesModule,
	scratchModule,
	graphicsModule,
	videoModule,
	markdownModule,
	fileTypesModule,
	documentsModule,
	discordModule,
	externalFilesModule,
	vscodeModule,
	spotifyModule,
	blockbenchModule
];

export const builtinModules: ModuleDefinition[] = allModules.filter((m) => isTauri() || !m.desktopOnly);
