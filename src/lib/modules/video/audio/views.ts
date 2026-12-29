import type { SettingsService } from '#lib/core/settings/settings-service.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'audio.layout': boolean;
		'audio.wheelZoom': boolean;
		'video.selectOnly': boolean;
		'audio.view.waveform': boolean;
		'audio.view.notes': boolean;
		'audio.view.spectrogram': boolean;
		'audio.view.loudness': boolean;
		'audio.view.live': boolean;
		'audio.waveColors': string;
		'audio.noteNames': string;
		'audio.a4': number;
		'audio.tuneSnap': string;
		'audio.hearDrag': boolean;
		'audio.notesView': string;
		'audio.notesScale': string;
		'audio.notesSpectrum': boolean;
		'audio.loudnessTarget': string;
	}
}

export const VIEWS = [
	{ id: 'waveform', label: 'Waveform', description: 'How loud the sound is over time.', on: true },
	{ id: 'notes', label: 'Notes', description: 'The pitch as a line over time, with the chords above it. Drag it to tune the sound.', on: true },
	{ id: 'spectrogram', label: 'Spectrogram', description: 'All pitches over time: hum, hiss and overtones.', on: false },
	{ id: 'loudness', label: 'Loudness', description: 'How loud it is to the ear, in LUFS, against a target.', on: false },
	{ id: 'live', label: 'Live', description: 'What is heard now: spectrum, wave, left and right.', on: false }
] as const;
export type AudioViewId = (typeof VIEWS)[number]['id'];

export function shownViews(settings: SettingsService): AudioViewId[] {
	const on = VIEWS.filter((v) => settings.get(`audio.view.${v.id}`)).map((v) => v.id);
	return on.length ? on : ['waveform'];
}

/** Shows only this view, or with `beside` adds or removes it. */
export function toggleView(settings: SettingsService, id: AudioViewId, beside: boolean): void {
	const now = shownViews(settings);
	const next = beside ? (now.includes(id) ? now.filter((v) => v !== id) : [...now, id]) : [id];
	if (!next.length) return;
	for (const v of VIEWS) if (next.includes(v.id) !== settings.get(`audio.view.${v.id}`)) settings.set(`audio.view.${v.id}`, next.includes(v.id));
}

export function registerAudioSettings(settings: SettingsService) {
	const category = 'Audio Editor';
	return settings.register([
		{ key: 'audio.layout', title: 'Own Layout for Sound', description: 'Files with only sound open without the picture, with views of the sound instead.', category, type: 'boolean', default: true },
		{ key: 'audio.wheelZoom', title: 'Zoom Sound Views by Scrolling', description: 'The wheel zooms the wave, notes, spectrum and loudness at the pointer; Shift scrolls sideways. Off: only with Ctrl.', category, type: 'boolean', default: true },
		...VIEWS.map((v) => ({ key: `audio.view.${v.id}` as const, title: `Show ${v.label}`, description: v.description, category, type: 'boolean' as const, default: v.on })),
		{
			key: 'audio.waveColors',
			title: 'Waveform',
			category,
			type: 'enum',
			default: 'plain',
			options: [
				{ value: 'plain', label: 'One wave' },
				{ value: 'bands', label: 'Bass, mids and treble apart' }
			]
		},
		{
			key: 'audio.noteNames',
			title: 'Note Names',
			category,
			type: 'enum',
			default: 'sharps',
			options: [
				{ value: 'sharps', label: 'C, C♯, D' },
				{ value: 'flats', label: 'C, D♭, D' },
				{ value: 'solfege', label: 'Do, Do♯, Re' }
			]
		},
		{ key: 'audio.a4', title: 'Pitch of A4', description: 'In hertz. 440 is usual; some orchestras use 442 or 443.', category, type: 'number', default: 440, min: 400, max: 480 },
		{
			key: 'audio.tuneSnap',
			title: 'Dragged Notes Go To',
			description: 'With Shift, notes go to any pitch.',
			category,
			type: 'enum',
			default: 'notes',
			options: [
				{ value: 'notes', label: 'The nearest note' },
				{ value: 'key', label: 'The nearest note of the key' },
				{ value: 'free', label: 'Any pitch' }
			]
		},
		{
			key: 'audio.notesView',
			title: 'Notes View',
			description: 'As a line through one octave, or as a cloud of everything that sounds with each note as a block.',
			category,
			type: 'enum',
			default: 'curve',
			options: [
				{ value: 'curve', label: 'Curve' },
				{ value: 'cloud', label: 'Cloud' }
			]
		},
		{
			key: 'audio.notesScale',
			title: 'Beside the Curve',
			description: 'Notes: from A up to G♯, every octave on the same rows. Hertz: the real frequency.',
			category,
			type: 'enum',
			default: 'notes',
			options: [
				{ value: 'notes', label: 'Notes' },
				{ value: 'hertz', label: 'Hertz' }
			]
		},
		{ key: 'audio.notesSpectrum', title: 'Spectrum Behind the Notes', description: 'In the cloud: shows faintly everything that sounds, also where several notes sound at once.', category, type: 'boolean', default: true },
		{ key: 'audio.hearDrag', title: 'Hear Notes While Dragging', description: 'Plays a tone at the pitch a note is dragged to.', category, type: 'boolean', default: true },
		{
			key: 'audio.loudnessTarget',
			title: 'Loudness Target',
			description: 'The line in the Loudness view, and what "Match" goes to.',
			category,
			type: 'enum',
			default: '-14',
			options: [
				{ value: '-14', label: '-14 LUFS (streaming)' },
				{ value: '-16', label: '-16 LUFS (podcasts)' },
				{ value: '-23', label: '-23 LUFS (European television)' }
			]
		}
	]);
}
