import { basename, extname } from '#lib/core/paths/paths.ts';

/** What a file holds, for icon collections that show a kind instead of each type. */
export type FileKind =
	| 'code' | 'web' | 'style' | 'image' | 'data' | 'audio' | 'video' | 'archive' | 'table' | 'terminal' | 'font' | 'text' | 'settings'
	| 'model' | 'lock' | 'book' | 'diagram' | 'mail' | 'calendar' | 'database' | 'game' | 'notebook' | 'slides' | 'program' | 'file';

const EXTENSIONS: [FileKind, string][] = [
	['code', 'ts mts cts tsx js jsx mjs cjs rs py pyw go java kt kts c h cc cpp cxx hh hpp hxx ino pyi cs fs rb php swift lua dart zig r jl scala groovy ex exs erl hs clj pl vb sql glsl hlsl wgsl vert frag'],
	['web', 'html htm xhtml svelte vue astro xml xsd xsl http rest'],
	['style', 'css scss sass less pcss postcss'],
	['image', 'png jpg jpeg jfif gif bmp webp tiff tif ico icns svg heic heif avif jxl psd tga qoi raw cr2 cr3 nef arw dng raf orf rw2 3fr crw dcr erf hif iiq kdc mrw nrw pef sr2 srf srw x3f pbm pgm pnm ppm psb'],
	['data', 'json jsonc json5 jsonl ndjson geojson webmanifest jem jpm mcmeta yaml yml toml'],
	['audio', 'mp3 wav flac ogg oga opus aac m4a aiff aif wma mid midi'],
	['video', 'mp4 mkv webm mov avi m4v mpg mpeg m2ts wmv flv ogv 3gp ccvideo'],
	['archive', 'zip 7z rar tar gz tgz bz2 xz zst jar mrpack mcpack mcaddon mcworld'],
	['table', 'csv tsv tab xlsx xlsm xls ods'],
	['terminal', 'sh bash zsh ps1 psm1 psd1 bat cmd mcfunction'],
	['font', 'ttf otf woff woff2'],
	['text', 'md markdown mdown mkd mdx diff patch txt rst tex pdf doc docx odt rtf log'],
	['settings', 'ini cfg conf env properties plist cmake mk editorconfig gitignore gitattributes'],
	['model', 'glb gltf obj mtl stl ply fbx dae 3mf usdz blend bbmodel step stp'],
	['lock', 'lock pem key crt cer pfx'],
	['book', 'epub mobi azw3 fb2 cbz cbr'],
	['diagram', 'drawio dio excalidraw canvas mmd mermaid'],
	['mail', 'eml msg mbox'],
	['calendar', 'ics'],
	['database', 'db sqlite sqlite3 db3 s3db sl3 gpkg'],
	['game', 'nbt schem schematic litematic mcstructure mca'],
	['notebook', 'ipynb'],
	['slides', 'pptx ppt odp'],
	['program', 'exe msi dll apk appx msix com scr lnk']
];
const BY_EXTENSION = new Map<string, FileKind>(EXTENSIONS.flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind] as const)));
const BY_NAME: Record<string, FileKind> = {
	'.gitignore': 'settings',
	'.gitattributes': 'settings',
	'.editorconfig': 'settings',
	'.env': 'lock',
	dockerfile: 'settings',
	makefile: 'terminal'
};

export const FILE_KINDS: FileKind[] = [...EXTENSIONS.map(([kind]) => kind), 'file'];

export function kindOf(name: string): FileKind {
	const base = basename(name).toLowerCase();
	return BY_NAME[base] ?? BY_EXTENSION.get(extname(base)) ?? 'file';
}
