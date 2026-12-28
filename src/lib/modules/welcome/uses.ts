/** What people use CreaCore for: the choices of the first start. */
export interface Use {
	id: 'pictures' | 'video' | 'music' | 'notes' | 'documents' | 'code' | 'data' | 'models' | 'minecraft';
	title: string;
	text: string;
	/** Extensions that count for it, in lower case. */
	files: string[];
	/** Kinds that hardly anybody has by accident: one file is enough. */
	telling?: string[];
	/** Names of files that say the same, in lower case. */
	names?: string[];
	/** The plugins it turns on, apart from what is on anyway. */
	modules: string[];
}

export const USES: Use[] = [
	{
		id: 'pictures',
		title: 'Pictures and photos',
		text: 'Edit photos, draw, make icons and vector art.',
		files: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'avif', 'tif', 'tiff', 'svg'],
		telling: ['psd', 'xcf', 'kra', 'ai', 'cr2', 'cr3', 'nef', 'arw', 'dng'],
		modules: ['media-library', 'icons-fonts', 'automations']
	},
	{
		id: 'video',
		title: 'Video and recording',
		text: 'Cut clips, add captions and record your screen.',
		files: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv'],
		telling: ['ccvideo', 'prproj', 'kdenlive', 'drp'],
		modules: ['media-library']
	},
	{
		id: 'music',
		title: 'Music and sound',
		text: 'Trim and mix sound, and look at notes.',
		files: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff'],
		telling: ['mid', 'midi', 'flp', 'als'],
		modules: ['midi']
	},
	{
		id: 'notes',
		title: 'Notes and ideas',
		text: 'Write linked notes, plan tasks and draw diagrams.',
		files: ['md'],
		telling: ['canvas', 'excalidraw', 'drawio', 'mmd'],
		modules: ['diagrams']
	},
	{
		id: 'documents',
		title: 'Documents and books',
		text: 'Read PDFs, e-books, saved mail and calendars.',
		files: ['pdf', 'docx', 'doc', 'odt', 'pptx', 'rtf'],
		telling: ['epub', 'eml', 'ics'],
		modules: ['ebooks', 'mail', 'calendar']
	},
	{
		id: 'code',
		title: 'Code and websites',
		text: 'Write code, run scripts and use Git.',
		files: ['js', 'jsx', 'ts', 'tsx', 'svelte', 'vue', 'html', 'css', 'scss', 'php', 'py', 'java', 'kt', 'rs', 'go', 'c', 'cpp', 'h', 'cs', 'lua', 'rb', 'swift', 'sh', 'ps1'],
		names: ['package.json', 'cargo.toml', 'pom.xml', 'build.gradle', 'pyproject.toml', 'go.mod'],
		modules: ['scripts', 'snippets', 'templates', 'api-client']
	},
	{
		id: 'data',
		title: 'Tables and data',
		text: 'Open spreadsheets, databases and notebooks.',
		files: ['csv', 'tsv', 'xlsx', 'xls', 'ods'],
		telling: ['ipynb', 'sqlite', 'sqlite3', 'parquet'],
		modules: ['notebooks']
	},
	{
		id: 'models',
		title: '3D models',
		text: 'View models, and build your own from blocks.',
		files: ['obj', 'stl', 'fbx', 'gltf', 'glb', '3mf', 'ply'],
		telling: ['blend', 'bbmodel'],
		modules: ['blockbench']
	},
	{
		id: 'minecraft',
		title: 'Minecraft',
		text: 'Make resource packs, datapacks and structures.',
		files: [],
		telling: ['mcfunction', 'schem', 'schematic', 'litematic', 'nbt', 'mcstructure', 'mcpack', 'mcworld'],
		names: ['pack.mcmeta', 'level.dat'],
		modules: ['resource-pack', 'datapacks', 'nbt', 'blockbench']
	}
];

/** What the native side counted (`project/scan.rs`). */
export interface FileKinds {
	extensions: Record<string, number>;
	names: Record<string, number>;
	files: number;
	complete: boolean;
}

/** The names to ask about. */
export const TELLING_NAMES = USES.flatMap((use) => use.names ?? []);

/** Fewer files of an everyday kind say nothing yet. */
const ENOUGH = 5;

/** How many files there are for each use, only for those that seem to matter to the person. */
export function suggestUses(found: FileKinds): Map<Use['id'], number> {
	const sum = (keys: string[] | undefined, counts: Record<string, number>) => (keys ?? []).reduce((n, key) => n + (counts[key] ?? 0), 0);
	const out = new Map<Use['id'], number>();
	for (const use of USES) {
		const telling = sum(use.telling, found.extensions) + sum(use.names, found.names);
		const all = telling + sum(use.files, found.extensions);
		if (telling || all >= ENOUGH) out.set(use.id, all);
	}
	return out;
}

/** The plugins for some uses, each once. */
export const modulesFor = (uses: Iterable<string>): string[] => {
	const chosen = new Set(uses);
	return [...new Set(USES.filter((use) => chosen.has(use.id)).flatMap((use) => use.modules))];
};
