/** Reads MIDI files: which notes sound when, by which instrument. */

export interface Note {
	/** Seconds. */
	start: number;
	end: number;
	pitch: number;
	/** 0 to 1, with the volume of the channel at that moment. */
	volume: number;
	/** -1 (left) to 1. */
	pan: number;
}
export interface Part {
	name: string;
	channel: number;
	/** General MIDI number, 0 to 127. */
	program: number;
	drums: boolean;
	notes: Note[];
}
export interface Song {
	name: string;
	length: number;
	parts: Part[];
	/** Starts of bars, in seconds. */
	bars: number[];
	bpm: number;
	/** Lyrics and marks with their time. */
	words: { at: number; text: string }[];
}

interface Event {
	tick: number;
	order: number;
	track: number;
	status: number;
	a: number;
	b: number;
	data?: Uint8Array;
}

const MOST_NOTES = 1_000_000;

export function readMidi(bytes: Uint8Array): Song {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	// Some are wrapped in a RIFF file.
	let at = 0;
	if (tag(0) === 'RIFF') while (at < Math.min(bytes.length - 4, 1000) && tag(at) !== 'MThd') at++;
	if (tag(at) !== 'MThd' || bytes.length < at + 14) throw new Error('This is not a MIDI file');
	const separate = view.getUint16(at + 8) === 2;
	const division = view.getUint16(at + 12);
	at += 8 + view.getUint32(at + 4);

	const events: Event[] = [];
	let track = 0;
	let after = 0;
	for (; at + 8 <= bytes.length; ) {
		const length = view.getUint32(at + 4);
		const kind = tag(at);
		at += 8;
		const end = Math.min(bytes.length, at + length);
		if (kind === 'MTrk') {
			let p = at;
			let tick = separate ? after : 0;
			let running = 0;
			const number = () => {
				let n = 0;
				for (let i = 0; i < 4 && p < end; i++) {
					const b = bytes[p++]!;
					n = n * 128 + (b & 127);
					if (!(b & 128)) break;
				}
				return n;
			};
			while (p < end) {
				tick += number();
				let status = bytes[p]!;
				if (status & 0x80) p++;
				else status = running;
				if (status === undefined || status < 0x80) break;
				if (status === 0xff || status === 0xf0 || status === 0xf7) {
					const type = status === 0xff ? bytes[p++]! : 0;
					const size = number();
					if (status === 0xff) events.push({ tick, order: events.length, track, status, a: type, b: 0, data: bytes.subarray(p, Math.min(end, p + size)) });
					p += size;
					if (type === 0x2f && status === 0xff) break;
				} else if (status < 0xf0) {
					running = status;
					const two = (status & 0xe0) !== 0xc0;
					events.push({ tick, order: events.length, track, status, a: bytes[p]! & 127, b: two ? (bytes[p + 1] ?? 0) & 127 : 0 });
					p += two ? 2 : 1;
				}
			}
			after = tick;
			track++;
		}
		at = end;
	}
	events.sort((x, y) => x.tick - y.tick || x.order - y.order);

	// Time: ticks per beat with changes of tempo, or per frame of film.
	const frames = division & 0x8000 ? 256 - (division >> 8) : 0;
	const perTick = frames ? 1 / ((frames === 29 ? 29.97 : frames) * (division & 255 || 1)) : 0;
	const beat = division || 480;
	let tempo = 0.5;
	let bpm: number | undefined;
	let [lastTick, now] = [0, 0];
	const words: Song['words'] = [];
	const names = new Map<number, string>();
	const parts = new Map<string, Part>();
	const programs = new Array<number>(16).fill(0);
	const levels = new Array<number>(16).fill(100);
	const expression = new Array<number>(16).fill(127);
	const pans = new Array<number>(16).fill(64);
	const pedal = new Array<boolean>(16).fill(false);
	const held: Note[][] = Array.from({ length: 16 }, () => []);
	const sounding = new Map<number, Note[]>();
	const signatures: { tick: number; ticks: number }[] = [];
	const times: [tick: number, at: number, perTick: number][] = [[0, 0, perTick || tempo / beat]];
	let count = 0;
	const text = (data: Uint8Array) => {
		try {
			return new TextDecoder('utf-8', { fatal: true }).decode(data);
		} catch {
			return new TextDecoder('windows-1252').decode(data);
		}
	};
	for (const e of events) {
		now += (e.tick - lastTick) * (perTick || tempo / beat);
		lastTick = e.tick;
		if (e.status === 0xff) {
			const d = e.data!;
			if (e.a === 0x51 && d.length >= 3 && !frames) {
				tempo = ((d[0]! << 16) | (d[1]! << 8) | d[2]!) / 1e6 || 0.5;
				bpm ??= 60 / tempo;
				times.push([e.tick, now, tempo / beat]);
			} else if (e.a === 0x58 && d.length >= 2) signatures.push({ tick: e.tick, ticks: (beat * 4 * (d[0] || 4)) / 2 ** Math.min(d[1]!, 6) });
			else if (e.a === 3 && d.length && !names.has(e.track)) names.set(e.track, text(d).replace(/\0/g, '').trim());
			else if (e.a === 5 || e.a === 6) words.push({ at: now, text: text(d) });
			continue;
		}
		const channel = e.status & 15;
		const kind = e.status >> 4;
		const id = channel * 128 + e.a;
		if (kind === 9 && e.b) {
			if (++count > MOST_NOTES) break;
			const key = `${e.track} ${channel} ${channel === 9 ? 0 : programs[channel]}`;
			let part = parts.get(key);
			if (!part) parts.set(key, (part = { name: String(e.track), channel, program: programs[channel]!, drums: channel === 9, notes: [] }));
			const note: Note = { start: now, end: -1, pitch: e.a, volume: (e.b / 127) * (levels[channel]! / 127) * (expression[channel]! / 127), pan: (pans[channel]! - 64) / 64 };
			part.notes.push(note);
			// A drum that is hit again has ended, whether the file says so or not.
			if (part.drums) for (const before of sounding.get(id)?.splice(0) ?? []) before.end = now;
			sounding.set(id, [...(sounding.get(id) ?? []), note]);
		} else if (kind === 8 || kind === 9) {
			const note = sounding.get(id)?.shift();
			if (note && pedal[channel]) held[channel]!.push(note);
			else if (note) note.end = now;
		} else if (kind === 12) programs[channel] = e.a;
		else if (kind === 11) {
			if (e.a === 7) levels[channel] = e.b;
			else if (e.a === 11) expression[channel] = e.b;
			else if (e.a === 10) pans[channel] = e.b;
			else if (e.a === 64) {
				pedal[channel] = e.b >= 64;
				if (!pedal[channel]) for (const note of held[channel]!.splice(0)) note.end = now;
			}
		}
	}
	let length = 0;
	for (const part of parts.values()) {
		part.name = names.get(Number(part.name)) || (part.drums ? 'Drums' : INSTRUMENTS[part.program]!);
		for (const note of part.notes) {
			if (note.end < note.start) note.end = Math.max(now, note.start + 0.1);
			length = Math.max(length, note.end);
		}
	}
	if (!parts.size) length = now;

	const bars: number[] = [];
	if (!frames) {
		const starts = signatures.length && signatures[0]!.tick === 0 ? signatures : [{ tick: 0, ticks: beat * 4 }, ...signatures];
		let time = 0;
		starts.forEach((s, i) => {
			const until = starts[i + 1]?.tick ?? lastTick;
			for (let t = s.tick; t < until && bars.length < 20_000; t += s.ticks) {
				while (time + 1 < times.length && times[time + 1]![0] <= t) time++;
				const [tick, start, per] = times[time]!;
				bars.push(start + (t - tick) * per);
			}
		});
	}
	return { name: names.get(0) ?? '', length, parts: [...parts.values()], bars, bpm: Math.round(bpm ?? 120), words };
}

const LIST =
	'Grand Piano,Bright Piano,Electric Grand,Honky-tonk Piano,Electric Piano 1,Electric Piano 2,Harpsichord,Clavinet,Celesta,Glockenspiel,Music Box,Vibraphone,Marimba,Xylophone,Tubular Bells,Dulcimer,Drawbar Organ,Percussive Organ,Rock Organ,Church Organ,Reed Organ,Accordion,Harmonica,Tango Accordion,Nylon Guitar,Steel Guitar,Jazz Guitar,Clean Guitar,Muted Guitar,Overdriven Guitar,Distortion Guitar,Guitar Harmonics,Acoustic Bass,Finger Bass,Pick Bass,Fretless Bass,Slap Bass 1,Slap Bass 2,Synth Bass 1,Synth Bass 2,Violin,Viola,Cello,Contrabass,Tremolo Strings,Pizzicato Strings,Harp,Timpani,Strings 1,Strings 2,Synth Strings 1,Synth Strings 2,Choir Aahs,Voice Oohs,Synth Voice,Orchestra Hit,Trumpet,Trombone,Tuba,Muted Trumpet,French Horn,Brass Section,Synth Brass 1,Synth Brass 2,Soprano Sax,Alto Sax,Tenor Sax,Baritone Sax,Oboe,English Horn,Bassoon,Clarinet,Piccolo,Flute,Recorder,Pan Flute,Blown Bottle,Shakuhachi,Whistle,Ocarina,Square Lead,Saw Lead,Calliope Lead,Chiff Lead,Charang Lead,Voice Lead,Fifths Lead,Bass and Lead,New Age Pad,Warm Pad,Polysynth Pad,Choir Pad,Bowed Pad,Metallic Pad,Halo Pad,Sweep Pad,Rain,Soundtrack,Crystal,Atmosphere,Brightness,Goblins,Echoes,Sci-fi,Sitar,Banjo,Shamisen,Koto,Kalimba,Bagpipe,Fiddle,Shanai,Tinkle Bell,Agogo,Steel Drums,Woodblock,Taiko Drum,Melodic Tom,Synth Drum,Reverse Cymbal,Fret Noise,Breath Noise,Seashore,Bird Tweet,Telephone,Helicopter,Applause,Gunshot';
export const INSTRUMENTS: readonly string[] = LIST.split(',');

const KEYS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (pitch: number): string => `${KEYS[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
