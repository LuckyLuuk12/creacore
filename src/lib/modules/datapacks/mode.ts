import { StreamLanguage, type StreamParser } from '@codemirror/language';
import { commandNames } from './commands';

interface State {
	/** The next word is the name of a command. */
	command: boolean;
	depth: number;
	goesOn: boolean;
}
let names: Set<string> | undefined;

/** Colours for `.mcfunction` files. */
export const parser: StreamParser<State> = {
	name: 'mcfunction',
	languageData: { commentTokens: { line: '#' }, closeBrackets: { brackets: ['(', '[', '{', '"', "'"] } },
	startState: () => ({ command: true, depth: 0, goesOn: false }),
	token(stream, state) {
		if (stream.sol()) {
			// A line that ends in a backslash goes on on the next.
			if (!state.goesOn) Object.assign(state, { command: true, depth: 0 });
			state.goesOn = /\\\s*$/.test(stream.string);
			stream.eatSpace();
			if (stream.peek() === '#') {
				stream.skipToEnd();
				return 'comment';
			}
			if (stream.eat('$')) return 'meta';
		}
		if (stream.eatSpace()) return null;
		if (stream.match(/^\$\([^)]*\)/)) return 'variableName.special';
		if (state.command) {
			state.command = false;
			const word = stream.match(/^\/?[\w-]+/) as RegExpMatchArray | null;
			if (word) return (names ??= new Set(commandNames())).has(word[0].replace('/', '')) ? 'keyword' : 'variableName';
		}
		if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return 'string';
		if (stream.match(/^@[a-z]/)) return 'typeName';
		if (stream.match(/^[~^](-?[\d.]+)?/)) return 'number';
		if (stream.match(/^-?(\d+(\.\d+)?|\.\d+)([bslfdtBSLFD]|\b)(?![\w:])/) || stream.match(/^\.\.(\d+)?/)) return 'number';
		if (stream.match(/^#?[a-z0-9_.-]+:[a-z0-9_./-]*/)) return 'string.special';
		const word = stream.match(/^[\w.+-]+/) as RegExpMatchArray | null;
		if (word) {
			if (!state.depth && word[0] === 'run') {
				state.command = true;
				return 'keyword';
			}
			if (/^(true|false)$/.test(word[0])) return 'bool';
			if (state.depth && /^\s*[:=]/.test(stream.string.slice(stream.pos))) return 'propertyName';
			return null;
		}
		const c = stream.next()!;
		if ('[{'.includes(c)) state.depth++;
		if (']}'.includes(c)) state.depth = Math.max(0, state.depth - 1);
		return '[]{}'.includes(c) ? 'bracket' : null;
	}
};
export const mcfunction = StreamLanguage.define(parser);
