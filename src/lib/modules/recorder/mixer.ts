/** The sounds of the studio: each with its own loudness and meter, mixed to one. */
import { GAIN } from './scenes';

export interface Loud {
	/** Peaks now, in dB; -Infinity for no sound. */
	left: number;
	right: number;
}

export const toDb = (peak: number) => (peak > 0 ? 20 * Math.log10(peak) : -Infinity);
export const fromDb = (db: number) => (db <= GAIN.min ? 0 : 10 ** (db / 20));

/** A place on the meter, 0 to 1, from -60 dB to 0 dB. */
export const onMeter = (db: number) => Math.min(1, Math.max(0, 1 + db / 60));

interface Channel {
	source: MediaStreamAudioSourceNode;
	gain: GainNode;
	analysers: AnalyserNode[];
	/** When set, the sound goes here and not into the mix. */
	apart?: MediaStreamAudioDestinationNode;
}

export class Mixer {
	#context: AudioContext | undefined;
	#mix: MediaStreamAudioDestinationNode | undefined;
	#channels = new Map<string, Channel>();
	#samples = new Float32Array(2048);

	#open(): AudioContext {
		if (!this.#context) {
			this.#context = new AudioContext({ sampleRate: 48000 });
			this.#mix = this.#context.createMediaStreamDestination();
		}
		void this.#context.resume();
		return this.#context;
	}

	add(id: string, track: MediaStreamTrack): void {
		this.remove(id);
		const context = this.#open();
		const source = context.createMediaStreamSource(new MediaStream([track]));
		// A microphone with one channel is heard on both sides.
		const gain = new GainNode(context, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
		const split = context.createChannelSplitter(2);
		const analysers = [0, 1].map(() => new AnalyserNode(context, { fftSize: 2048 }));
		source.connect(gain).connect(split);
		analysers.forEach((a, i) => split.connect(a, i));
		gain.connect(this.#mix!);
		this.#channels.set(id, { source, gain, analysers });
	}

	remove(id: string): void {
		const c = this.#channels.get(id);
		if (!c) return;
		c.source.disconnect();
		c.gain.disconnect();
		c.apart?.disconnect();
		this.#channels.delete(id);
	}

	set(id: string, gain: number, muted: boolean): void {
		const c = this.#channels.get(id);
		// Not at once, which would click.
		if (c) c.gain.gain.setTargetAtTime(muted ? 0 : fromDb(gain), this.#context!.currentTime, 0.015);
	}

	has(id: string): boolean {
		return this.#channels.has(id);
	}

	level(id: string): Loud {
		const [left, right] = (this.#channels.get(id)?.analysers ?? []).map((a) => {
			a.getFloatTimeDomainData(this.#samples);
			let peak = 0;
			for (const s of this.#samples) peak = Math.max(peak, Math.abs(s));
			return toDb(peak);
		});
		return { left: left ?? -Infinity, right: right ?? -Infinity };
	}

	/** Tracks to record: the mix, and each sound that should be apart. */
	tracks(apart: readonly string[]): { mix?: MediaStreamTrack; apart: Map<string, MediaStreamTrack> } {
		const out = new Map<string, MediaStreamTrack>();
		for (const [id, c] of this.#channels) {
			if (!apart.includes(id)) continue;
			c.apart = this.#context!.createMediaStreamDestination();
			c.gain.disconnect(this.#mix!);
			c.gain.connect(c.apart);
			out.set(id, c.apart.stream.getAudioTracks()[0]!);
		}
		return { mix: this.#channels.size > out.size ? this.#mix!.stream.getAudioTracks()[0] : undefined, apart: out };
	}

	/** After recording: all sounds go into the mix again. */
	together(): void {
		for (const c of this.#channels.values()) {
			if (!c.apart) continue;
			c.gain.disconnect(c.apart);
			c.apart = undefined;
			c.gain.connect(this.#mix!);
		}
	}

	close(): void {
		for (const id of [...this.#channels.keys()]) this.remove(id);
		void this.#context?.close();
		this.#context = this.#mix = undefined;
	}
}
