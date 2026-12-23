import { completeFromList, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import type { NotebookSession } from './session.svelte';

/** Names that cells give a value, for when Python is not running. */
export function namesIn(source: string): Map<string, Completion['type']> {
	const out = new Map<string, Completion['type']>();
	for (const line of source.split('\n')) {
		const made = /^\s*(?:async\s+)?(def|class)\s+(\w+)/.exec(line);
		if (made) out.set(made[2]!, made[1] === 'def' ? 'function' : 'class');
		const imported = /^\s*(?:from\s+[\w.]+\s+)?import\s+([^#(]+)/.exec(line);
		if (imported) for (const part of imported[1]!.split(',')) {
			const name = /(?:\bas\s+)?(\w+)\s*$/.exec(part.replace(/\.[\w.]+$/, ''))?.[1];
			if (name) out.set(name, 'namespace');
		}
		const given = /^\s*(\w+(?:\s*,\s*\w+)*)\s*(?::[^=]+)?=(?!=)/.exec(line) ?? /^\s*for\s+(\w+(?:\s*,\s*\w+)*)\s+in\b/.exec(line) ?? /^\s*with\b.*\bas\s+(\w+)\s*:/.exec(line);
		if (given) for (const name of given[1]!.split(/\s*,\s*/)) out.set(name, 'variable');
	}
	return out;
}

const inWord = /^[\w]*$/;

/** What Python knows, then what other cells name, then what the language offers. */
export function suggestions(session: NotebookSession, cell: () => { source: string }): CompletionSource {
	return async (context: CompletionContext): Promise<CompletionResult | null> => {
		const before = context.state.sliceDoc(Math.max(0, context.pos - 4000), context.pos);
		const word = context.matchBefore(/\w*$/)?.text ?? '';
		// After a letter, a dot, an opened key, or when asked for.
		if (!context.explicit && !/[A-Za-z_.]\w*$|\[\s*['"][^'"]*$/.test(before)) return null;
		if (/(^|[^\w.)\]'"])\d[\w.]*$/.test(before)) return null;
		const live = session.runnable ? await session.suggest({ code: before }) : undefined;
		if (context.aborted) return null;
		const key = /\[\s*(['"])([^'"]*)$/.exec(before.slice(before.lastIndexOf('\n') + 1));
		const options: Completion[] = (live?.items ?? []).map((s) => ({
			label: s.name,
			type: s.kind,
			detail: s.about || undefined,
			boost: 2,
			...(s.kind === 'property' ? {} : { info: () => describe(session, before, word, s.name) })
		}));
		if (key) return options.length ? { from: context.pos - live!.length, options, validFor: /^[^'"]*$/ } : null;
		const from = context.pos - word.length;
		const have = new Set(options.map((o) => o.label));
		const add = (list: readonly Completion[]) => {
			for (const o of list) if (!have.has(o.label)) have.add(o.label), options.push(o);
		};
		if (!/\.\w*$/.test(before) && session.extension === 'py' && word) for (const other of session.cells) if (other.type === 'code' && other !== cell()) add([...namesIn(other.source)].map(([label, type]) => ({ label, type })));
		for (const source of context.state.languageDataAt<CompletionSource | readonly (string | Completion)[]>('autocomplete', context.pos)) {
			const result = await (typeof source === 'function' ? source : completeFromList(source))(context);
			if (result?.from === from) add(result.options);
		}
		return options.length ? { from, options, validFor: inWord } : null;
	};
}

async function describe(session: NotebookSession, before: string, word: string, name: string): Promise<Node | null> {
	const path = /([A-Za-z_][\w.]*\.)?$/.exec(before.slice(0, before.length - word.length))?.[1] ?? '';
	const text = (await session.suggest({ describe: path + name }))?.text;
	if (!text) return null;
	const el = document.createElement('div');
	el.className = 'cc-notebook-help';
	el.textContent = text;
	return el;
}
