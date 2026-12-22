/** VS Code's own icons (codicons) as the nearest icon CreaCore has. */
import type { Component } from 'svelte';
import ArrowDown from '@lucide/svelte/icons/arrow-down';
import ArrowLeft from '@lucide/svelte/icons/arrow-left';
import ArrowRight from '@lucide/svelte/icons/arrow-right';
import ArrowUp from '@lucide/svelte/icons/arrow-up';
import Bell from '@lucide/svelte/icons/bell';
import BookOpen from '@lucide/svelte/icons/book-open';
import Bookmark from '@lucide/svelte/icons/bookmark';
import Box from '@lucide/svelte/icons/box';
import Braces from '@lucide/svelte/icons/braces';
import Bug from '@lucide/svelte/icons/bug';
import ChartColumn from '@lucide/svelte/icons/chart-column';
import ChartLine from '@lucide/svelte/icons/chart-line';
import Check from '@lucide/svelte/icons/check';
import CheckCheck from '@lucide/svelte/icons/check-check';
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import ChevronLeft from '@lucide/svelte/icons/chevron-left';
import ChevronRight from '@lucide/svelte/icons/chevron-right';
import ChevronUp from '@lucide/svelte/icons/chevron-up';
import Circle from '@lucide/svelte/icons/circle';
import CircleCheck from '@lucide/svelte/icons/circle-check';
import CircleDot from '@lucide/svelte/icons/circle-dot';
import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
import CircleStop from '@lucide/svelte/icons/circle-stop';
import CircleX from '@lucide/svelte/icons/circle-x';
import Clipboard from '@lucide/svelte/icons/clipboard';
import Clock from '@lucide/svelte/icons/clock';
import Cloud from '@lucide/svelte/icons/cloud';
import CloudDownload from '@lucide/svelte/icons/cloud-download';
import CloudUpload from '@lucide/svelte/icons/cloud-upload';
import Code from '@lucide/svelte/icons/code';
import Copy from '@lucide/svelte/icons/copy';
import Database from '@lucide/svelte/icons/database';
import Diamond from '@lucide/svelte/icons/diamond';
import Download from '@lucide/svelte/icons/download';
import Ellipsis from '@lucide/svelte/icons/ellipsis';
import ExternalLink from '@lucide/svelte/icons/external-link';
import Eye from '@lucide/svelte/icons/eye';
import EyeOff from '@lucide/svelte/icons/eye-off';
import File from '@lucide/svelte/icons/file';
import FileCode from '@lucide/svelte/icons/file-code';
import FilePlus from '@lucide/svelte/icons/file-plus';
import FileText from '@lucide/svelte/icons/file-text';
import FlaskConical from '@lucide/svelte/icons/flask-conical';
import FoldVertical from '@lucide/svelte/icons/fold-vertical';
import Folder from '@lucide/svelte/icons/folder';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import FolderPlus from '@lucide/svelte/icons/folder-plus';
import Funnel from '@lucide/svelte/icons/funnel';
import GitBranch from '@lucide/svelte/icons/git-branch';
import GitCommitHorizontal from '@lucide/svelte/icons/git-commit-horizontal';
import GitCompare from '@lucide/svelte/icons/git-compare';
import GitMerge from '@lucide/svelte/icons/git-merge';
import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
import Globe from '@lucide/svelte/icons/globe';
import Heart from '@lucide/svelte/icons/heart';
import History from '@lucide/svelte/icons/history';
import House from '@lucide/svelte/icons/house';
import Image from '@lucide/svelte/icons/image';
import Info from '@lucide/svelte/icons/info';
import Key from '@lucide/svelte/icons/key';
import Layers from '@lucide/svelte/icons/layers';
import Lightbulb from '@lucide/svelte/icons/lightbulb';
import Link from '@lucide/svelte/icons/link';
import List from '@lucide/svelte/icons/list';
import ListCollapse from '@lucide/svelte/icons/list-collapse';
import ListTree from '@lucide/svelte/icons/list-tree';
import ListX from '@lucide/svelte/icons/list-x';
import Loader from '@lucide/svelte/icons/loader';
import Lock from '@lucide/svelte/icons/lock';
import LockOpen from '@lucide/svelte/icons/lock-open';
import Mail from '@lucide/svelte/icons/mail';
import MessageSquare from '@lucide/svelte/icons/message-square';
import Minus from '@lucide/svelte/icons/minus';
import Monitor from '@lucide/svelte/icons/monitor';
import Package from '@lucide/svelte/icons/package';
import Palette from '@lucide/svelte/icons/palette';
import Pause from '@lucide/svelte/icons/pause';
import Pencil from '@lucide/svelte/icons/pencil';
import Pin from '@lucide/svelte/icons/pin';
import Play from '@lucide/svelte/icons/play';
import Plug from '@lucide/svelte/icons/plug';
import Plus from '@lucide/svelte/icons/plus';
import Puzzle from '@lucide/svelte/icons/puzzle';
import Redo2 from '@lucide/svelte/icons/redo-2';
import RefreshCw from '@lucide/svelte/icons/refresh-cw';
import Rocket from '@lucide/svelte/icons/rocket';
import RotateCw from '@lucide/svelte/icons/rotate-cw';
import Save from '@lucide/svelte/icons/save';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import Search from '@lucide/svelte/icons/search';
import Server from '@lucide/svelte/icons/server';
import Settings from '@lucide/svelte/icons/settings';
import Shield from '@lucide/svelte/icons/shield';
import SkipForward from '@lucide/svelte/icons/skip-forward';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import Smartphone from '@lucide/svelte/icons/smartphone';
import Square from '@lucide/svelte/icons/square';
import SquareSplitHorizontal from '@lucide/svelte/icons/square-split-horizontal';
import Star from '@lucide/svelte/icons/star';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import Table from '@lucide/svelte/icons/table';
import Tag from '@lucide/svelte/icons/tag';
import Terminal from '@lucide/svelte/icons/terminal';
import Trash2 from '@lucide/svelte/icons/trash-2';
import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
import Undo2 from '@lucide/svelte/icons/undo-2';
import UnfoldVertical from '@lucide/svelte/icons/unfold-vertical';
import Upload from '@lucide/svelte/icons/upload';
import User from '@lucide/svelte/icons/user';
import Users from '@lucide/svelte/icons/users';
import Wrench from '@lucide/svelte/icons/wrench';
import X from '@lucide/svelte/icons/x';
import Zap from '@lucide/svelte/icons/zap';

const ICONS: Record<string, Component> = {
	account: User,
	add: Plus,
	alert: TriangleAlert,
	'arrow-down': ArrowDown,
	'arrow-left': ArrowLeft,
	'arrow-right': ArrowRight,
	'arrow-up': ArrowUp,
	beaker: FlaskConical,
	bell: Bell,
	book: BookOpen,
	bookmark: Bookmark,
	browser: Globe,
	bug: Bug,
	check: Check,
	'check-all': CheckCheck,
	'chevron-down': ChevronDown,
	'chevron-left': ChevronLeft,
	'chevron-right': ChevronRight,
	'chevron-up': ChevronUp,
	circle: Circle,
	'circle-filled': CircleDot,
	'circle-outline': Circle,
	'clear-all': ListX,
	clippy: Clipboard,
	clock: Clock,
	close: X,
	'close-all': X,
	cloud: Cloud,
	'cloud-download': CloudDownload,
	'cloud-upload': CloudUpload,
	code: Code,
	'collapse-all': ListCollapse,
	comment: MessageSquare,
	'comment-discussion': MessageSquare,
	copy: Copy,
	dash: Minus,
	database: Database,
	debug: Bug,
	'debug-alt': Bug,
	'debug-pause': Pause,
	'debug-restart': RotateCw,
	'debug-start': Play,
	'debug-step-over': SkipForward,
	'debug-stop': Square,
	'desktop-download': Download,
	'device-mobile': Smartphone,
	diff: GitCompare,
	discard: Undo2,
	edit: Pencil,
	ellipsis: Ellipsis,
	error: CircleX,
	'expand-all': ListTree,
	export: Upload,
	extensions: Puzzle,
	eye: Eye,
	'eye-closed': EyeOff,
	file: File,
	'file-add': FilePlus,
	'file-code': FileCode,
	'file-media': Image,
	filter: Funnel,
	fold: FoldVertical,
	folder: Folder,
	'folder-opened': FolderOpen,
	gear: Settings,
	'git-branch': GitBranch,
	'git-commit': GitCommitHorizontal,
	'git-compare': GitCompare,
	'git-merge': GitMerge,
	'git-pull-request': GitPullRequest,
	globe: Globe,
	'go-to-file': ExternalLink,
	graph: ChartColumn,
	'graph-line': ChartLine,
	heart: Heart,
	history: History,
	home: House,
	info: Info,
	json: Braces,
	key: Key,
	layers: Layers,
	'light-bulb': Lightbulb,
	lightbulb: Lightbulb,
	link: Link,
	'link-external': ExternalLink,
	'list-flat': List,
	'list-tree': ListTree,
	'list-unordered': List,
	loading: Loader,
	lock: Lock,
	mail: Mail,
	markdown: FileText,
	more: Ellipsis,
	'new-file': FilePlus,
	'new-folder': FolderPlus,
	note: StickyNote,
	notebook: BookOpen,
	'open-preview': Eye,
	organization: Users,
	output: ScrollText,
	package: Package,
	pass: CircleCheck,
	'pass-filled': CircleCheck,
	pencil: Pencil,
	person: User,
	pin: Pin,
	pinned: Pin,
	play: Play,
	plug: Plug,
	plus: Plus,
	preview: Eye,
	question: CircleQuestionMark,
	record: CircleDot,
	redo: Redo2,
	refresh: RefreshCw,
	remove: Minus,
	rocket: Rocket,
	run: Play,
	'run-all': Play,
	save: Save,
	'save-all': Save,
	search: Search,
	server: Server,
	settings: SlidersHorizontal,
	'settings-gear': Settings,
	shield: Shield,
	'source-control': GitBranch,
	'split-horizontal': SquareSplitHorizontal,
	star: Star,
	'star-empty': Star,
	'star-full': Star,
	'stop-circle': CircleStop,
	'symbol-class': Box,
	'symbol-color': Palette,
	'symbol-field': Diamond,
	'symbol-file': File,
	'symbol-method': Box,
	'symbol-namespace': Braces,
	sync: RefreshCw,
	table: Table,
	tag: Tag,
	terminal: Terminal,
	'testing-failed-icon': CircleX,
	'testing-passed-icon': CircleCheck,
	tools: Wrench,
	trash: Trash2,
	unfold: UnfoldVertical,
	unlock: LockOpen,
	vm: Monitor,
	warning: TriangleAlert,
	wrench: Wrench,
	zap: Zap
};

/** The icon for a codicon's name (`trash`, `sync~spin`), or undefined. */
export function codicon(name: string): Component | undefined {
	return ICONS[name.replace(/~.*$/, '')];
}

/** The icon and text of a label such as "$(play) Run". */
export function splitLabel(label: string): { icon?: Component; text: string } {
	const first = /\$\(([^)]+)\)/.exec(label);
	return { icon: first ? codicon(first[1]!) : undefined, text: label.replace(/\$\([^)]*\)\s*/g, '').trim() };
}
