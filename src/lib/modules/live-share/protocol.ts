/** What a host and its guests send each other once they are connected (docs/decisions/0073). */
import type { WireUpdate } from './text-room';

export type Access = 'view' | 'edit';

export const MAX_NAME = 32;
/** Of a picture as a data URL. */
export const MAX_PICTURE = 24_000;
/** Id of the host among the people. */
export const HOST = 'host';

export interface Profile {
	name: string;
	/** Small picture as a data URL. */
	picture?: string;
}

export interface Person extends Profile {
	id: string;
	access: Access;
}

/** The folder (or one file in it) that is shared now. */
export interface ShareInfo {
	id: number;
	name: string;
	only?: string;
}

/** Where somebody is. Without `doc`: in nothing that is shared. */
export interface Place {
	doc?: string;
	anchor?: number;
	head?: number;
}

export type ToGuest =
	| { t: 'welcome'; you: string; people: Person[] }
	| { t: 'share'; share: ShareInfo }
	| { t: 'paused' }
	| { t: 'people'; people: Person[] }
	/** `doc` is the name the file has on disk. */
	| { t: 'opened'; n: number; doc: string; version: number; text: string }
	| { t: 'failed'; n: number; error: string }
	| { t: 'saved'; n: number }
	| { t: 'updates'; doc: string; updates: WireUpdate[] }
	/** Renamed or deleted. */
	| { t: 'closed'; doc: string }
	| { t: 'reset'; doc: string; version: number; text: string }
	| ({ t: 'at'; by: string } & Place)
	| { t: 'changed'; folders: string[] }
	| { t: 'bye'; reason: 'ended' | 'removed' };

export type ToHost =
	| { t: 'open'; n: number; share: number; doc: string }
	| { t: 'close'; share: number; doc: string }
	| { t: 'push'; share: number; doc: string; version: number; changes: unknown[] }
	| { t: 'save'; n: number; share: number; doc: string }
	| ({ t: 'at' } & Place);

/** A name as people may type it: no control characters, or ones that hide or turn text around. */
export function cleanName(value: unknown, fallback = 'Guest'): string {
	if (typeof value !== 'string') return fallback;
	const clean = value.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/gu, '').replace(/\s+/g, ' ').trim();
	// Marks that pile up over other lines.
	const calm = clean.replace(/(\p{M}{2})\p{M}+/gu, '$1');
	return [...calm].slice(0, MAX_NAME).join('').trim() || fallback;
}

/** Only a small PNG, JPEG or WebP: never an address, which would tell its server who looks. */
export function cleanPicture(value: unknown): string | undefined {
	return typeof value === 'string' && value.length <= MAX_PICTURE && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : undefined;
}

export const cleanProfile = (value: { name?: unknown; picture?: unknown }): Profile => ({ name: cleanName(value.name), picture: cleanPicture(value.picture) });

export function cleanPlace(m: { doc?: unknown; anchor?: unknown; head?: unknown }): Place {
	const position = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
	return typeof m.doc === 'string' && m.doc.length < 4096 ? { doc: m.doc, anchor: position(m.anchor), head: position(m.head) } : {};
}

/** Files that can run something, or make a tool run it: the host sees it when guests changed them. */
export function canRun(path: string): boolean {
	const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
	return (
		/(^|\/)(\.vscode|\.github|\.idea|\.husky|node_modules)\//i.test(path) ||
		/\.(exe|msi|com|scr|bat|cmd|ps1|psm1|vbs|js|mjs|cjs|ts|mts|cts|jse|wsf|hta|lnk|reg|sh|bash|zsh|fish|command|py|pyw|rb|pl|php|lua|jar|gradle|kts|app|desktop|dll|so|dylib)$/.test(name) ||
		/^(package\.json|composer\.json|deno\.jsonc?|cargo\.toml|makefile|gnumakefile|justfile|dockerfile|gemfile|rakefile|pom\.xml|setup\.cfg|pyproject\.toml|.*\.config\.\w+|\.\w+rc)$/.test(name)
	);
}

const COLOURS = ['#e2558f', '#3f86f0', '#1fa67a', '#d9821f', '#8a6cf5', '#22a5b8', '#d1503f', '#7a9a2b'];

export function colourOf(id: string): string {
	return id === HOST ? COLOURS[0]! : COLOURS[1 + ((Number(id.slice(1)) - 1) % (COLOURS.length - 1))] ?? COLOURS[1]!;
}
