import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { tags as t } from '@lezer/highlight';

/**
 * Editor chrome and syntax colors from the design tokens (`--cc-syntax-*`,
 * `--cc-editor-*`), so themes and the Theme Editor style code too.
 */
export const highlight = HighlightStyle.define([
	{ tag: [t.keyword, t.modifier, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--cc-syntax-keyword)' },
	{ tag: [t.controlKeyword], color: 'var(--cc-syntax-control)' },
	{ tag: [t.string, t.special(t.string), t.regexp, t.character], color: 'var(--cc-syntax-string)' },
	{ tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--cc-syntax-number)' },
	{ tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--cc-syntax-comment)', fontStyle: 'italic' },
	{ tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName)), t.macroName], color: 'var(--cc-syntax-function)' },
	{ tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.annotation], color: 'var(--cc-syntax-type)' },
	{ tag: [t.variableName, t.definition(t.variableName), t.self], color: 'var(--cc-syntax-variable)' },
	{ tag: [t.propertyName, t.definition(t.propertyName), t.labelName], color: 'var(--cc-syntax-property)' },
	{ tag: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator], color: 'var(--cc-syntax-operator)' },
	{ tag: [t.tagName, t.angleBracket], color: 'var(--cc-syntax-tag)' },
	{ tag: [t.attributeName], color: 'var(--cc-syntax-attribute)' },
	{ tag: [t.attributeValue], color: 'var(--cc-syntax-string)' },
	{ tag: [t.heading, t.heading1, t.heading2, t.heading3], color: 'var(--cc-syntax-heading)', fontWeight: '600' },
	{ tag: [t.link, t.url], color: 'var(--cc-syntax-link)', textDecoration: 'underline' },
	{ tag: t.emphasis, fontStyle: 'italic' },
	{ tag: t.strong, fontWeight: '600' },
	{ tag: t.strikethrough, textDecoration: 'line-through' },
	{ tag: [t.meta, t.processingInstruction], color: 'var(--cc-syntax-comment)' },
	{ tag: t.invalid, color: 'var(--cc-syntax-invalid)' }
]);

const chrome = EditorView.theme({
	'&': {
		height: '100%',
		color: 'var(--cc-fg)',
		backgroundColor: 'var(--cc-bg-editor)',
		fontSize: 'var(--cc-code-font-size, 13px)'
	},
	'&.cm-focused': { outline: 'none' },
	'.cm-scroller': { fontFamily: 'var(--cc-font-mono)', lineHeight: '1.6' },
	'.cm-content': { caretColor: 'var(--cc-accent)', padding: '8px 0' },
	'.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--cc-accent)', borderLeftWidth: '2px' },
	'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
		backgroundColor: 'var(--cc-editor-selection) !important'
	},
	'.cm-activeLine': { backgroundColor: 'var(--cc-editor-active-line)' },
	'.cm-activeLineGutter': { backgroundColor: 'var(--cc-editor-active-line)', color: 'var(--cc-fg)' },
	'.cm-gutters': {
		backgroundColor: 'var(--cc-bg-editor)',
		color: 'var(--cc-fg-subtle)',
		border: 'none',
		paddingLeft: '8px'
	},
	'.cm-lineNumbers .cm-gutterElement': { minWidth: '3ch', paddingRight: '12px' },
	'.cm-foldGutter .cm-gutterElement': { color: 'var(--cc-fg-subtle)', cursor: 'pointer' },
	'.cm-foldPlaceholder': { backgroundColor: 'var(--cc-bg-hover)', border: 'none', color: 'var(--cc-fg-muted)', padding: '0 6px' },
	'.cm-selectionMatch': { backgroundColor: 'var(--cc-editor-match)' },
	'.cm-searchMatch': { backgroundColor: 'var(--cc-editor-match)', outline: '1px solid var(--cc-border)' },
	'.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--cc-editor-selection)' },
	'&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--cc-editor-match)', outline: '1px solid var(--cc-border-strong, var(--cc-border))' },
	'&.cm-focused .cm-nonmatchingBracket': { color: 'var(--cc-syntax-invalid)' },
	'.cm-panels': { backgroundColor: 'var(--cc-bg-panel, var(--cc-bg-editor))', color: 'var(--cc-fg)' },
	'.cm-panels.cm-panels-top': { borderBottom: 'var(--cc-border-width) solid var(--cc-border)' },
	'.cm-panels.cm-panels-bottom': { borderTop: 'var(--cc-border-width) solid var(--cc-border)' },
	'.cm-panel input, .cm-panel button': { font: 'inherit', fontSize: 'var(--cc-font-size-sm)' },
	'.cm-textfield': {
		backgroundColor: 'var(--cc-bg-input, var(--cc-bg-editor))',
		color: 'var(--cc-fg)',
		border: 'var(--cc-border-width) solid var(--cc-border)',
		borderRadius: 'var(--cc-radius-sm)'
	},
	'.cm-button': {
		backgroundImage: 'none',
		backgroundColor: 'var(--cc-bg-hover)',
		color: 'var(--cc-fg)',
		border: 'var(--cc-border-width) solid var(--cc-border)',
		borderRadius: 'var(--cc-radius-sm)'
	},
	'.cm-tooltip': {
		backgroundColor: 'var(--cc-bg-elevated, var(--cc-bg-editor))',
		color: 'var(--cc-fg)',
		border: 'var(--cc-border-width) solid var(--cc-border)',
		borderRadius: 'var(--cc-radius-sm)'
	},
	'.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--cc-accent)', color: 'var(--cc-fg-on-accent, #fff)' },
	'.cm-definition-link': { textDecoration: 'underline', cursor: 'pointer' }
});

export const codeTheme: Extension = [chrome, syntaxHighlighting(highlight)];
