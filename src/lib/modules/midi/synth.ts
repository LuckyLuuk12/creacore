import type { Song } from './midi';

/**
 * Plays a song with sounds made here: no recorded instruments are shipped,
 * so it is for hearing the notes rather than the orchestra.
 */
interface Sound {
	type: OscillatorType;
	/** A second voice, this many octaves away. */
	over?: number;
	attack: number;
	decay: number;
	/** Level that is held, 0 for what fades by itself (a piano). */
	sustain: number;
	release: number;
	cutoff: number;
}
const FAMILIES: Sound[] = [
	{ type: 'triangle', over: 1, attack: 0.003, decay: 1.6, sustain: 0, release: 0.15, cutoff: 5000 }, // piano
	{ type: 'sine', over: 2, attack: 0.002, decay: 1.2, sustain: 0, release: 0.4, cutoff: 9000 }, // bells
	{ type: 'sine', over: 1, attack: 0.01, decay: 0.1, sustain: 0.8, release: 0.06, cutoff: 6000 }, // organ
	{ type: 'triangle', over: 1, attack: 0.003, decay: 0.9, sustain: 0, release: 0.12, cutoff: 3500 }, // guitar
	{ type: 'triangle', attack: 0.005, decay: 0.8, sustain: 0.3, release: 0.08, cutoff: 1200 }, // bass
	{ type: 'sawtooth', attack: 0.07, decay: 0.2, sustain: 0.7, release: 0.2, cutoff: 2800 }, // strings
	{ type: 'sawtooth', attack: 0.12, decay: 0.3, sustain: 0.7, release: 0.3, cutoff: 2200 }, // ensemble
	{ type: 'sawtooth', attack: 0.03, decay: 0.15, sustain: 0.7, release: 0.1, cutoff: 3000 }, // brass
	{ type: 'square', attack: 0.03, decay: 0.1, sustain: 0.6, release: 0.08, cutoff: 2600 }, // reed
	{ type: 'sine', over: 1, attack: 0.04, decay: 0.1, sustain: 0.8, release: 0.1, cutoff: 5000 }, // pipe
	{ type: 'square', attack: 0.005, decay: 0.1, sustain: 0.6, release: 0.08, cutoff: 5000 }, // lead
	{ type: 'triangle', over: 1, attack: 0.25, decay: 0.4, sustain: 0.8, release: 0.6, cutoff: 3000 }, // pad
	{ type: 'triangle', over: 2, attack: 0.1, decay: 0.5, sustain: 0.6, release: 0.5, cutoff: 4000 }, // effects
	{ type: 'sawtooth', attack: 0.003, decay: 0.7, sustain: 0, release: 0.1, cutoff: 3500 }, // plucked
	{ type: 'sine', over: 1, attack: 0.002, decay: 0.4, sustain: 0, release: 0.1, cutoff: 7000 }, // percussive
	{ type: 'sawtooth', attack: 0.05, decay: 0.4, sustain: 0.3, release: 0.3, cutoff: 2000 }
];
const LOUDNESS: Record<string, number> = { sine: 0.3, triangle: 0.28, square: 0.1, sawtooth: 0.12, custom: 0.2 };
/** Notes that are given to the sound card ahead of time, in seconds. */
const AHEAD = 0.35;
const MOST_VOICES = 96;

export class Player {
	#context: AudioContext | undefined;
	#out: GainNode | undefined;
	#noise: AudioBuffer | undefined;
	#timer: ReturnType<typeof setInterval> | undefined;
	/** The song's time at the context's time `#base`. */
	#from = 0;
	#base = 0;
	#next: number[] = [];
	#voices = new Set<{ gain: GainNode; stop: () => void; part: number }>();
	#volume = 0.8;
	speed = 1;
	playing = false;
	/** Parts that are not heard. */
	silent: (part: number) => boolean = () => false;

	constructor(
		private readonly song: Song,
		private readonly onend: () => void
	) {}

	get time(): number {
		if (!this.playing || !this.#context) return this.#from;
		return Math.max(0, Math.min(this.song.length, this.#from + (this.#context.currentTime - this.#base) * this.speed));
	}
	set volume(value: number) {
		this.#volume = value;
		if (this.#out && this.#context) this.#out.gain.setTargetAtTime(value, this.#context.currentTime, 0.02);
	}

	async play(): Promise<void> {
		if (this.playing) return;
		if (!this.#context) {
			this.#context = new AudioContext();
			// Many notes together stay below what the speakers can do.
			const limit = this.#context.createDynamicsCompressor();
			this.#out = this.#context.createGain();
			this.#out.gain.value = this.#volume;
			this.#out.connect(limit).connect(this.#context.destination);
			this.#noise = this.#context.createBuffer(1, this.#context.sampleRate, this.#context.sampleRate);
			const data = this.#noise.getChannelData(0);
			for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
		}
		await this.#context.resume();
		if (this.#from >= this.song.length - 0.01) this.#from = 0;
		this.playing = true;
		this.#base = this.#context.currentTime + 0.05;
		this.#find();
		this.#timer = setInterval(() => this.#fill(), 100);
		this.#fill();
	}
	pause(): void {
		if (!this.playing) return;
		this.#from = this.time;
		this.playing = false;
		clearInterval(this.#timer);
		this.#quiet();
	}
	seek(to: number): void {
		const at = Math.max(0, Math.min(this.song.length, to));
		if (this.playing && this.#context) {
			this.#quiet();
			this.#base = this.#context.currentTime + 0.03;
		}
		this.#from = at;
		this.#find();
	}
	setSpeed(speed: number): void {
		const at = this.time;
		this.speed = speed;
		this.seek(at);
	}
	/** Stops the notes of parts that were just silenced. */
	hush(): void {
		for (const v of this.#voices) if (this.silent(v.part)) v.stop();
	}
	dispose(): void {
		this.pause();
		void this.#context?.close().catch(() => undefined);
		this.#context = undefined;
	}

	#find(): void {
		this.#next = this.song.parts.map((p) => {
			let [low, high] = [0, p.notes.length];
			while (low < high) {
				const mid = (low + high) >> 1;
				if (p.notes[mid]!.start < this.#from - 0.001) low = mid + 1;
				else high = mid;
			}
			return low;
		});
	}
	#quiet(): void {
		for (const v of [...this.#voices]) v.stop();
	}
	#fill(): void {
		const ctx = this.#context!;
		const now = this.#from + (ctx.currentTime - this.#base) * this.speed;
		if (now >= this.song.length + 0.3) {
			this.pause();
			this.#from = 0;
			this.onend();
			return;
		}
		const until = now + AHEAD * this.speed;
		this.song.parts.forEach((part, p) => {
			for (let i = this.#next[p]!; i < part.notes.length && part.notes[i]!.start < until; i++) {
				this.#next[p] = i + 1;
				const n = part.notes[i]!;
				if (n.volume <= 0 || this.silent(p) || this.#voices.size >= MOST_VOICES) continue;
				const at = Math.max(ctx.currentTime, this.#base + (n.start - this.#from) / this.speed);
				if (part.drums) this.#drum(p, n.pitch, n.volume, n.pan, at);
				else this.#tone(p, FAMILIES[part.program >> 3]!, n.pitch, n.volume, n.pan, at, (n.end - n.start) / this.speed);
			}
		});
	}
	#voice(part: number, pan: number, sources: AudioScheduledSourceNode[], end: number): GainNode {
		const ctx = this.#context!;
		const gain = ctx.createGain();
		const side = ctx.createStereoPanner();
		side.pan.value = Math.max(-1, Math.min(1, pan));
		gain.connect(side).connect(this.#out!);
		const voice = {
			gain,
			part,
			stop: () => {
				gain.gain.cancelScheduledValues(ctx.currentTime);
				gain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
				for (const s of sources) s.stop(ctx.currentTime + 0.1);
				this.#voices.delete(voice);
			}
		};
		this.#voices.add(voice);
		sources[0]!.onended = () => {
			this.#voices.delete(voice);
			side.disconnect();
		};
		for (const s of sources) s.stop(end);
		return gain;
	}
	#tone(part: number, s: Sound, pitch: number, volume: number, pan: number, at: number, length: number): void {
		const ctx = this.#context!;
		const hz = 440 * 2 ** ((pitch - 69) / 12);
		const level = LOUDNESS[s.type]! * volume;
		const held = Math.max(length, s.attack + 0.02);
		const end = at + (s.sustain ? held : Math.min(held, s.decay * 3)) + s.release * 4;
		const filter = ctx.createBiquadFilter();
		filter.frequency.value = Math.min(ctx.sampleRate / 2.1, Math.max(s.cutoff * (0.5 + volume), hz * 1.5));
		const sources = [0, ...(s.over ? [s.over] : [])].map((octave, i) => {
			const o = ctx.createOscillator();
			o.type = i ? 'sine' : s.type;
			o.frequency.value = Math.min(hz * 2 ** octave, ctx.sampleRate / 2.1);
			const g = ctx.createGain();
			g.gain.value = i ? 0.3 : 1;
			o.connect(g).connect(filter);
			o.start(at);
			return o;
		});
		const gain = this.#voice(part, pan, sources, end);
		filter.connect(gain);
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level, at + s.attack);
		gain.gain.setTargetAtTime(level * s.sustain, at + s.attack, s.decay / 2.5);
		gain.gain.setTargetAtTime(0, at + held, s.release / 2);
	}
	#drum(part: number, pitch: number, volume: number, pan: number, at: number): void {
		const ctx = this.#context!;
		const deep = pitch <= 36 || [41, 43, 45, 47, 48, 50, 60, 61, 62, 63, 64].includes(pitch);
		const cymbal = [49, 51, 52, 53, 55, 57, 59, 46].includes(pitch);
		const hat = [42, 44, 54, 69, 70, 82].includes(pitch);
		if (deep) {
			const o = ctx.createOscillator();
			const hz = pitch <= 36 ? 55 : 80 + (pitch - 41) * 9;
			o.frequency.setValueAtTime(hz * 2.6, at);
			o.frequency.exponentialRampToValueAtTime(hz, at + 0.09);
			o.start(at);
			const gain = this.#voice(part, pan, [o], at + 0.45);
			gain.gain.setValueAtTime(volume * 0.8, at);
			gain.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
			o.connect(gain);
			return;
		}
		const length = cymbal ? 0.9 : hat ? 0.07 : 0.18;
		const n = ctx.createBufferSource();
		n.buffer = this.#noise!;
		const filter = ctx.createBiquadFilter();
		filter.type = cymbal || hat ? 'highpass' : 'bandpass';
		filter.frequency.value = cymbal ? 5000 : hat ? 7500 : 1900;
		filter.Q.value = 0.6;
		n.start(at, Math.random() * 0.05);
		const gain = this.#voice(part, pan, [n], at + length + 0.05);
		gain.gain.setValueAtTime(volume * (cymbal || hat ? 0.22 : 0.6), at);
		gain.gain.exponentialRampToValueAtTime(0.001, at + length);
		n.connect(filter).connect(gain);
	}
}
