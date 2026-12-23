import type { Extension } from '@codemirror/state';
import { basename, extname } from '#lib/core/paths/paths.ts';

/**
 * Syntax support per file type. Grammars load on demand, so opening a
 * Markdown file does not download the Rust grammar.
 */
interface LanguageEntry {
	id: string;
	label: string;
	extensions: string[];
	names?: string[];
	load: () => Promise<Extension>;
}

/** A CodeMirror 5 style mode from @codemirror/legacy-modes, by export name. */
const legacy = async (name: string, mode: () => Promise<Record<string, unknown>>): Promise<Extension> => {
	const [{ StreamLanguage }, m] = await Promise.all([import('@codemirror/language'), mode()]);
	return StreamLanguage.define(m[name] as Parameters<typeof StreamLanguage.define>[0]);
};

const LANGUAGES: LanguageEntry[] = [
	{ id: 'typescript', label: 'TypeScript', extensions: ['ts', 'mts', 'cts'], load: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true }) },
	{ id: 'tsx', label: 'TypeScript JSX', extensions: ['tsx'], load: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }) },
	{ id: 'javascript', label: 'JavaScript', extensions: ['js', 'mjs', 'cjs'], load: async () => (await import('@codemirror/lang-javascript')).javascript() },
	{ id: 'jsx', label: 'JavaScript JSX', extensions: ['jsx'], load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }) },
	{ id: 'json', label: 'JSON', extensions: ['json', 'jsonc', 'json5', 'webmanifest', 'jem', 'jpm'], names: ['.prettierrc', '.eslintrc', 'tsconfig.json'], load: async () => (await import('@codemirror/lang-json')).json() },
	{ id: 'html', label: 'HTML', extensions: ['html', 'htm', 'xhtml'], load: async () => (await import('@codemirror/lang-html')).html() },
	// Svelte and Vue: HTML with script and style blocks is close enough for highlighting.
	{ id: 'svelte', label: 'Svelte', extensions: ['svelte', 'vue', 'astro'], load: async () => (await import('@codemirror/lang-html')).html({ autoCloseTags: true }) },
	{ id: 'css', label: 'CSS', extensions: ['css', 'scss', 'less', 'pcss', 'postcss'], load: async () => (await import('@codemirror/lang-css')).css() },
	{ id: 'markdown', label: 'Markdown', extensions: ['md', 'markdown', 'mdx'], load: async () => (await import('@codemirror/lang-markdown')).markdown() },
	{ id: 'python', label: 'Python', extensions: ['py', 'pyw', 'pyi'], load: async () => (await import('@codemirror/lang-python')).python() },
	{ id: 'rust', label: 'Rust', extensions: ['rs'], load: async () => (await import('@codemirror/lang-rust')).rust() },
	{ id: 'yaml', label: 'YAML', extensions: ['yaml', 'yml'], load: async () => (await import('@codemirror/lang-yaml')).yaml() },
	{ id: 'xml', label: 'XML', extensions: ['xml', 'svg', 'xsd', 'xsl', 'plist', 'csproj', 'props'], load: async () => (await import('@codemirror/lang-xml')).xml() },
	{ id: 'sql', label: 'SQL', extensions: ['sql'], load: async () => (await import('@codemirror/lang-sql')).sql() },
	{ id: 'cpp', label: 'C / C++', extensions: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'ino'], load: async () => (await import('@codemirror/lang-cpp')).cpp() },
	{ id: 'java', label: 'Java', extensions: ['java'], load: async () => (await import('@codemirror/lang-java')).java() },
	{ id: 'go', label: 'Go', extensions: ['go'], load: async () => (await import('@codemirror/lang-go')).go() },
	{ id: 'php', label: 'PHP', extensions: ['php'], load: async () => (await import('@codemirror/lang-php')).php() },
	{ id: 'toml', label: 'TOML', extensions: ['toml'], names: ['cargo.lock'], load: () => legacy('toml', () => import('@codemirror/legacy-modes/mode/toml')) },
	{ id: 'shell', label: 'Shell', extensions: ['sh', 'bash', 'zsh'], names: ['.bashrc', '.zshrc', '.profile'], load: () => legacy('shell', () => import('@codemirror/legacy-modes/mode/shell')) },
	{ id: 'powershell', label: 'PowerShell', extensions: ['ps1', 'psm1', 'psd1'], load: () => legacy('powerShell', () => import('@codemirror/legacy-modes/mode/powershell')) },
	{ id: 'http', label: 'HTTP Requests', extensions: ['http', 'rest'], load: () => legacy('http', () => import('@codemirror/legacy-modes/mode/http')) },
	{ id: 'lua', label: 'Lua', extensions: ['lua'], load: () => legacy('lua', () => import('@codemirror/legacy-modes/mode/lua')) },
	{ id: 'ruby', label: 'Ruby', extensions: ['rb'], names: ['gemfile', 'rakefile'], load: () => legacy('ruby', () => import('@codemirror/legacy-modes/mode/ruby')) },
	{ id: 'swift', label: 'Swift', extensions: ['swift'], load: () => legacy('swift', () => import('@codemirror/legacy-modes/mode/swift')) },
	{ id: 'csharp', label: 'C#', extensions: ['cs'], load: () => legacy('csharp', () => import('@codemirror/legacy-modes/mode/clike')) },
	{ id: 'kotlin', label: 'Kotlin', extensions: ['kt', 'kts'], load: () => legacy('kotlin', () => import('@codemirror/legacy-modes/mode/clike')) },
	{ id: 'dart', label: 'Dart', extensions: ['dart'], load: () => legacy('dart', () => import('@codemirror/legacy-modes/mode/clike')) },
	{ id: 'glsl', label: 'GLSL', extensions: ['glsl', 'vert', 'frag', 'wgsl', 'hlsl'], load: () => legacy('shader', () => import('@codemirror/legacy-modes/mode/clike')) },
	{ id: 'dockerfile', label: 'Dockerfile', extensions: ['dockerfile'], names: ['dockerfile'], load: () => legacy('dockerFile', () => import('@codemirror/legacy-modes/mode/dockerfile')) },
	{ id: 'ini', label: 'INI', extensions: ['ini', 'cfg', 'conf', 'properties', 'env'], names: ['.env', '.editorconfig', '.gitconfig', '.npmrc'], load: () => legacy('properties', () => import('@codemirror/legacy-modes/mode/properties')) },
	{ id: 'diff', label: 'Diff', extensions: ['diff', 'patch'], load: () => legacy('diff', () => import('@codemirror/legacy-modes/mode/diff')) },
	{ id: 'mcfunction', label: 'Minecraft Function', extensions: ['mcfunction'], load: async () => (await import('#lib/modules/datapacks/mode.ts')).mcfunction },
	{ id: 'cmake', label: 'CMake', extensions: ['cmake'], names: ['cmakelists.txt'], load: () => legacy('cmake', () => import('@codemirror/legacy-modes/mode/cmake')) }
];

export function languageOf(path: string | undefined): { id: string; label: string; load: () => Promise<Extension> } | undefined {
	if (!path) return undefined;
	const name = basename(path).toLowerCase();
	const ext = extname(path);
	return LANGUAGES.find((l) => l.names?.includes(name)) ?? LANGUAGES.find((l) => l.extensions.includes(ext));
}

/** Extensions of every language the code editor colours. */
export function codeExtensions(): string[] {
	return LANGUAGES.flatMap((l) => l.extensions);
}
