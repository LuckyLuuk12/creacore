import type { ColorScheme, ThemeDefinition } from './theme-service';

/**
 * Well-known colour schemes. Each is a short palette; `tokensOf` works out
 * every design token from it, so a new token needs one line here rather
 * than one per theme.
 */
interface Palette {
	id: string;
	label: string;
	kind: ColorScheme;
	/** The theme "Toggle Light/Dark" goes to. */
	pair?: string;
	/** Backgrounds from the gaps between areas to popups. */
	app: string;
	editor: string;
	chrome: string;
	panel: string;
	raised: string;
	border: string;
	fg: string;
	muted: string;
	subtle: string;
	accent: string;
	/** Second accent: the status bar and the brand colours. */
	accent2: string;
	red: string;
	orange: string;
	yellow: string;
	green: string;
	cyan: string;
	blue: string;
	purple: string;
	comment: string;
}

const PALETTES: Palette[] = [
	{ id: 'github-dark', label: 'GitHub Dark', kind: 'dark', pair: 'github-light', app: '#010409', editor: '#0d1117', chrome: '#0f141b', panel: '#151b23', raised: '#212830', border: '#2f3742', fg: '#e6edf3', muted: '#9198a1', subtle: '#6e7681', accent: '#4493f8', accent2: '#ab7df8', red: '#ff7b72', orange: '#ffa657', yellow: '#d29922', green: '#7ee787', cyan: '#a5d6ff', blue: '#79c0ff', purple: '#d2a8ff', comment: '#8b949e' },
	{ id: 'github-light', label: 'GitHub Light', kind: 'light', pair: 'github-dark', app: '#e6eaef', editor: '#ffffff', chrome: '#f1f3f6', panel: '#f6f8fa', raised: '#ffffff', border: '#d1d9e0', fg: '#1f2328', muted: '#59636e', subtle: '#818b98', accent: '#0969da', accent2: '#8250df', red: '#cf222e', orange: '#953800', yellow: '#9a6700', green: '#116329', cyan: '#0a3069', blue: '#0550ae', purple: '#8250df', comment: '#59636e' },
	{ id: 'one-dark', label: 'One Dark', kind: 'dark', app: '#1b1e23', editor: '#282c34', chrome: '#21252b', panel: '#24282f', raised: '#333842', border: '#3a3f4b', fg: '#c8ccd4', muted: '#9aa1ad', subtle: '#6f7684', accent: '#61afef', accent2: '#c678dd', red: '#e06c75', orange: '#d19a66', yellow: '#e5c07b', green: '#98c379', cyan: '#56b6c2', blue: '#61afef', purple: '#c678dd', comment: '#7f848e' },
	{ id: 'dracula', label: 'Dracula', kind: 'dark', app: '#191a21', editor: '#282a36', chrome: '#21222c', panel: '#242631', raised: '#343746', border: '#44475a', fg: '#f8f8f2', muted: '#b6bace', subtle: '#7c86ad', accent: '#bd93f9', accent2: '#ff79c6', red: '#ff5555', orange: '#ffb86c', yellow: '#f1fa8c', green: '#50fa7b', cyan: '#8be9fd', blue: '#8be9fd', purple: '#ff79c6', comment: '#7c8bbd' },
	{ id: 'tokyo-night', label: 'Tokyo Night', kind: 'dark', app: '#101014', editor: '#1a1b26', chrome: '#16161e', panel: '#181924', raised: '#24283b', border: '#2f3549', fg: '#c0caf5', muted: '#9aa5ce', subtle: '#626b91', accent: '#7aa2f7', accent2: '#bb9af7', red: '#f7768e', orange: '#ff9e64', yellow: '#e0af68', green: '#9ece6a', cyan: '#7dcfff', blue: '#7aa2f7', purple: '#bb9af7', comment: '#6b75a3' },
	{ id: 'catppuccin-mocha', label: 'Catppuccin Mocha', kind: 'dark', pair: 'catppuccin-latte', app: '#11111b', editor: '#1e1e2e', chrome: '#181825', panel: '#1b1b2a', raised: '#313244', border: '#383a4e', fg: '#cdd6f4', muted: '#a6adc8', subtle: '#7f849c', accent: '#89b4fa', accent2: '#cba6f7', red: '#f38ba8', orange: '#fab387', yellow: '#f9e2af', green: '#a6e3a1', cyan: '#94e2d5', blue: '#89b4fa', purple: '#cba6f7', comment: '#868ca7' },
	{ id: 'catppuccin-latte', label: 'Catppuccin Latte', kind: 'light', pair: 'catppuccin-mocha', app: '#dce0e8', editor: '#eff1f5', chrome: '#e6e9ef', panel: '#eaedf2', raised: '#f7f8fa', border: '#ccd0da', fg: '#4c4f69', muted: '#5c5f77', subtle: '#7c7f93', accent: '#1e66f5', accent2: '#8839ef', red: '#d20f39', orange: '#c2410c', yellow: '#a3620a', green: '#2f7d1f', cyan: '#11757b', blue: '#1e66f5', purple: '#8839ef', comment: '#6c6f85' },
	{ id: 'nord', label: 'Nord', kind: 'dark', app: '#242933', editor: '#2e3440', chrome: '#292e39', panel: '#2b303c', raised: '#3b4252', border: '#434c5e', fg: '#e5e9f0', muted: '#b4bccb', subtle: '#7d879c', accent: '#88c0d0', accent2: '#81a1c1', red: '#d6707b', orange: '#d08770', yellow: '#ebcb8b', green: '#a3be8c', cyan: '#8fbcbb', blue: '#88c0d0', purple: '#b48ead', comment: '#8490a8' },
	{ id: 'gruvbox-dark', label: 'Gruvbox Dark', kind: 'dark', pair: 'gruvbox-light', app: '#1d2021', editor: '#282828', chrome: '#222323', panel: '#252525', raised: '#3c3836', border: '#45403d', fg: '#ebdbb2', muted: '#bdae93', subtle: '#928374', accent: '#fabd2f', accent2: '#fe8019', red: '#fb4934', orange: '#fe8019', yellow: '#fabd2f', green: '#b8bb26', cyan: '#8ec07c', blue: '#83a598', purple: '#d3869b', comment: '#928374' },
	{ id: 'gruvbox-light', label: 'Gruvbox Light', kind: 'light', pair: 'gruvbox-dark', app: '#ebdbb2', editor: '#fbf1c7', chrome: '#f2e5bc', panel: '#f6eac2', raised: '#fdf6d8', border: '#d5c4a1', fg: '#3c3836', muted: '#5f554c', subtle: '#85786a', accent: '#8f5902', accent2: '#af3a03', red: '#9d0006', orange: '#af3a03', yellow: '#8f5902', green: '#66620c', cyan: '#376c4d', blue: '#076678', purple: '#8f3f71', comment: '#7c6f64' },
	{ id: 'solarized-dark', label: 'Solarized Dark', kind: 'dark', pair: 'solarized-light', app: '#00212b', editor: '#002b36', chrome: '#01262f', panel: '#042e39', raised: '#0c3c49', border: '#17495a', fg: '#b3c0c2', muted: '#93a1a1', subtle: '#6b8087', accent: '#2e9ce6', accent2: '#8083d6', red: '#ec625f', orange: '#e0703a', yellow: '#c79a1b', green: '#98ab15', cyan: '#35b0a6', blue: '#4aa8ea', purple: '#8e91dc', comment: '#75898f' },
	{ id: 'solarized-light', label: 'Solarized Light', kind: 'light', pair: 'solarized-dark', app: '#e4ddc8', editor: '#fdf6e3', chrome: '#eee8d5', panel: '#f5eedb', raised: '#fffaec', border: '#d9d2bd', fg: '#475b62', muted: '#5b6e75', subtle: '#83908f', accent: '#1a72b0', accent2: '#5e62b8', red: '#c62f2c', orange: '#b8430f', yellow: '#8a6800', green: '#637200', cyan: '#1b7770', blue: '#1a72b0', purple: '#5e62b8', comment: '#74858a' },
	{ id: 'monokai', label: 'Monokai', kind: 'dark', app: '#1a1b17', editor: '#272822', chrome: '#1f201b', panel: '#23241f', raised: '#34352e', border: '#414339', fg: '#f8f8f2', muted: '#bcbba9', subtle: '#8b8976', accent: '#a6e22e', accent2: '#fd971f', red: '#f9427a', orange: '#fd971f', yellow: '#e6db74', green: '#a6e22e', cyan: '#66d9ef', blue: '#66d9ef', purple: '#ae81ff', comment: '#8f8b76' },
	{ id: 'rose-pine', label: 'Rosé Pine', kind: 'dark', pair: 'rose-pine-dawn', app: '#13111c', editor: '#191724', chrome: '#16141f', panel: '#1c1a28', raised: '#26233a', border: '#343048', fg: '#e0def4', muted: '#a5a1bd', subtle: '#757192', accent: '#c4a7e7', accent2: '#ebbcba', red: '#eb6f92', orange: '#ebbcba', yellow: '#f6c177', green: '#5fa3bd', cyan: '#9ccfd8', blue: '#9ccfd8', purple: '#c4a7e7', comment: '#7d799a' },
	{ id: 'rose-pine-dawn', label: 'Rosé Pine Dawn', kind: 'light', pair: 'rose-pine', app: '#ece3da', editor: '#faf4ed', chrome: '#f2e9e1', panel: '#f6eee6', raised: '#fffaf3', border: '#dfd5cb', fg: '#4a4566', muted: '#686280', subtle: '#8d869e', accent: '#7f62a0', accent2: '#b4637a', red: '#a94d66', orange: '#b0584f', yellow: '#9a6210', green: '#286983', cyan: '#397a86', blue: '#286983', purple: '#7f62a0', comment: '#7d778f' },
	{ id: 'high-contrast', label: 'High Contrast', kind: 'dark', pair: 'high-contrast-light', app: '#000000', editor: '#000000', chrome: '#000000', panel: '#000000', raised: '#0d0d0d', border: '#7a8a99', fg: '#ffffff', muted: '#e0e0e0', subtle: '#b8b8b8', accent: '#4db8ff', accent2: '#ffd23f', red: '#ff7b7b', orange: '#ffb454', yellow: '#ffe14d', green: '#5cf08a', cyan: '#5ff0ff', blue: '#7cc7ff', purple: '#e0a3ff', comment: '#a8c7a8' },
	{ id: 'high-contrast-light', label: 'High Contrast Light', kind: 'light', pair: 'high-contrast', app: '#ffffff', editor: '#ffffff', chrome: '#ffffff', panel: '#ffffff', raised: '#ffffff', border: '#4a5560', fg: '#000000', muted: '#262626', subtle: '#454545', accent: '#0047b3', accent2: '#5b2a86', red: '#a30000', orange: '#7a3300', yellow: '#5e4600', green: '#00571f', cyan: '#004d5c', blue: '#0040a0', purple: '#5b1a8c', comment: '#3d5a3d' }
];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const alpha = (hex: string, a: number) => `rgba(${channels(hex).join(', ')}, ${a})`;

/** `a` with `amount` of `b` in it. */
export function mix(a: string, b: string, amount: number): string {
	const [x, y] = [channels(a), channels(b)];
	return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG contrast between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
	const light = (hex: string) => {
		const [r, g, bl] = channels(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [light(a), light(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function tokensOf(p: Palette): Record<string, string> {
	const dark = p.kind === 'dark';
	const ink = dark ? '#ffffff' : '#000000';
	const onAccent = contrast(p.accent, '#ffffff') >= contrast(p.accent, '#111111') ? '#ffffff' : '#111111';
	const statusbar = mix(p.chrome, p.accent2, p.id.startsWith('high-contrast') ? 0 : dark ? 0.2 : 0.14);
	const t: Record<string, string> = {
		'bg-app': p.app,
		'bg-editor': p.editor,
		'bg-titlebar': p.chrome,
		'bg-chrome': p.chrome,
		'bg-toolbar': mix(p.chrome, p.panel, 0.5),
		'bg-panel': p.panel,
		'bg-elevated': p.raised,
		'bg-input': dark ? mix(p.editor, p.app, 0.6) : p.raised,
		'bg-statusbar': statusbar,
		'bg-statusbar-hover': alpha(ink, 0.09),
		'fg-statusbar': mix(p.fg, p.accent2, 0.15),
		'brand-gradient': `linear-gradient(90deg, ${p.accent} 0%, ${p.accent2} 100%)`,
		'new-image': p.orange,
		'new-image-to': p.red,
		'new-text': p.blue,
		'new-text-to': p.cyan,
		'bg-hover': alpha(ink, dark ? 0.06 : 0.05),
		'bg-active': alpha(ink, dark ? 0.11 : 0.09),
		'bg-selected': alpha(p.accent, dark ? 0.24 : 0.18),
		border: p.border,
		'border-strong': mix(p.border, p.fg, 0.14),
		fg: p.fg,
		'fg-muted': p.muted,
		'fg-subtle': p.subtle,
		'fg-on-accent': onAccent,
		accent: p.accent,
		'accent-hover': mix(p.accent, onAccent === '#ffffff' ? '#000000' : '#ffffff', 0.14),
		'accent-muted': alpha(p.accent, dark ? 0.18 : 0.13),
		'focus-ring': p.accent,
		info: p.blue,
		success: p.green,
		warning: p.yellow,
		danger: p.red,
		'git-added': p.green,
		'git-modified': p.yellow,
		'git-deleted': p.red,
		'git-untracked': mix(p.green, p.cyan, 0.3),
		'git-conflict': p.orange,
		'syntax-keyword': p.purple,
		'syntax-control': p.purple,
		'syntax-string': p.green,
		'syntax-number': p.orange,
		'syntax-comment': p.comment,
		'syntax-function': p.blue,
		'syntax-type': p.yellow,
		'syntax-variable': p.fg,
		'syntax-property': p.cyan,
		'syntax-operator': p.cyan,
		'syntax-tag': p.red,
		'syntax-attribute': p.yellow,
		'syntax-heading': p.blue,
		'syntax-link': p.cyan,
		'syntax-invalid': p.red,
		'editor-selection': alpha(p.accent, 0.28),
		'editor-active-line': alpha(ink, dark ? 0.045 : 0.035),
		'editor-match': alpha(p.yellow, 0.28)
	};
	return Object.fromEntries(Object.entries(t).map(([name, value]) => [`--cc-${name}`, value]));
}

export const BUILTIN_THEMES: ThemeDefinition[] = [
	{ id: 'dark', label: 'Dark', kind: 'dark', pair: 'light' },
	{ id: 'light', label: 'Light', kind: 'light', pair: 'dark' },
	...PALETTES.map((p) => ({ id: p.id, label: p.label, kind: p.kind, pair: p.pair, tokens: tokensOf(p) }))
];
