/**
 * VS Code color themes as CreaCore themes: workbench colors map onto the
 * design tokens, and TextMate token colors onto the syntax tokens.
 */

export interface VsTheme {
	type?: string;
	colors?: Record<string, string | null>;
	tokenColors?: { scope?: string | string[]; settings?: { foreground?: string } }[] | string;
	include?: string;
}

/** Design token ← VS Code colors, first one set wins. */
const WORKBENCH: Record<string, string[]> = {
	'--cc-bg-editor': ['editor.background'],
	'--cc-bg-app': ['editor.background'],
	'--cc-bg-panel': ['sideBar.background', 'editor.background'],
	'--cc-bg-chrome': ['activityBar.background', 'sideBar.background'],
	'--cc-bg-titlebar': ['titleBar.activeBackground', 'activityBar.background'],
	'--cc-bg-toolbar': ['editorGroupHeader.tabsBackground', 'tab.inactiveBackground', 'sideBar.background'],
	'--cc-bg-statusbar': ['statusBar.background'],
	'--cc-bg-statusbar-hover': ['statusBarItem.hoverBackground'],
	'--cc-fg-statusbar': ['statusBar.foreground'],
	'--cc-bg-elevated': ['editorWidget.background', 'menu.background', 'dropdown.background'],
	'--cc-bg-input': ['input.background', 'dropdown.background'],
	'--cc-bg-hover': ['list.hoverBackground', 'toolbar.hoverBackground'],
	'--cc-bg-selected': ['list.activeSelectionBackground', 'list.inactiveSelectionBackground'],
	'--cc-bg-active': ['list.inactiveSelectionBackground', 'list.activeSelectionBackground'],
	'--cc-border': ['panel.border', 'sideBar.border', 'editorGroup.border', 'contrastBorder'],
	'--cc-border-strong': ['input.border', 'dropdown.border', 'contrastActiveBorder', 'focusBorder'],
	'--cc-fg': ['editor.foreground', 'foreground'],
	'--cc-fg-muted': ['descriptionForeground', 'sideBar.foreground', 'foreground'],
	'--cc-fg-subtle': ['editorLineNumber.foreground', 'disabledForeground'],
	'--cc-accent': ['button.background', 'focusBorder', 'activityBarBadge.background'],
	'--cc-accent-hover': ['button.hoverBackground'],
	'--cc-fg-on-accent': ['button.foreground'],
	'--cc-focus-ring': ['focusBorder'],
	'--cc-danger': ['errorForeground', 'editorError.foreground'],
	'--cc-warning': ['editorWarning.foreground'],
	'--cc-info': ['editorInfo.foreground'],
	'--cc-editor-selection': ['editor.selectionBackground'],
	'--cc-editor-active-line': ['editor.lineHighlightBackground'],
	'--cc-editor-match': ['editor.findMatchHighlightBackground', 'editor.findMatchBackground'],
	'--cc-scrollbar': ['scrollbarSlider.background'],
	'--cc-git-added': ['gitDecoration.addedResourceForeground', 'gitDecoration.untrackedResourceForeground'],
	'--cc-git-modified': ['gitDecoration.modifiedResourceForeground'],
	'--cc-git-deleted': ['gitDecoration.deletedResourceForeground'],
	'--cc-git-untracked': ['gitDecoration.untrackedResourceForeground'],
	'--cc-git-conflict': ['gitDecoration.conflictingResourceForeground']
};

/** Syntax token ← TextMate scopes, most specific match wins. */
const SYNTAX: Record<string, string[]> = {
	'--cc-syntax-keyword': ['keyword', 'storage.type', 'storage.modifier', 'storage'],
	'--cc-syntax-control': ['keyword.control'],
	'--cc-syntax-string': ['string'],
	'--cc-syntax-number': ['constant.numeric', 'constant.language'],
	'--cc-syntax-comment': ['comment'],
	'--cc-syntax-function': ['entity.name.function', 'support.function'],
	'--cc-syntax-type': ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
	'--cc-syntax-variable': ['variable', 'variable.other'],
	'--cc-syntax-property': ['variable.other.property', 'support.type.property-name', 'meta.object-literal.key'],
	'--cc-syntax-tag': ['entity.name.tag'],
	'--cc-syntax-attribute': ['entity.other.attribute-name'],
	'--cc-syntax-operator': ['keyword.operator'],
	'--cc-syntax-heading': ['markup.heading', 'entity.name.section'],
	'--cc-syntax-link': ['markup.underline.link', 'string.other.link'],
	'--cc-syntax-invalid': ['invalid']
};

export function schemeOf(uiTheme: string | undefined, type?: string): 'light' | 'dark' {
	const t = (uiTheme ?? type ?? '').toLowerCase();
	return t === 'vs' || t === 'hc-light' || t === 'light' ? 'light' : 'dark';
}

/** Theme with its `include` chain merged; `load` reads a path relative to the including file. */
export async function resolveTheme(theme: VsTheme, load: (path: string) => Promise<VsTheme>, depth = 0): Promise<VsTheme> {
	if (!theme.include || depth > 5) return theme;
	const base = await resolveTheme(await load(theme.include), load, depth + 1);
	const tokenColors = [...(Array.isArray(base.tokenColors) ? base.tokenColors : []), ...(Array.isArray(theme.tokenColors) ? theme.tokenColors : [])];
	return { type: theme.type ?? base.type, colors: { ...base.colors, ...theme.colors }, tokenColors };
}

function scopesOf(scope: string | string[] | undefined): string[] {
	if (!scope) return [];
	return (Array.isArray(scope) ? scope : scope.split(',')).map((s) => s.trim()).filter(Boolean);
}

/** CreaCore token overrides for a (resolved) VS Code theme. */
export function themeTokens(theme: VsTheme): Record<string, string> {
	const tokens: Record<string, string> = {};
	const colors = theme.colors ?? {};
	for (const [token, keys] of Object.entries(WORKBENCH)) {
		const value = keys.map((k) => colors[k]).find((v): v is string => typeof v === 'string' && v.length > 0);
		if (value) tokens[token] = value;
	}
	const rules = Array.isArray(theme.tokenColors) ? theme.tokenColors : [];
	for (const [token, wanted] of Object.entries(SYNTAX)) {
		let best: { length: number; color: string } | undefined;
		for (const target of wanted) {
			for (const rule of rules) {
				const color = rule.settings?.foreground;
				if (!color) continue;
				for (const scope of scopesOf(rule.scope)) {
					// A rule's selector matches a scope it is a prefix of ("keyword" matches "keyword.control").
					if (scope.includes(' ')) continue;
					if ((target === scope || target.startsWith(`${scope}.`)) && (!best || scope.length >= best.length)) best = { length: scope.length, color };
				}
			}
			if (best) break;
		}
		if (best) tokens[token] = best.color;
	}
	// Plain text without a matching rule takes the editor foreground.
	const globalRule = rules.find((r) => !r.scope && r.settings?.foreground);
	if (globalRule && !tokens['--cc-fg']) tokens['--cc-fg'] = globalRule.settings!.foreground!;
	return tokens;
}
