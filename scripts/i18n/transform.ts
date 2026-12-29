/**
 * Puts `t()` around the texts people see, while building (docs/decisions/0071).
 * It knows them by their place: text and labels in the markup of components,
 * and properties such as `title` and `description` in code. Texts elsewhere,
 * such as in a list of words, need a `t()` in the source.
 *
 * Lines stay where they are, so errors still point at the right one.
 */
import { parse as parseSvelte } from 'svelte/compiler';
import { parseSync } from 'vite';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/** Properties and attributes that hold a text for people. */
const TEXT_KEYS = new Set([
	'title', 'label', 'description', 'message', 'detail', 'placeholder', 'tooltip', 'okLabel', 'cancelLabel', 'confirmLabel', 'hint', 'needsText', 'emptyText', 'heading', 'subtitle', 'help', 'note', 'warning', 'menu', 'viewLabel'
]);
const ATTRIBUTES = new Set([...TEXT_KEYS, 'aria-label', 'alt', 'text', 'empty', 'unit']);
ATTRIBUTES.delete('menu');
TEXT_KEYS.delete('menu');
/** Names of plugins, themes and the like are texts only in these files. */
const NAMED = /modules\/[\w-]+\/(about|index)\.ts$/;
const SITE = /\/(site)\//;
/** Text in these is code or keys. */
const VERBATIM = new Set(['pre', 'code', 'kbd', 'style', 'script', 'textarea']);
const NOTIFY = new Set(['info', 'warn', 'error', 'success']);
/** Several words that start as a sentence does: for people wherever it stands, except where code compares or logs it. */
const SENTENCE = /^[A-Z][a-z']+(,? [\w"'({[“]|…$)/;
/** One word with a capital, such as 'Folder'. */
const WORD = /^[A-Z][a-z]+$/;
/** Files in which such words are values: names of keys, parts of file formats, and what is written into files. */
const VALUES =
	/\/(core\/(keybindings|platform|icons|ml)\/|app\/(native|demo-fs|external-files)\.|datapacks\/(check|mcfunction|versions)|diagrams\/(drawio|excalidraw)|documents\/pdf\/(objects|pdf-write)|image\/(psd|layered-png)|spotify\/api|modules\/nbt\/(?!.*svelte$)|vscode\/(manifest|grammars|host\/)|markdown\/meta-bind|scripts\/scripts|blockbench\/format|templates\/builtin|midi\/midi|calendar\/ics|mail\/)/;
const COMPARES = /^(includes|startsWith|endsWith|indexOf|has|get|set|delete|split|replace|replaceAll|match|test|querySelector|querySelectorAll|getItem|setItem|fill|mark|debug|scoped|log|createElement)$/;
const LOGS = /^(log|logs|logger|console|performance)$/;
/** The value of these is for code: a default folder must keep its name in another language. */
const CODE_KEYS = new Set(['key', 'keybinding', 'id', 'type', 'kind', 'mode', 'family', 'default']);
/** What an AI reads stays English: only what stands in a `t()` is for people. */
const FOR_AI = /modules\/assistant\/(tools\/|prompt\.|told\.|mcp\.|run-tool\.)/;
/** Thrown when a person stops something; code looks for the word. */
const STOPPED = /cancelled$/i;
const HAS_WORD = /\p{L}{2}/u;

export interface Result {
	code: string;
	/** The English texts found, in order. */
	texts: string[];
}

/** Not tests, workers, and code that runs apart from the interface (in the frame of a plugin its exact text matters, for its hash). */
export function wanted(id: string): boolean {
	const path = id.replaceAll('\\', '/');
	return /\/src\/(lib|routes)\/.*\.(svelte|ts)$/.test(path) && !/\.(test|worker|d)\.ts$|\/lib\/i18n\/|worker\.ts$|\/site\/(terms|privacy)\/|\/lib\/core\/(services|commands|persistence|context|lifecycle|events)\/|vscode\/host\/(api|node-host|protocol|binary|webview)\.|plugin-host\/frame\.|nbt\/structure\.|discord\/presence\./.test(path);
}

export function transform(code: string, id: string): Result | undefined {
	const path = id.replaceAll('\\', '/');
	const texts: string[] = [];
	/** The small examples of the website use their words as values too: those are translated where they show. */
	const example = /\/site\/previews\//.test(path);
	const edits: { start: number; end: number; text: string }[] = [];
	const site = SITE.test(path);
	const forAi = FOR_AI.test(path);
	const keys = new Set(TEXT_KEYS);
	const words = !VALUES.test(path);
	if (site) keys.add('text');
	if (NAMED.test(path)) keys.add('name').add('category');

	const newlines = (from: number, to: number) => '\n'.repeat(code.slice(from, to).split('\n').length - 1);
	const call = (text: string, values: string[], start: number, end: number) => {
		texts.push(text);
		const inside = values.reduce((n, v) => n + v.split('\n').length - 1, 0);
		return `__t(${[JSON.stringify(text), ...values].join(', ')}${newlines(start, end).slice(inside)})`;
	};
	/** The source of a node, with the changes made inside it. */
	const source = (node: Node): string => {
		const inner: typeof edits = edits.filter((e) => e.start >= node.start && e.end <= node.end).sort((a, b) => a.start - b.start);
		let out = '';
		let at = node.start;
		for (const e of inner) {
			out += code.slice(at, e.start) + e.text;
			at = e.end;
		}
		for (const e of inner) edits.splice(edits.indexOf(e), 1);
		return out + code.slice(at, node.end);
	};
	const seen = new Set<Node>();
	/** Whether the node being looked at is in the markup of a component. */
	let inMarkup = false;

	/** This expression ends up in front of people: its texts are translated. */
	function mark(node: Node): void {
		if (!node || forAi || seen.has(node)) return;
		switch (node.type) {
			case 'Literal':
			case 'StringLiteral':
				// A lone small word in code is more often a value ('file') than a text.
				if (typeof node.value === 'string' && HAS_WORD.test(node.value) && (inMarkup || !/^[a-z][\w.:/#-]*$/.test(node.value))) {
					seen.add(node);
					edits.push({ start: node.start, end: node.end, text: call(node.value, [], node.start, node.end) });
				}
				return;
			case 'TemplateLiteral': {
				seen.add(node);
				for (const e of node.expressions) {
					mark(e);
					walk(e);
				}
				const cooked = node.quasis.map((q: Node) => q.value.cooked as string);
				if (!HAS_WORD.test(cooked.join(' '))) return;
				const text = cooked.reduce((all: string, part: string, i: number) => all + (i ? `{${i - 1}}` : '') + part, '');
				edits.push({ start: node.start, end: node.end, text: call(text, node.expressions.map(source), node.start, node.end) });
				return;
			}
			case 'ConditionalExpression':
				mark(node.consequent);
				mark(node.alternate);
				return;
			case 'LogicalExpression':
				if (node.operator !== '&&') mark(node.left);
				mark(node.right);
				return;
			case 'BinaryExpression':
				if (node.operator === '+') {
					mark(node.left);
					mark(node.right);
				}
				return;
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
			case 'TSNonNullExpression':
				return mark(node.expression);
			case 'ArrowFunctionExpression':
				if (node.body.type === 'BlockStatement') returns(node.body);
				else mark(node.body);
				return;
			case 'CallExpression':
				// $derived(x) and $derived.by(() => x)
				if (/^\$(state|derived)$/.test(node.callee.name ?? node.callee.object?.name ?? '')) mark(node.arguments[0]);
		}
	}
	/** What a function gives back, not what functions inside it do. */
	function returns(node: Node): void {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) return node.forEach(returns);
		if (/Function/.test(node.type ?? '')) return;
		if (node.type === 'ReturnStatement') return mark(node.argument);
		for (const key in node) if (key !== 'parent' && key !== 'loc') returns(node[key]);
	}

	function walk(node: Node): void {
		if (!node || typeof node !== 'object' || node instanceof RegExp) return;
		if (Array.isArray(node)) return node.forEach(walk);
		if (/^(ImportDeclaration|ExportAllDeclaration|TSTypeAliasDeclaration|TSInterfaceDeclaration|TSEnumDeclaration|TSTypeAnnotation|TSTypeParameterInstantiation|TSLiteralType)$/.test(node.type ?? '')) return;
		if (seen.has(node)) return;
		if ((node.type === 'Literal' && typeof node.value === 'string' && (SENTENCE.test(node.value) || (words && WORD.test(node.value)))) || (node.type === 'TemplateLiteral' && SENTENCE.test(node.quasis[0].value.cooked + (node.expressions.length ? '"' : '')))) {
			if (example && node.type === 'Literal') texts.push(node.value);
			else mark(node);
			return;
		}
		if (node.type === 'TaggedTemplateExpression') return walk(node.quasi.expressions);
		if (node.type === 'BinaryExpression' && /^[=!]==?$|^in$/.test(node.operator)) {
			for (const side of [node.left, node.right]) if (!/Literal$/.test(side.type)) walk(side);
			return;
		}
		if (node.type === 'SwitchCase') {
			walk(node.consequent);
			return;
		}
		if (node.type === 'MemberExpression') {
			walk(node.object);
			if (node.computed && node.property.type !== 'Literal') walk(node.property);
			return;
		}
		if (node.type === 'Property' && !node.computed && node.value) {
			const key = node.key.name ?? node.key.value;
			if (CODE_KEYS.has(key) && /Literal$/.test(node.value.type)) return;
			if (keys.has(key)) mark(node.value);
			else if (site && key === 'tips') node.value.elements?.forEach(mark);
		} else if (node.type === 'VariableDeclarator' && node.init && keys.has(node.id.name)) mark(node.init);
		else if (node.type === 'AssignmentExpression' && keys.has(node.left.property?.name ?? node.left.name)) mark(node.right);
		else if (node.type === 'NewExpression' && node.callee.name === 'Error') {
			if (STOPPED.test(node.arguments[0]?.value ?? '')) return;
			mark(node.arguments[0]);
		}
		else if (node.type === 'CallExpression') {
			const callee = node.callee;
			if (callee.name === 't') {
				// Said by hand: t('{0} items', n), or t(`${n} items`), which becomes the same.
				const [first, ...values] = node.arguments;
				if (first?.type === 'Literal') texts.push(first.value);
				else if (first?.type === 'TemplateLiteral') {
					mark(first);
					return;
				}
				return walk(values);
			}
			const owner = callee.object?.property?.name ?? callee.object?.name;
			if (LOGS.test(owner ?? '')) return;
			if (COMPARES.test(callee.property?.name ?? '')) {
				if (callee.object.type !== 'ArrayExpression') walk(callee);
				for (const a of node.arguments) if (!/Literal$/.test(a.type)) walk(a);
				return;
			}
			// What went wrong: reportError(error, `"${name}" failed`), and fail('notFound', `${path} is gone`).
			if (callee.property?.name === 'reportError' || (callee.name ?? callee.property?.name) === 'fail') node.arguments.forEach(mark);
			if (owner === 'notifications' && NOTIFY.has(callee.property?.name)) node.arguments.forEach(mark);
		}
		for (const key in node) if (key !== 'parent' && key !== 'loc' && key !== 'css' && !(key === 'key' && node.type === 'Property' && !node.computed)) walk(node[key]);
	}

	/** Text and values next to each other become one text: "{0} files selected". */
	function run(nodes: Node[]): void {
		const said = nodes.filter((n) => n.type === 'Text').map((n) => n.data as string).join(' ');
		for (const n of nodes) {
			if (n.type !== 'ExpressionTag') continue;
			mark(n.expression);
			walk(n.expression);
			if (example && /^(Identifier|MemberExpression)$/.test(n.expression.type)) edits.push({ start: n.expression.start, end: n.expression.end, text: `__t(${source(n.expression)})` });
		}
		if (!HAS_WORD.test(said)) return;
		const values: string[] = [];
		const all = nodes.map((n) => (n.type === 'Text' ? n.data.replace(/\s+/g, ' ') : `{${values.push(source(n.expression)) - 1}}`)).join('');
		const text = all.trim();
		const start = nodes[0].start;
		const end = nodes.at(-1).end;
		edits.push({ start, end, text: `${all.startsWith(' ') ? ' ' : ''}{${call(text, values, start, end)}}${all.endsWith(' ') ? ' ' : ''}` });
	}

	function markup(node: Node): void {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) return node.forEach(markup);
		if (node.type === 'Fragment') {
			let group: Node[] = [];
			const flush = () => {
				if (group.length) run(group);
				group = [];
			};
			for (const child of node.nodes) {
				if (child.type === 'Text' || child.type === 'ExpressionTag') group.push(child);
				else {
					flush();
					markup(child);
				}
			}
			flush();
			return;
		}
		if (node.type === 'Attribute') {
			const value = node.value;
			if (value === true) return;
			const parts: Node[] = Array.isArray(value) ? value : [value];
			for (const p of parts) if (p.type === 'ExpressionTag') walk(p.expression);
			if (!ATTRIBUTES.has(node.name)) return;
			if (parts.length === 1 && parts[0].type === 'ExpressionTag') return mark(parts[0].expression);
			for (const p of parts) if (p.type === 'ExpressionTag') mark(p.expression);
			if (!HAS_WORD.test(parts.filter((p) => p.type === 'Text').map((p) => p.data).join(' '))) return;
			const values: string[] = [];
			const text = parts.map((p) => (p.type === 'Text' ? p.data : `{${values.push(source(p.expression)) - 1}}`)).join('');
			edits.push({ start: node.start, end: node.end, text: `${node.name}={${call(text, values, node.start, node.end)}}` });
			return;
		}
		if ((node.type === 'RegularElement' && VERBATIM.has(node.name)) || node.type === 'StyleSheet') {
			node.attributes?.forEach(markup);
			// Elements inside still count (a tooltip), their text does not.
			const deep = (n: Node): void => n.fragment?.nodes.forEach((c: Node) => (c.attributes?.forEach(markup), c.type === 'ExpressionTag' ? walk(c.expression) : deep(c)));
			deep(node);
			return;
		}
		if (node.type === 'RenderTag') {
			const args = (node.expression.type === 'ChainExpression' ? node.expression.expression : node.expression).arguments ?? [];
			for (const a of args) if (!(a.type === 'Literal' && /^[^A-Z]/.test(String(a.value)))) mark(a.type === 'ArrowFunctionExpression' ? undefined : a);
			walk(node.expression);
			return;
		}
		if (/^(Script|Comment|Text)$/.test(node.type ?? '')) return;
		// Everything else: blocks, elements, and the expressions in them.
		for (const key in node) {
			if (key === 'parent' || key === 'loc' || key === 'metadata') continue;
			const value = node[key];
			if (!value || typeof value !== 'object') continue;
			const first = Array.isArray(value) ? value[0] : value;
			if (first && /Expression|Literal|Identifier|Pattern|Declaration|Statement/.test(first.type ?? '')) walk(value);
			else markup(value);
		}
	}

	const add = `import { t as __t } from '#lib/i18n/index.ts';`;
	if (path.endsWith('.svelte')) {
		const ast = parseSvelte(code, { modern: true, filename: path }) as Node;
		walk(ast.module?.content);
		walk(ast.instance?.content);
		inMarkup = true;
		markup(ast.fragment);
		if (!edits.length) return texts.length ? { code, texts } : undefined;
		const script = ast.module ?? ast.instance;
		if (script) edits.push({ start: script.content.start, end: script.content.start, text: add });
		else edits.push({ start: 0, end: 0, text: `<script module>${add}</script>` });
		return { code: source({ start: 0, end: code.length }), texts };
	}
	const parsed = parseSync(path, code, { lang: 'ts' });
	if (parsed.errors.length) return undefined;
	walk((parsed as Node).program);
	if (!edits.length) return texts.length ? { code, texts } : undefined;
	edits.push({ start: 0, end: 0, text: add });
	return { code: source({ start: 0, end: code.length }), texts };
}
