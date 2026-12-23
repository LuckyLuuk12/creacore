import type { Component } from 'svelte';
import File from '@lucide/svelte/icons/file';
import FileText from '@lucide/svelte/icons/file-text';
import FileCode from '@lucide/svelte/icons/file-code';
import FileImage from '@lucide/svelte/icons/file-image';
import FileBraces from '@lucide/svelte/icons/file-braces';
import FileMusic from '@lucide/svelte/icons/file-music';
import FileVideo from '@lucide/svelte/icons/file-video-camera';
import FileArchive from '@lucide/svelte/icons/file-archive';
import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
import FileTerminal from '@lucide/svelte/icons/file-terminal';
import FileType from '@lucide/svelte/icons/file-type';
import FileCog from '@lucide/svelte/icons/file-cog';
import FileBox from '@lucide/svelte/icons/file-box';
import FileLock from '@lucide/svelte/icons/file-lock';
import Folder from '@lucide/svelte/icons/folder';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import { kindOf, type FileKind } from './kinds.ts';

const ICONS: Partial<Record<FileKind, Component>> = {
	code: FileCode,
	web: FileCode,
	style: FileCode,
	image: FileImage,
	data: FileBraces,
	audio: FileMusic,
	video: FileVideo,
	archive: FileArchive,
	table: FileSpreadsheet,
	terminal: FileTerminal,
	font: FileType,
	text: FileText,
	settings: FileCog,
	model: FileBox,
	lock: FileLock,
	book: FileText,
	mail: FileText,
	calendar: FileText,
	game: FileBox,
	notebook: FileText,
	slides: FileText
};

/** Outline icon for a folder. */
export function folderIcon(expanded = false): Component {
	return expanded ? FolderOpen : Folder;
}

/** Outline icon for a file name. */
export function fileIcon(name: string): Component {
	return ICONS[kindOf(name)] ?? File;
}
