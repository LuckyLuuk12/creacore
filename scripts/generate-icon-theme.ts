/**
 * Builds the compact file icon manifest used by the "Material" icon theme
 * from the material-icon-theme package (MIT, Material Extensions).
 *
 * Run with `bun scripts/generate-icon-theme.ts` after updating the package.
 * Output: src/lib/core/icons/material-manifest.json
 */
import { readFileSync, writeFileSync } from 'node:fs';

type Map = Record<string, string>;
const source = JSON.parse(readFileSync('node_modules/material-icon-theme/dist/material-icons.json', 'utf8')) as {
	iconDefinitions: Record<string, { iconPath: string }>;
	fileExtensions: Map;
	fileNames: Map;
	folderNames: Map;
	folderNamesExpanded: Map;
	languageIds: Map;
	light: { fileExtensions?: Map; fileNames?: Map; folderNames?: Map; folderNamesExpanded?: Map; languageIds?: Map };
	file: string;
	folder: string;
	folderExpanded: string;
};

/** VS Code's default extensions per language id, for languages the theme maps by id. */
const LANGUAGE_EXTENSIONS: Record<string, string> = {
	typescript: 'ts mts cts',
	typescriptreact: 'tsx',
	javascript: 'js mjs cjs',
	javascriptreact: 'jsx',
	json: 'json',
	jsonc: 'jsonc',
	json5: 'json5',
	jsonl: 'jsonl',
	yaml: 'yaml yml',
	xml: 'xml xsd xsl',
	toml: 'toml',
	html: 'html htm',
	css: 'css',
	scss: 'scss',
	sass: 'sass',
	less: 'less',
	markdown: 'md markdown',
	python: 'py pyw pyi',
	rust: 'rs',
	go: 'go',
	java: 'java',
	c: 'c h',
	cpp: 'cpp cc cxx hpp hh hxx',
	csharp: 'cs',
	php: 'php',
	ruby: 'rb',
	lua: 'lua',
	swift: 'swift',
	dart: 'dart',
	svelte: 'svelte',
	vue: 'vue',
	sql: 'sql',
	shellscript: 'sh bash zsh',
	powershell: 'ps1 psm1 psd1',
	bat: 'bat cmd',
	plaintext: 'txt',
	log: 'log',
	csv: 'csv',
	tsv: 'tsv',
	svg: 'svg',
	pdf: 'pdf',
	dockerfile: 'dockerfile',
	ini: 'ini cfg',
	diff: 'diff patch',
	r: 'r',
	haskell: 'hs',
	elixir: 'ex exs',
	erlang: 'erl',
	clojure: 'clj cljs',
	fsharp: 'fs fsx',
	groovy: 'groovy',
	scala: 'scala',
	perl: 'pl pm',
	tex: 'tex',
	latex: 'latex',
	graphql: 'graphql gql',
	glsl: 'glsl vert frag',
	hlsl: 'hlsl',
	wgsl: 'wgsl',
	vb: 'vb',
	coffeescript: 'coffee',
	'objective-c': 'm',
	'objective-cpp': 'mm',
	proto: 'proto',
	jupyter: 'ipynb',
	makefile: 'mk'
};

const used = new Set<string>();
const pick = (map: Map | undefined, keep: (key: string) => boolean = () => true): Map => {
	const out: Map = {};
	for (const [key, icon] of Object.entries(map ?? {})) {
		if (!keep(key)) continue;
		out[key.toLowerCase()] = icon;
		used.add(icon);
	}
	return out;
};
const fromLanguages = (ids: Map | undefined): Map => {
	const out: Map = {};
	for (const [id, icon] of Object.entries(ids ?? {})) {
		for (const ext of (LANGUAGE_EXTENSIONS[id] ?? '').split(' ').filter(Boolean)) {
			out[ext] = icon;
			used.add(icon);
		}
	}
	return out;
};
// Folder names come with variants (".src", "_src", "__src__"); the app normalizes names instead.
const plainFolder = (name: string) => !/^[._-]|^__.*__$/.test(name);

const manifest = {
	file: source.file,
	folder: source.folder,
	folderExpanded: source.folderExpanded,
	extensions: { ...fromLanguages(source.languageIds), ...pick(source.fileExtensions) },
	names: pick(source.fileNames),
	folders: pick(source.folderNames, plainFolder),
	foldersExpanded: pick(source.folderNamesExpanded, plainFolder),
	light: {
		extensions: { ...fromLanguages(source.light.languageIds), ...pick(source.light.fileExtensions) },
		names: pick(source.light.fileNames),
		folders: pick(source.light.folderNames, plainFolder),
		foldersExpanded: pick(source.light.folderNamesExpanded, plainFolder)
	}
};
for (const icon of [source.file, source.folder, source.folderExpanded]) used.add(icon);

// Icon ids to file names (most are "<id>.svg"; record the exceptions).
const files: Map = {};
for (const icon of used) {
	const path = source.iconDefinitions[icon]?.iconPath;
	if (!path) continue;
	const file = path.split('/').pop()!.replace(/\.svg$/, '');
	if (file !== icon) files[icon] = file;
}

writeFileSync('src/lib/core/icons/material-manifest.json', JSON.stringify({ ...manifest, files }));
console.log(`material manifest: ${Object.keys(manifest.extensions).length} extensions, ${Object.keys(manifest.names).length} names, ${Object.keys(manifest.folders).length} folders, ${used.size} icons`);
