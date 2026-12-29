/**
 * Captions: lines of text with a start and an end. A caption of a file on
 * the timeline keeps the file's own times, so it moves, is cut and speeds up
 * with the clip. Others (from a subtitle file, over a gap) keep the times of
 * the timeline. Plain data and pure functions, like `timeline.ts`.
 */
import { htmlText } from '#lib/core/html/html-text.ts';
import type { TextStyle } from './text';
import { assetOf, clipEnd, cutOut, newId, trackOf, type Clip, type Project, type Range } from './timeline';

export interface Caption {
	id: string;
	text: string;
	/** Seconds: in the source of `assetId`, or on the timeline without one. */
	in: number;
	out: number;
	assetId?: string;
}

export interface CaptionStyle {
	font: string;
	/** Line height basis as a share of the frame's height, so it fits any size. */
	size: number;
	color: string;
	bold: boolean;
	outlineColor: string;
	/** Outline as a share of the text's size. */
	outline: number;
	background: boolean;
	backgroundColor: string;
	backgroundOpacity: number;
	position: 'top' | 'middle' | 'bottom';
}

export interface Captions {
	items: Caption[];
	style: Partial<CaptionStyle>;
	/** Not shown and not exported. */
	off?: boolean;
}

export const DEFAULT_STYLE: CaptionStyle = {
	font: 'Segoe UI',
	size: 0.05,
	color: '#ffffff',
	bold: false,
	outlineColor: '#000000',
	outline: 0.08,
	background: true,
	backgroundColor: '#000000',
	backgroundOpacity: 0.6,
	position: 'bottom'
};

/** A caption where it shows on the timeline; one caption shows several times when its clip is used again. */
export interface Placed {
	caption: Caption;
	start: number;
	end: number;
}

export const captionsOf = (p: Project): Captions => p.captions ?? { items: [], style: {} };
export const styleOf = (p: Project): CaptionStyle => ({ ...DEFAULT_STYLE, ...p.captions?.style });
const round = (t: number) => Math.round(t * 1000) / 1000;

/** The clips a file is heard or seen through; of a linked picture and sound just one. */
function carriers(p: Project, assetId: string): Clip[] {
	const seen = new Set<string>();
	return p.clips.filter((c) => {
		if (c.assetId !== assetId || c.text || trackOf(p, c) === undefined) return false;
		if (c.link && seen.has(c.link)) return false;
		if (c.link) seen.add(c.link);
		return true;
	});
}

export function placeCaptions(p: Project): Placed[] {
	const items = captionsOf(p).items;
	const clips = new Map<string, Clip[]>();
	const out: Placed[] = [];
	for (const caption of items) {
		if (!caption.assetId) {
			out.push({ caption, start: caption.in, end: caption.out });
			continue;
		}
		let of = clips.get(caption.assetId);
		if (!of) clips.set(caption.assetId, (of = carriers(p, caption.assetId)));
		for (const c of of) {
			const from = Math.max(caption.in, c.in);
			const to = Math.min(caption.out, c.out);
			// A sliver left by a cut would only flash.
			if (to - from < 0.05) continue;
			out.push({ caption, start: round(c.start + (from - c.in) / c.speed), end: round(c.start + (to - c.in) / c.speed) });
		}
	}
	return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The caption at `time`; of overlapping ones the latest. */
export function captionAt(placed: readonly Placed[], time: number): Placed | undefined {
	let hit: Placed | undefined;
	for (const c of placed) {
		if (c.start > time) break;
		if (time < c.end) hit = c;
	}
	return hit;
}

/** Ties a stretch of the timeline to the file heard there (a sound before a picture), if one file covers its start. */
function bind(p: Project, start: number, end: number): Omit<Caption, 'id' | 'text'> {
	const under = p.clips.filter((c) => !c.text && start >= c.start && start < clipEnd(c) && !trackOf(p, c)?.off && ['video', 'audio'].includes(assetOf(p, c)?.kind ?? ''));
	const clip = under.find((c) => trackOf(p, c)?.kind === 'audio') ?? under[0];
	if (!clip) return { in: round(start), out: round(end) };
	const source = (t: number) => round(clip.in + (t - clip.start) * clip.speed);
	return { assetId: clip.assetId, in: source(start), out: source(end) };
}

// ---- changes ------------------------------------------------------------------------

const withItems = (p: Project, items: Caption[]): Project => ({ ...p, captions: { ...captionsOf(p), items } });
const byTime = (items: Caption[]) => [...items].sort((a, b) => (a.assetId ?? '').localeCompare(b.assetId ?? '') || a.in - b.in);

/** Adds captions given in timeline seconds. */
export function addCues(p: Project, cues: readonly Cue[]): { project: Project; ids: string[] } {
	const added = cues.map((c) => ({ id: newId('s'), text: c.text, ...bind(p, c.start, c.end) }));
	return { project: withItems(p, byTime([...captionsOf(p).items, ...added])), ids: added.map((c) => c.id) };
}

/** Replaces the captions of a file between two source times (recognized speech, in source seconds). */
export function setSpeech(p: Project, assetId: string, from: number, to: number, cues: readonly Cue[]): Project {
	const kept = captionsOf(p).items.filter((c) => c.assetId !== assetId || c.out <= from || c.in >= to);
	return withItems(p, byTime([...kept, ...cues.map((c) => ({ id: newId('s'), text: c.text, assetId, in: round(c.start), out: round(c.end) }))]));
}

export function changeCaption(p: Project, id: string, change: Partial<Pick<Caption, 'text' | 'in' | 'out'>>): Project {
	return withItems(
		p,
		captionsOf(p).items.map((c) => {
			if (c.id !== id) return c;
			const next = { ...c, ...change };
			return next.out - next.in < 0.1 ? { ...next, out: round(next.in + 0.1) } : next;
		})
	);
}

export const removeCaptions = (p: Project, ids: ReadonlySet<string>) => withItems(p, captionsOf(p).items.filter((c) => !ids.has(c.id)));

/** Splits a caption at a place in its text; the time is shared by length. */
export function splitCaption(p: Project, id: string, at: number): Project {
	return withItems(
		p,
		captionsOf(p).items.flatMap((c) => {
			if (c.id !== id) return [c];
			const [first, second] = [c.text.slice(0, at).trim(), c.text.slice(at).trim()];
			if (!first || !second) return [c];
			const middle = round(c.in + ((c.out - c.in) * first.length) / (first.length + second.length));
			return [
				{ ...c, text: first, out: middle },
				{ ...c, id: newId('s'), text: second, in: middle }
			];
		})
	);
}

/**
 * Cuts words (characters `from` to `to` of the caption's text) out of the
 * video, with their sound and picture. When each word is said is not known:
 * the caption's time is shared by length, as in `splitCaption`.
 */
export function cutWords(p: Project, placed: Placed, from = 0, to = Infinity): { project: Project; at: number } {
	const { id, text } = placed.caption;
	// Whole words only.
	while (from > 0 && /\S/.test(text[from] ?? '') && /\S/.test(text[from - 1]!)) from--;
	while (to < text.length && to > 0 && /\S/.test(text[to]!) && /\S/.test(text[to - 1]!)) to++;
	let project = to < text.length ? splitCaption(p, id, to) : p;
	const before = new Set(captionsOf(project).items.map((c) => c.id));
	if (from > 0) project = splitCaption(project, id, from);
	const piece = captionsOf(project).items.find((c) => !before.has(c.id))?.id ?? id;
	const range = placeCaptions(project).find((c) => c.caption.id === piece && c.start >= placed.start - 0.01 && c.end <= placed.end + 0.01);
	return range ? { project: cutOut(project, [range]), at: range.start } : { project: p, at: placed.start };
}

/** Stretches without speech between captions, `keep` seconds away from the words on both sides. */
export function pauses(p: Project, least = 0.8, keep = 0.2): Range[] {
	const out: Range[] = [];
	let end: number | undefined;
	for (const c of placeCaptions(p)) {
		if (end !== undefined && c.start - end >= least) out.push({ start: end + keep, end: c.start - keep });
		end = Math.max(end ?? 0, c.end);
	}
	return out;
}

/** Joins a caption with the next one of the same file. */
export function mergeWithNext(p: Project, id: string): Project {
	const items = captionsOf(p).items;
	const first = items.find((c) => c.id === id);
	const next = first && items.filter((c) => c.assetId === first.assetId && c.in >= first.in && c.id !== id).sort((a, b) => a.in - b.in)[0];
	if (!first || !next) return p;
	return withItems(
		p,
		items.filter((c) => c !== next).map((c) => (c === first ? { ...c, text: `${c.text} ${next.text}`.trim(), out: Math.max(c.out, next.out) } : c))
	);
}

export const setStyle = (p: Project, style: Partial<CaptionStyle>): Project => ({ ...p, captions: { ...captionsOf(p), style: { ...captionsOf(p).style, ...style } } });
export const setCaptionsOff = (p: Project, off: boolean): Project => ({ ...p, captions: { ...captionsOf(p), off } });

// ---- SRT and VTT ----------------------------------------------------------------------

export interface Cue {
	start: number;
	end: number;
	text: string;
}

function stamp(seconds: number, separator: string): string {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const two = (n: number) => String(n).padStart(2, '0');
	return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${separator}${String(ms % 1000).padStart(3, '0')}`;
}

/** An empty line would end a cue early. */
const cueText = (text: string) => text.trim().replace(/\n\s*\n/g, '\n');

/** Cues that do not overlap: each ends where the next begins at the latest. */
export function toCues(placed: readonly Placed[]): Cue[] {
	return placed
		.filter((c) => c.caption.text.trim())
		.map((c, i, all) => ({ start: c.start, end: Math.min(c.end, Math.max(all[i + 1]?.start ?? Infinity, c.start + 0.05)), text: c.caption.text }));
}

export const writeSrt = (cues: readonly Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${cueText(c.text)}\n`).join('\n');
export const writeVtt = (cues: readonly Cue[]) =>
	`WEBVTT\n\n${cues.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${cueText(c.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n`).join('\n')}`;

function seconds(stampText: string): number | undefined {
	const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(stampText.trim());
	if (!m) return undefined;
	return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? '0').padEnd(3, '0')) / 1000;
}

const plain = (text: string) =>
	htmlText(text)
		.replace(/\{\\[^{}]*\}/g, '')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.trim();

/** Reads SRT or VTT, leaving out what it cannot read. Markup is taken out. */
export function parseSubtitles(text: string): Cue[] {
	const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
	const cues: Cue[] = [];
	for (let i = 0; i < lines.length; i++) {
		const times = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(lines[i]!);
		if (!times) continue;
		const [start, end] = [seconds(times[1]!), seconds(times[2]!)];
		const body: string[] = [];
		// Files without empty lines between cues: a number and a time end the text too.
		while (i + 1 < lines.length && lines[i + 1]!.trim() && !lines[i + 1]!.includes('-->') && !(/^\d+$/.test(lines[i + 1]!.trim()) && lines[i + 2]?.includes('-->'))) body.push(lines[++i]!);
		const content = plain(body.join('\n'));
		if (start !== undefined && end !== undefined && end > start && content) cues.push({ start, end, text: content });
	}
	return cues.sort((a, b) => a.start - b.start);
}

/** Recognized or imported text in pieces short enough to read: about two lines of 42 characters, ending at sentences and commas where possible. */
export function readable(cues: readonly Cue[], limit = 84): Cue[] {
	return cues.flatMap((cue) => {
		const words = cue.text.trim().split(/\s+/).filter(Boolean);
		const parts: string[] = [];
		let part = '';
		for (const word of words) {
			if (part && (part.length + 1 + word.length > limit || (part.length > limit * 0.35 && /[.!?…]["')]?$/.test(part)) || (part.length > limit * 0.7 && /[,;:]$/.test(part)))) {
				parts.push(part);
				part = '';
			}
			part = part ? `${part} ${word}` : word;
		}
		if (part) parts.push(part);
		// Languages without spaces come as one long word.
		const pieces = parts.flatMap((s) => (s.length > limit * 1.5 ? (s.match(new RegExp(`[\\s\\S]{1,${Math.floor(limit / 2)}}`, 'gu')) ?? [s]) : [s]));
		const total = pieces.reduce((sum, s) => sum + s.length, 0);
		let at = cue.start;
		return pieces.map((text) => {
			const start = at;
			at += ((cue.end - cue.start) * text.length) / total;
			return { start: round(start), end: round(at), text };
		});
	});
}

/** The captions as a Markdown note, with a time per line. */
export function captionsNote(title: string, cues: readonly Cue[]): string {
	const time = (t: number) => {
		const s = Math.floor(t);
		const two = (n: number) => String(n).padStart(2, '0');
		return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
	};
	return `# ${title}\n\n${cues.map((c) => `- **${time(c.start)}** ${c.text.replace(/\s*\n\s*/g, ' ')}`).join('\n')}\n`;
}

// ---- drawing --------------------------------------------------------------------------

/** Wraps text into lines no wider than `width`, measured by `measure`. */
export function wrap(text: string, width: number, measure: (s: string) => number): string {
	return text
		.split('\n')
		.map((line) => {
			const out: string[] = [];
			let row = '';
			for (const word of line.split(/\s+/)) {
				if (row && measure(`${row} ${word}`) > width) {
					out.push(row);
					row = word;
				} else row = row ? `${row} ${word}` : word;
			}
			return [...out, row].join('\n');
		})
		.join('\n');
}

let ruler: CanvasRenderingContext2D | null | undefined;

/** A caption as a text style that `text.ts` draws, wrapped to fit the frame. */
export function captionText(text: string, style: CaptionStyle, frame: { width: number; height: number }): TextStyle {
	const size = Math.max(8, Math.round(style.size * frame.height));
	ruler ??= document.createElement('canvas').getContext('2d');
	if (ruler) ruler.font = `${style.bold ? 700 : 400} ${size}px "${style.font}", sans-serif`;
	return {
		content: ruler ? wrap(text, frame.width * 0.84, (s) => ruler!.measureText(s).width) : text,
		font: style.font,
		size,
		color: style.color,
		bold: style.bold,
		italic: false,
		align: 'center',
		outline: style.background ? 0 : Math.round(style.outline * size),
		outlineColor: style.outlineColor,
		shadow: 0,
		shadowColor: '#000000',
		background: style.background,
		backgroundColor: style.backgroundColor,
		backgroundOpacity: style.backgroundOpacity
	};
}

/** Top of a caption picture of this height in the frame. */
export function captionTop(height: number, position: CaptionStyle['position'], frameHeight: number): number {
	const margin = frameHeight * 0.05;
	return Math.round(position === 'top' ? margin : position === 'middle' ? (frameHeight - height) / 2 : frameHeight - margin - height);
}

/** Captions as the export needs them: pictures of one size, each with its time, all drawn at the same place. */
export interface CaptionStrip {
	x: number;
	y: number;
	width: number;
	height: number;
	/** Shown between captions. */
	blank: string;
	frames: { source: string; start: number; end: number }[];
}

export function captionStrip(p: Project, draw: (style: TextStyle) => HTMLCanvasElement): CaptionStrip | undefined {
	if (p.captions?.off) return undefined;
	const cues = toCues(placeCaptions(p));
	if (!cues.length) return undefined;
	const style = styleOf(p);
	const texts = new Map<string, HTMLCanvasElement>();
	for (const c of cues) if (!texts.has(c.text)) texts.set(c.text, draw(captionText(c.text, style, p)));
	const drawn = [...texts.values()];
	const width = Math.max(...drawn.map((c) => c.width));
	const height = Math.max(...drawn.map((c) => c.height));
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const g = canvas.getContext('2d')!;
	const picture = (image?: HTMLCanvasElement) => {
		g.clearRect(0, 0, width, height);
		if (image) g.drawImage(image, Math.round((width - image.width) / 2), style.position === 'top' ? 0 : style.position === 'middle' ? Math.round((height - image.height) / 2) : height - image.height);
		return canvas.toDataURL('image/png');
	};
	const urls = new Map([...texts].map(([text, image]) => [text, picture(image)]));
	return {
		x: Math.round((p.width - width) / 2),
		y: captionTop(height, style.position, p.height),
		width,
		height,
		blank: picture(),
		frames: cues.map((c) => ({ source: urls.get(c.text)!, start: c.start, end: c.end }))
	};
}
