/**
 * VS Code language identifiers of files: extensions register their
 * features for these (`typescriptreact`, `shellscript`, ...), which are not
 * always the names CreaCore's highlighter uses.
 */
import { matchGlob } from './glob';
import type { ExtensionManifest } from './registry';

const BY_EXTENSION: Record<string, string> = {
	ts: 'typescript',
	mts: 'typescript',
	cts: 'typescript',
	tsx: 'typescriptreact',
	js: 'javascript',
	mjs: 'javascript',
	cjs: 'javascript',
	jsx: 'javascriptreact',
	json: 'json',
	jsonc: 'jsonc',
	json5: 'json5',
	webmanifest: 'json',
	jem: 'json',
	jpm: 'json',
	html: 'html',
	htm: 'html',
	xhtml: 'html',
	svelte: 'svelte',
	vue: 'vue',
	astro: 'astro',
	css: 'css',
	scss: 'scss',
	sass: 'sass',
	less: 'less',
	pcss: 'postcss',
	postcss: 'postcss',
	md: 'markdown',
	markdown: 'markdown',
	mdx: 'mdx',
	py: 'python',
	pyw: 'python',
	pyi: 'python',
	rs: 'rust',
	yaml: 'yaml',
	yml: 'yaml',
	xml: 'xml',
	svg: 'xml',
	xsd: 'xml',
	xsl: 'xsl',
	csproj: 'xml',
	props: 'xml',
	sql: 'sql',
	c: 'c',
	h: 'c',
	cpp: 'cpp',
	cc: 'cpp',
	cxx: 'cpp',
	hpp: 'cpp',
	hh: 'cpp',
	hxx: 'cpp',
	ino: 'cpp',
	java: 'java',
	go: 'go',
	php: 'php',
	toml: 'toml',
	sh: 'shellscript',
	bash: 'shellscript',
	zsh: 'shellscript',
	ps1: 'powershell',
	psm1: 'powershell',
	psd1: 'powershell',
	lua: 'lua',
	rb: 'ruby',
	swift: 'swift',
	cs: 'csharp',
	kt: 'kotlin',
	kts: 'kotlin',
	dart: 'dart',
	glsl: 'glsl',
	vert: 'glsl',
	frag: 'glsl',
	wgsl: 'wgsl',
	hlsl: 'hlsl',
	dockerfile: 'dockerfile',
	ini: 'ini',
	cfg: 'ini',
	conf: 'ini',
	properties: 'properties',
	env: 'dotenv',
	diff: 'diff',
	patch: 'diff',
	cmake: 'cmake',
	txt: 'plaintext',
	log: 'log',
	bat: 'bat',
	cmd: 'bat',
	fs: 'fsharp',
	zig: 'zig',
	nim: 'nim',
	ex: 'elixir',
	exs: 'elixir',
	erl: 'erlang',
	hs: 'haskell',
	ml: 'ocaml',
	clj: 'clojure',
	r: 'r',
	jl: 'julia',
	pl: 'perl',
	scala: 'scala',
	gd: 'gdscript',
	tf: 'terraform',
	prisma: 'prisma',
	graphql: 'graphql',
	gql: 'graphql',
	proto: 'proto3',
	tex: 'latex',
	bib: 'bibtex'
};

const BY_NAME: Record<string, string> = {
	dockerfile: 'dockerfile',
	makefile: 'makefile',
	'cmakelists.txt': 'cmake',
	'.bashrc': 'shellscript',
	'.zshrc': 'shellscript',
	'.profile': 'shellscript',
	'.env': 'dotenv',
	gemfile: 'ruby',
	rakefile: 'ruby',
	'tsconfig.json': 'jsonc',
	'jsconfig.json': 'jsonc',
	'.eslintrc': 'jsonc',
	'.prettierrc': 'json',
	'settings.json': 'jsonc',
	'cargo.lock': 'toml',
	'.editorconfig': 'properties',
	'.gitignore': 'ignore'
};

interface ContributedLanguage {
	id: string;
	extensions?: string[];
	filenames?: string[];
	filenamePatterns?: string[];
}

/** Languages the extensions add (or extend): their file extensions, names and patterns. */
export function contributedLanguages(manifests: ExtensionManifest[]): ContributedLanguage[] {
	const out: ContributedLanguage[] = [];
	for (const manifest of manifests) {
		const list = (manifest.contributes as { languages?: unknown } | undefined)?.languages;
		if (!Array.isArray(list)) continue;
		for (const l of list as ContributedLanguage[]) if (l && typeof l.id === 'string') out.push(l);
	}
	return out;
}

/** The VS Code language id of a file. */
export function languageIdOf(path: string, contributed: ContributedLanguage[] = []): string {
	const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? '';
	// Extensions: the most specific match wins (".d.ts" over ".ts").
	let best: { id: string; length: number } | undefined;
	for (const l of contributed) {
		if (l.filenames?.some((f) => f.toLowerCase() === name)) return l.id;
		for (const ext of l.extensions ?? []) {
			const e = ext.toLowerCase();
			if (name.endsWith(e) && (!best || e.length > best.length)) best = { id: l.id, length: e.length };
		}
		if (!best && l.filenamePatterns?.some((p) => matchGlob(p, path))) best = { id: l.id, length: 0 };
	}
	if (best) return best.id;
	if (BY_NAME[name]) return BY_NAME[name];
	const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
	return BY_EXTENSION[ext] ?? 'plaintext';
}
