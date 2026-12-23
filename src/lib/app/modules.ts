import type { ModuleDefinition } from './module';
import { isTauri } from '#lib/core/platform/platform.ts';
import { workbenchModule } from '#lib/modules/workbench/index.ts';
import { explorerModule } from '#lib/modules/explorer/index.ts';
import { searchModule } from '#lib/modules/search/index.ts';
import { localHistoryModule } from '#lib/modules/local-history/index.ts';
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
import { dataTreeModule } from '#lib/modules/data-tree/index.ts';
import { diagramsModule } from '#lib/modules/diagrams/index.ts';
import { ebooksModule } from '#lib/modules/ebooks/index.ts';
import { mailModule } from '#lib/modules/mail/index.ts';
import { calendarModule } from '#lib/modules/calendar/index.ts';
import { datapacksModule } from '#lib/modules/datapacks/index.ts';
import { midiModule } from '#lib/modules/midi/index.ts';
import { nbtModule } from '#lib/modules/nbt/index.ts';
import { hexModule } from '#lib/modules/hex/index.ts';
import { logViewerModule } from '#lib/modules/log-viewer/index.ts';
import { notebooksModule } from '#lib/modules/notebooks/index.ts';
import { vectorModule } from '#lib/modules/vector/index.ts';
import { videoModule } from '#lib/modules/video/index.ts';
import { markdownModule } from '#lib/modules/markdown/index.ts';
import { recorderModule } from '#lib/modules/recorder/index.ts';
import { automationsModule } from '#lib/modules/automations/index.ts';
import { boardsModule } from '#lib/modules/boards/index.ts';
import { notesModule } from '#lib/modules/notes/index.ts';
import { tasksModule } from '#lib/modules/tasks/index.ts';
import { fileToolsModule } from '#lib/modules/file-tools/index.ts';
import { mediaLibraryModule } from '#lib/modules/media-library/index.ts';
import { iconsFontsModule } from '#lib/modules/icons-fonts/index.ts';
import { apiClientModule } from '#lib/modules/api-client/index.ts';
import { snippetsModule } from '#lib/modules/snippets/index.ts';
import { scriptsModule } from '#lib/modules/scripts/index.ts';
import { tablesModule } from '#lib/modules/tables/index.ts';
import { fileTypesModule } from '#lib/modules/file-types/index.ts';
import { documentsModule } from '#lib/modules/documents/index.ts';
import { discordModule } from '#lib/modules/discord/index.ts';
import { externalFilesModule } from '#lib/modules/external-files/index.ts';
import { vscodeModule } from '#lib/modules/vscode/index.ts';
import { spotifyModule } from '#lib/modules/spotify/index.ts';
import { viewer3dModule } from '#lib/modules/viewer3d/index.ts';
import { blockbenchModule } from '#lib/modules/blockbench/index.ts';
import { resourcePackModule } from '#lib/modules/resource-pack/index.ts';
import { filesModule } from '#lib/modules/files/index.ts';
import { pluginHostModule } from '#lib/modules/plugin-host/index.ts';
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
	pluginHostModule,
	explorerModule,
	filesModule,
	searchModule,
	localHistoryModule,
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
	vectorModule,
	dataTreeModule,
	logViewerModule,
	hexModule,
	notebooksModule,
	diagramsModule,
	ebooksModule,
	mailModule,
	calendarModule,
	midiModule,
	nbtModule,
	datapacksModule,
	videoModule,
	recorderModule,
	markdownModule,
	notesModule,
	tasksModule,
	fileToolsModule,
	mediaLibraryModule,
	iconsFontsModule,
	apiClientModule,
	snippetsModule,
	scriptsModule,
	tablesModule,
	automationsModule,
	boardsModule,
	fileTypesModule,
	documentsModule,
	discordModule,
	externalFilesModule,
	vscodeModule,
	spotifyModule,
	blockbenchModule,
	viewer3dModule,
	resourcePackModule
];

export const builtinModules: ModuleDefinition[] = allModules.filter((m) => isTauri() || !m.desktopOnly);
