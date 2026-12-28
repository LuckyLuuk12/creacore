import { t } from '#lib/i18n/index.ts';
/** Resource pack formats per Minecraft (Java Edition) version, and `pack.mcmeta`. */

export interface GameVersion {
	/** Versions with this format, "1.21.7 to 1.21.8". */
	label: string;
	format: number;
}

/** Releases only, oldest first. A newer format than the last can still be typed in the file itself. */
export const VERSIONS: GameVersion[] = [
	{ label: '1.6.1 to 1.8.9', format: 1 },
	{ label: '1.9 to 1.10.2', format: 2 },
	{ label: '1.11 to 1.12.2', format: 3 },
	{ label: '1.13 to 1.14.4', format: 4 },
	{ label: '1.15 to 1.16.1', format: 5 },
	{ label: '1.16.2 to 1.16.5', format: 6 },
	{ label: '1.17', format: 7 },
	{ label: '1.18', format: 8 },
	{ label: '1.19 to 1.19.2', format: 9 },
	{ label: '1.19.3', format: 12 },
	{ label: '1.19.4', format: 13 },
	{ label: '1.20 to 1.20.1', format: 15 },
	{ label: '1.20.2', format: 18 },
	{ label: '1.20.3 to 1.20.4', format: 22 },
	{ label: '1.20.5 to 1.20.6', format: 32 },
	{ label: '1.21 to 1.21.1', format: 34 },
	{ label: '1.21.2 to 1.21.3', format: 42 },
	{ label: '1.21.4', format: 46 },
	{ label: '1.21.5', format: 55 },
	{ label: '1.21.6', format: 63 },
	{ label: '1.21.7 to 1.21.8', format: 64 },
	{ label: '1.21.9 to 1.21.10', format: 69 },
	{ label: '1.21.11', format: 75 },
	{ label: '26.1', format: 84 },
	{ label: '26.2', format: 88 },
	{ label: '26.3', format: 97 },
	{ label: '26.4', format: 104 }
];

/** From this format on, `min_format` and `max_format` say what a pack supports. */
const RANGE_FIELDS = 65;

export interface PackMeta {
	description: unknown;
	from: number;
	to: number;
}

const major = (value: unknown): number | undefined => {
	const n = Array.isArray(value) ? value[0] : value;
	return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

export function readMeta(json: unknown): PackMeta | undefined {
	const pack = (json as { pack?: Record<string, unknown> } | undefined)?.pack;
	if (!pack || typeof pack !== 'object') return undefined;
	const supported = pack.supported_formats;
	const range = supported && typeof supported === 'object' && !Array.isArray(supported) ? (supported as Record<string, unknown>) : undefined;
	const list = Array.isArray(supported) ? supported : typeof supported === 'number' ? [supported] : [];
	const single = major(pack.pack_format);
	const from = major(pack.min_format) ?? major(range?.min_inclusive) ?? major(list[0]) ?? single;
	const to = major(pack.max_format) ?? major(range?.max_inclusive) ?? major(list.at(-1)) ?? single ?? from;
	if (from === undefined || to === undefined) return undefined;
	return { description: pack.description ?? '', from, to };
}

/** `json` with other formats and description; everything else in it stays. */
export function writeMeta(json: Record<string, unknown>, meta: PackMeta): Record<string, unknown> {
	const [from, to] = meta.from <= meta.to ? [meta.from, meta.to] : [meta.to, meta.from];
	const { pack_format: _p, supported_formats: _s, min_format: _min, max_format: _max, description: _d, ...rest } = (json.pack ?? {}) as Record<string, unknown>;
	const pack: Record<string, unknown> = { description: meta.description };
	// Versions before 1.21.9 only know these two.
	if (from < RANGE_FIELDS) {
		pack.pack_format = to < RANGE_FIELDS ? to : from;
		if (from !== to) pack.supported_formats = { min_inclusive: from, max_inclusive: to };
	}
	if (to >= RANGE_FIELDS) {
		pack.min_format = from;
		pack.max_format = to;
	}
	return { ...json, pack: { ...pack, ...rest } };
}

/** The versions a range covers, in words. */
export function rangeLabel(from: number, to: number): string {
	const inside = VERSIONS.filter((v) => v.format >= from && v.format <= to);
	const first = inside[0]?.label.split(' to ')[0];
	const last = inside.at(-1)?.label.split(' to ').at(-1);
	return !first ? t('no released version') : first === last ? first : t(`${first} to ${last}`);
}
