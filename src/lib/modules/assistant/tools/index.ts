import type { Application } from '#lib/app/application.svelte.ts';
import type { ToolInfo } from '../wire';
import { appTools } from './app';
import { boardTools } from './boards';
import { fileTools } from './files';
import { pictureTools } from './pictures';
import { tableTools } from './tables';
import type { Tool } from './tool';
import { videoTools } from './video';

/** In a fixed order: services remember what they were sent as long as its start stays the same. */
const ALL: readonly Tool[] = [...fileTools, ...appTools, ...boardTools, ...tableTools, ...pictureTools, ...videoTools];

/** Tools for an editor that is turned off are left out. */
const NEEDS: Record<string, string> = { read_board: 'boards', edit_board: 'boards', read_table: 'tables', query_database: 'tables', edit_table: 'tables', read_video_edit: 'video', edit_video: 'video' };

/** The tools an AI gets now. `outside`: a program that is not the chat, which gets no commands to run. */
export function toolsFor(app: Application, outside = false): Tool[] {
	const { settings, modules } = app;
	return ALL.filter((tool) => {
		if (tool.kind === 'run') return !outside && settings.get('assistant.commands');
		if (tool.kind === 'edit' && !settings.get('assistant.edits')) return false;
		if (tool.name === 'view_image' && !settings.get('assistant.pictures')) return false;
		return !NEEDS[tool.name] || modules.isEnabled(NEEDS[tool.name]!);
	});
}

export const infoOf = ({ name, description, input }: Tool): ToolInfo => ({ name, description, input });
