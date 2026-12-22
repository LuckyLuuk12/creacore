import { describe, expect, it } from 'vitest';
import { addCues, captionAt, captionsNote, captionsOf, changeCaption, cutWords, mergeWithNext, parseSubtitles, pauses, placeCaptions, readable, setSpeech, splitCaption, toCues, wrap, writeSrt, writeVtt } from './captions';
import { addAsset, clipEnd, cutOut, emptyProject, move, parseProject, placeAsset, setSpeed, split, type Asset, type Project } from './timeline';

const film: Asset = { id: 'm1', path: '/a.mp4', name: 'a.mp4', kind: 'video', duration: 20, width: 100, height: 100, hasAudio: true };
const project = (): Project => placeAsset(addAsset(emptyProject(), film), 'm1', 0).project;
const all = (p: Project) => p.clips.map((c) => c.id);
const times = (p: Project) => placeCaptions(p).map((c) => [c.start, c.end, c.caption.text]);
const spoken = () => setSpeech(project(), 'm1', 0, 20, [{ start: 2, end: 4, text: 'one' }, { start: 6, end: 9, text: 'two' }]);

describe('places', () => {
	it('shows a caption once for a linked picture and sound', () => {
		expect(times(spoken())).toEqual([[2, 4, 'one'], [6, 9, 'two']]);
	});
	it('follows clips that move, speed up and are cut', () => {
		const p = spoken();
		expect(times(move(p, all(p), 10))).toEqual([[12, 14, 'one'], [16, 19, 'two']]);
		expect(times(setSpeed(p, all(p), 2))).toEqual([[1, 2, 'one'], [3, 4.5, 'two']]);
		const cut = split(p, all(p), 7).project;
		expect(times(cut)).toEqual([[2, 4, 'one'], [6, 7, 'two'], [7, 9, 'two']]);
		expect(times({ ...cut, clips: cut.clips.filter((c) => c.start < 7) })).toEqual([[2, 4, 'one'], [6, 7, 'two']]);
	});
	it('ties new captions to the file under them, or to the timeline', () => {
		const p = addCues(setSpeed(project(), all(project()), 1), [{ start: 1, end: 2, text: 'x' }, { start: 30, end: 31, text: 'y' }]).project;
		expect(captionsOf(p).items.map((c) => c.assetId)).toEqual([undefined, 'm1']);
	});
	it('finds the caption at a time', () => {
		const placed = placeCaptions(spoken());
		expect([1, 2, 4, 6.5].map((t) => captionAt(placed, t)?.caption.text)).toEqual([undefined, 'one', undefined, 'two']);
	});
	it('survives saving, and projects without captions open as before', () => {
		expect(parseProject(JSON.stringify(spoken())).captions?.items).toHaveLength(2);
		expect(parseProject(JSON.stringify(project())).captions).toBeUndefined();
	});
});

describe('cutting by text', () => {
	const spans = (p: Project) => p.clips.map((c) => [c.trackId, c.start, clipEnd(c), c.in, c.out]);
	it('cuts a caption out of picture and sound', () => {
		const from = spoken();
		const { project: p, at } = cutWords(from, placeCaptions(from)[0]!);
		expect(at).toBe(2);
		expect(spans(p)).toEqual([['v1', 0, 2, 0, 2], ['v1', 2, 18, 4, 20], ['a1', 0, 2, 0, 2], ['a1', 2, 18, 4, 20]]);
		expect(times(p)).toEqual([[4, 7, 'two']]);
		// Picture and sound stay linked on each side of the cut, but not across it.
		const [v1, v2, a1, a2] = p.clips.map((c) => c.link);
		expect([v1 === a1, v2 === a2, v1 === v2]).toEqual([true, true, false]);
	});
	it('cuts whole words inside a caption', () => {
		const p = setSpeech(project(), 'm1', 0, 20, [{ start: 0, end: 12, text: 'aaaa bbbb cccc' }]);
		const cut = cutWords(p, placeCaptions(p)[0]!, 6, 8).project;
		expect(times(cut).map((t) => t[2])).toEqual(['aaaa', 'cccc']);
		expect(clipEnd(cut.clips[1]!)).toBeCloseTo(16, 0);
	});
	it('takes several stretches out, also at the edges of clips', () => {
		const whole = project();
		const p = split(whole, all(whole), 10).project;
		expect(spans(cutOut(p, [{ start: 9, end: 9.99 }, { start: 0, end: 1 }, { start: 0.5, end: 2 }])).slice(0, 2)).toEqual([['v1', 0, 7, 2, 9], ['v1', 7, 17, 10, 20]]);
		expect(cutOut(p, [{ start: 0, end: 20 }]).clips).toEqual([]);
		expect(cutOut(p, [])).toBe(p);
		const fast = setSpeed(whole, all(whole), 2);
		expect(spans(cutOut(fast, [{ start: 2, end: 4 }])).slice(0, 2)).toEqual([['v1', 0, 2, 0, 4], ['v1', 2, 8, 8, 20]]);
	});
	it('moves captions tied to the timeline', () => {
		const p = addCues(emptyProject(), [{ start: 1, end: 2, text: 'a' }, { start: 3, end: 4, text: 'b' }, { start: 3.5, end: 8, text: 'c' }]).project;
		expect(times(cutOut(p, [{ start: 3, end: 5 }]))).toEqual([[1, 2, 'a'], [3, 6, 'c']]);
	});
	it('finds pauses', () => {
		expect(pauses(spoken()).map((r) => [r.start, r.end])).toEqual([[4.2, 5.8]]);
		expect(times(cutOut(spoken(), pauses(spoken()))).map((t) => t[2])).toEqual(['one', 'two']);
	});
});

describe('changes', () => {
	it('split and merge', () => {
		const p = addCues(emptyProject(), [{ start: 0, end: 10, text: 'hello there you' }]).project;
		const id = captionsOf(p).items[0]!.id;
		const parted = splitCaption(p, id, 5);
		expect(times(parted)).toEqual([[0, 3.571, 'hello'], [3.571, 10, 'there you']]);
		expect(times(mergeWithNext(parted, id))).toEqual([[0, 10, 'hello there you']]);
		expect(splitCaption(p, id, 0)).toEqual(p);
	});
	it('keep a caption longer than nothing', () => {
		const p = spoken();
		expect(captionsOf(changeCaption(p, captionsOf(p).items[0]!.id, { out: 1 })).items[0]).toMatchObject({ in: 2, out: 2.1 });
	});
	it('replace speech only where it was recognized again', () => {
		expect(times(setSpeech(spoken(), 'm1', 5, 20, [{ start: 7, end: 8, text: 'new' }]))).toEqual([[2, 4, 'one'], [7, 8, 'new']]);
	});
});

describe('files', () => {
	const cues = [{ start: 1.5, end: 3661.25, text: 'a < b\n& c' }, { start: 3662, end: 3663, text: 'd' }];
	it('reads back what it writes', () => {
		expect(writeSrt(cues)).toContain('1\n00:00:01,500 --> 01:01:01,250\na < b\n& c\n\n2\n');
		expect(parseSubtitles(writeSrt(cues))).toEqual(cues);
		expect(parseSubtitles(writeVtt(cues))).toEqual(cues);
	});
	it('reads untidy files', () => {
		const text = '\uFEFFWEBVTT - x\r\nNOTE hi\r\n\r\nid\r\n01:02.5 --> 01:04.000 align:start\r\n<v Bob>Hi <i>you</i>\r\n3\r\n00:01:05,000 --> 00:01:06,000\r\n{\\an8}Next\r\n\r\nbad --> worse\r\nx\r\n\r\n00:00:09,000 --> 00:00:08,000\r\nbackwards';
		expect(parseSubtitles(text)).toEqual([{ start: 62.5, end: 64, text: 'Hi you' }, { start: 65, end: 66, text: 'Next' }]);
		expect(parseSubtitles('nothing here')).toEqual([]);
	});
	it('ends a cue where the next begins', () => {
		const p = addCues(emptyProject(), [{ start: 0, end: 5, text: 'a' }, { start: 3, end: 6, text: 'b' }]).project;
		expect(toCues(placeCaptions(p)).map((c) => c.end)).toEqual([3, 6]);
	});
	it('writes a note', () => {
		expect(captionsNote('T', cues)).toBe('# T\n\n- **0:01** a < b & c\n- **1:01:02** d\n');
	});
});

it('breaks long speech into readable pieces without losing words', () => {
	const text = 'This is the first sentence of the speech. And here comes a second one, which goes on for rather a long time without any end in sight, as speeches do.';
	const parts = readable([{ start: 0, end: 10, text }]);
	expect(parts.map((c) => c.text).join(' ')).toBe(text);
	expect(parts[0]!.text).toBe('This is the first sentence of the speech.');
	expect(Math.max(...parts.map((c) => c.text.length))).toBeLessThanOrEqual(84);
	expect([parts[0]!.start, parts.at(-1)!.end]).toEqual([0, 10]);
	expect(readable([{ start: 0, end: 4, text: '字'.repeat(200) }]).every((c) => c.text.length <= 42)).toBe(true);
});

it('wraps lines by width', () => {
	expect(wrap('aa bb cc\ndd', 5, (s) => s.length)).toBe('aa bb\ncc\ndd');
});
