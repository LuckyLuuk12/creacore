import { commandLabel } from '#lib/core/commands/command-registry.ts';
import type { QuickPickItem, QuickPickSource } from '#lib/core/quickinput/quick-input-service.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { fuzzyMatch } from '#lib/core/search/fuzzy.ts';
import { inEnglish } from '#lib/i18n/index.ts';
import { basename, join } from '#lib/core/paths/paths.ts';
import type { ProjectFileIndex } from './project-files.svelte';

let fileIndex: ProjectFileIndex | undefined;
/** Set by the workbench module while it is active. */
export function setFileIndex(index: ProjectFileIndex | undefined): void {
	fileIndex = index;
}

/** The cached list of project files (also used by other modules' pickers). */
export function getFileIndex(): ProjectFileIndex | undefined {
	return fileIndex;
}

const MAX_FILES = 200;

/** Best matching project files: by name, or by path when the query has a slash. */
function fileItems(app: Application, query: string): QuickPickItem[] {
	const files = fileIndex?.get();
	const q = query.trim();
	if (!files || !q || !app.project.root) return [];
	const byPath = /[\\/]/.test(q);
	const needle = q.replace(/\\/g, '/');
	const scored: { file: string; score: number }[] = [];
	for (const file of files) {
		const match = fuzzyMatch(needle, byPath ? file : basename(file));
		if (match) scored.push({ file, score: match.score - file.length * 0.01 });
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, MAX_FILES).map(({ file }, i) => {
		const slash = file.lastIndexOf('/');
		return {
			id: `file:${file}`,
			label: byPath ? file : file.slice(slash + 1),
			description: byPath || slash < 0 ? undefined : file.slice(0, slash),
			fileIcon: file,
			group: i === 0 ? 'Files' : undefined
		};
	});
}

const COMMAND_PREFIX = '>';
const MAX_RECENT = 8;
const recentCommands: string[] = [];

function rememberCommand(id: string): void {
	const index = recentCommands.indexOf(id);
	if (index >= 0) recentCommands.splice(index, 1);
	recentCommands.unshift(id);
	recentCommands.length = Math.min(recentCommands.length, MAX_RECENT);
}

/**
 * Command mode: every available command (discovered from the registry, so
 * module commands appear automatically) plus all registered settings.
 */
function commandItems(app: Application, query: string): QuickPickSource<QuickPickItem> {
	const commands = app.commands
		.all()
		.filter((c) => !c.hideFromPalette && app.commands.isAvailable(c.id))
		.map<QuickPickItem>((c) => ({
			id: `command:${c.id}`,
			label: commandLabel(c),
			alias: inEnglish(c.title),
			description: c.description,
			hint: app.keybindings.labelFor(c.id),
			icon: c.icon,
			disabled: !app.commands.isEnabled(c.id)
		}));

	const settings = app.settings
		.definitions()
		.filter((d) => !d.hidden)
		.map<QuickPickItem>((d) => ({
			id: `setting:${d.key}`,
			label: `Preferences: ${d.title}`,
			alias: inEnglish(d.title),
			description: `${d.category} setting: ${String(app.settings.inspect(d.key).value)}`
		}));

	if (!query.trim()) {
		const recent = recentCommands
			.map((id) => commands.find((c) => c.id === `command:${id}`))
			.filter((c): c is QuickPickItem => !!c)
			.map((c) => ({ ...c, group: 'Recently used' }));
		const recentIds = new Set(recent.map((r) => r.id));
		const rest = commands
			.filter((c) => !recentIds.has(c.id))
			.sort((a, b) => a.label.localeCompare(b.label))
			.map((c, i) => (i === 0 && recent.length ? { ...c, group: 'All commands' } : c));
		return { items: [...recent, ...rest], query };
	}
	return { items: [...commands, ...settings], query, emptyMessage: 'No matching commands or settings' };
}

/** Default mode: open editors and workspaces. */
function quickOpenItems(app: Application, query: string): QuickPickSource<QuickPickItem> {
	const editors = app.editorArea.viewIds
		.map((viewId) => ({ viewId, document: app.editorArea.documentOfView(viewId) }))
		.filter((e) => e.document)
		.map<QuickPickItem>(({ viewId, document }) => ({
			id: `editor:${viewId}`,
			label: `${document!.dirty ? '● ' : ''}${document!.title}`,
			description: app.editors.get(document!.typeId)?.label,
			group: 'Open editors'
		}));
	const workspaces = app.workspaces.all().map<QuickPickItem>((w, i) => ({
		id: `workspace:${w.id}`,
		label: `Layout: ${w.label}`,
		description: w.id === app.workbench.activeWorkspaceId ? 'current' : undefined,
		group: i === 0 ? 'Layouts' : undefined
	}));
	const hint: QuickPickItem = {
		id: 'hint:commands',
		label: 'Type > to search commands and settings',
		group: editors.length ? undefined : 'Help'
	};
	return {
		items: query.trim() ? [...editors, ...fileItems(app, query), ...workspaces] : [...editors, ...workspaces, hint],
		query: /[\\/]/.test(query) ? query.replace(/\\/g, '/') : query,
		emptyMessage: fileIndex?.loading ? 'Listing project files…' : 'No matching editors, files or layouts'
	};
}

async function show(app: Application, initialValue: string): Promise<void> {
	const picked = await app.quickInput.show({
		placeholder: 'Search files by name, open editors and layouts. Type “>” for commands',
		value: initialValue,
		matchOnDescription: false,
		items: (value) =>
			value.startsWith(COMMAND_PREFIX)
				? commandItems(app, value.slice(COMMAND_PREFIX.length))
				: quickOpenItems(app, value)
	});
	if (!picked) return;
	const [kind, ...rest] = picked.id.split(':');
	const target = rest.join(':');
	switch (kind) {
		case 'command':
			rememberCommand(target);
			await app.run(target);
			break;
		case 'setting':
			await app.run('preferences.openSettings', target);
			break;
		case 'editor':
			app.editorArea.activate(target);
			break;
		case 'file':
			if (app.project.root) await app.run('file.openPath', join(app.project.root, ...target.split('/')));
			break;
		case 'workspace':
			app.workbench.switchWorkspace(target);
			break;
		case 'hint':
			void show(app, COMMAND_PREFIX);
			break;
	}
}

export const showCommandPalette = (app: Application) => show(app, COMMAND_PREFIX);
export const showQuickOpen = (app: Application) => show(app, '');
