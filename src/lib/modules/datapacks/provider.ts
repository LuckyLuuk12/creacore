import type { Application } from '#lib/app/application.svelte.ts';
import { extname, join, samePath } from '#lib/core/paths/paths.ts';
import type { CodePosition, LanguageFeatureProvider } from '#lib/modules/text-files/code/intelligence.svelte.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { usagesOf, wordsIn } from './commands';
import { indexOf, locate } from './pack';
import { suggest } from './suggest';

/** Suggestions in functions, how a command is written, and going to what a name stands for. */
export function commandFeatures(app: Application): LanguageFeatureProvider {
	const lineAt = (path: string, [line]: CodePosition): string => {
		const model = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && d.model instanceof TextFileModel)?.model as TextFileModel | undefined;
		return model?.text.split(/\r\n|\r|\n/)[line] ?? '';
	};
	const packOf = async (path: string) => {
		const root = locate(path)?.root;
		return root ? { root, index: await indexOf(root) } : undefined;
	};
	return {
		id: 'datapacks',
		handles: (path) => extname(path) === 'mcfunction',
		// Only the plain code blocks below come through here.
		renderMarkdown: (markdown) => {
			const pre = document.createElement('pre');
			pre.textContent = markdown.replace(/^```\n?|\n?```$/g, '');
			return pre.outerHTML;
		},
		completionTriggers: () => [' ', '@', '[', ',', '=', '!', ':', '#', '/', '.', '~', '|', '<', '>'],
		async completion(path, position) {
			if (!app.settings.get('datapacks.suggest')) return null;
			const line = lineAt(path, position).slice(0, position[1]);
			const items = await suggest(line, (await packOf(path).catch(() => undefined))?.index);
			return items.length ? { items: items.map((s) => ({ label: s.label, insertText: s.insert, detail: s.detail, kind: s.kind, range: [position[0], s.from, position[0], position[1]] })) } : null;
		},
		async hover(path, [line, at]) {
			const words = wordsIn(lineAt(path, [line, at]));
			const i = words.findIndex((w) => w.from <= at && at <= w.to);
			const word = words[i];
			if (!word || (i && words[i - 1]!.text !== 'run')) return null;
			const usages = usagesOf(word.text.replace(/^[$/]+/, ''));
			return usages.length ? { markdown: [`\`\`\`\n${usages.slice(0, 30).join('\n')}\n\`\`\``], range: [line, word.from, line, word.to] } : null;
		},
		async definition(path, [line, at]) {
			const word = wordsIn(lineAt(path, [line, at])).find((w) => w.from <= at && at <= w.to)?.text;
			const pack = word && (await packOf(path));
			if (!pack) return [];
			const id = word.replace(/^#/, '');
			return [...pack.index.files].filter(([, r]) => r.id === id && (r.kind === 'tag') === word.startsWith('#')).map(([file]) => ({ path: join(pack.root, ...file.split('/')), range: [0, 0, 0, 0] }));
		}
	};
}
