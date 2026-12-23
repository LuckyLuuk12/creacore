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
import { extname } from '#lib/core/paths/paths.ts';

const BY_EXTENSION: Record<string, Component> = {};
const add = (icon: Component, extensions: string) => {
	for (const ext of extensions.split(' ')) BY_EXTENSION[ext] = icon;
};
add(FileCode, 'ts mts cts tsx js jsx mjs cjs svelte vue rs py go java kt c h cpp hpp cs rb php swift lua css scss less html htm xml sql dart zig');
add(FileImage, 'png jpg jpeg gif bmp webp tiff tif ico svg heic avif psd tga qoi');
add(FileBraces, 'json jsonc json5 yaml yml toml');
add(FileMusic, 'mp3 wav flac ogg opus aac m4a aiff');
add(FileVideo, 'mp4 mkv webm mov avi m4v mpg mpeg m2ts wmv flv ogv 3gp');
add(FileArchive, 'zip 7z rar tar gz tgz bz2 xz');
add(FileSpreadsheet, 'csv xlsx xls ods');
add(FileTerminal, 'sh bash zsh ps1 bat cmd');
add(FileType, 'ttf otf woff woff2');
add(FileText, 'md markdown txt rst tex pdf doc docx odt rtf epub log');
add(FileBox, 'nbt schem schematic litematic mcstructure');
add(FileTerminal, 'mcfunction');
add(FileMusic, 'mid midi');
add(FileText, 'eml ics');
add(FileLock, 'lock');

const BY_NAME: Record<string, Component> = {
	'.gitignore': FileCog,
	'.gitattributes': FileCog,
	'.editorconfig': FileCog,
	'.env': FileLock,
	dockerfile: FileCog,
	makefile: FileTerminal
};

/** Outline icon for a folder. */
export function folderIcon(expanded = false): Component {
	return expanded ? FolderOpen : Folder;
}

/** Outline icon for a file name. */
export function fileIcon(name: string): Component {
	return BY_NAME[name.toLowerCase()] ?? BY_EXTENSION[extname(name)] ?? File;
}
