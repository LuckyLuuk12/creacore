/**
 * Which part of the tutorial is about a button. Only names, as the app loads
 * this at the start; the texts (`topics.ts`) load with the tutorial.
 */

/** The start of a button's id, up to a dot, and the topic. The longest one that fits counts. */
export const BUTTON_TOPICS: Record<string, string> = {
	menu: 'palette',
	'workbench.themeEditor': 'theme',
	'workbench.theme': 'theme',
	'workbench.workspace': 'layout',
	'workbench.bottomPanel': 'layout',
	'workbench.activeEditor': 'layout',
	'workbench.settings': 'shortcuts',
	'workbench.notifications': 'layout',
	'workbench.progress': 'layout',
	watermark: 'palette',
	openEditors: 'layout',
	explorer: 'explorer',
	files: 'files',
	search: 'search',
	localHistory: 'history',
	graphics: 'image',
	colors: 'image',
	compare: 'compare',
	vector: 'vector',
	video: 'video',
	'video.media': 'video',
	audio: 'sound',
	recorder: 'recorder',
	blockbench: 'model',
	diagram: 'diagrams',
	mermaid: 'diagrams',
	boards: 'boards',
	editor: 'code',
	markdown: 'notes',
	notes: 'links',
	tasks: 'tasks',
	documents: 'pdf',
	ebooks: 'ebooks',
	notebook: 'notebooks',
	data: 'data',
	tables: 'tables',
	hex: 'hex',
	log: 'logs',
	calendar: 'calendar',
	midi: 'midi',
	mediaLibrary: 'media',
	git: 'git',
	terminal: 'terminal',
	scripts: 'scripts',
	vscode: 'extensions',
	nbt: 'nbt',
	advancement: 'datapacks',
	loot: 'datapacks',
	recipe: 'datapacks',
	tag: 'datapacks',
	resourcePack: 'resource-pack',
	sync: 'sync',
	accounts: 'accounts',
	spotify: 'spotify',
	discord: 'discord'
};

/** The topic of a button, or undefined when the tutorial has nothing about it. */
export function topicOfButton(id: string): string | undefined {
	const parts = id.split('.');
	for (let n = parts.length; n > 0; n--) {
		const topic = BUTTON_TOPICS[parts.slice(0, n).join('.')];
		if (topic) return topic;
	}
	return undefined;
}
