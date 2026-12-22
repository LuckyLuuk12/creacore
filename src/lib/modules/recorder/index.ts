import Camera from '@lucide/svelte/icons/camera';
import CircleDot from '@lucide/svelte/icons/circle-dot';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { Recorder, recorderState } from './recorder.svelte';
import { canRecordScreen } from './recording';

export const RECORDER_STUDIO = 'recorder.studio';

const SIZES = [
	{ value: '1920x1080', label: '1920 × 1080 (Full HD)' },
	{ value: '1280x720', label: '1280 × 720 (HD)' },
	{ value: '2560x1440', label: '2560 × 1440 (QHD)' },
	{ value: '3840x2160', label: '3840 × 2160 (4K)' },
	{ value: '1920x1200', label: '1920 × 1200 (16:10)' },
	{ value: '3440x1440', label: '3440 × 1440 (wide)' },
	{ value: '1080x1920', label: '1080 × 1920 (upright, for phones)' },
	{ value: '1080x1080', label: '1080 × 1080 (square)' }
];

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'recorder.fps': string;
		'recorder.size': string;
		'recorder.quality': string;
		'recorder.countdown': string;
		'recorder.folder': string;
		'recorder.computerSound': boolean;
		'recorder.cleanSound': boolean;
		'recorder.cursor': string;
		'recorder.background': string;
		'recorder.transition': string;
		'recorder.transitionTime': number;
		'recorder.snap': boolean;
		'recorder.open': boolean;
	}
}

/** Recorder: a studio that puts screens, windows, cameras and sounds together in scenes and records them, and screenshots. */
export const recorderModule: ModuleDefinition = {
	id: 'recorder',
	name: 'Recorder',
	category: 'Media',
	description: 'A studio with a live preview, scenes, sources and an audio mixer. Records screens, windows, cameras and microphones and opens the result as a video edit. Takes screenshots for the image editor.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'recorder.fps',
					title: 'Frame Rate',
					description: '60 is smoother for games and makes larger files.',
					category: 'Recorder',
					type: 'enum',
					default: '30',
					options: [
						{ value: '30', label: '30 per second' },
						{ value: '60', label: '60 per second' }
					]
				},
				{ key: 'recorder.size', title: 'Size of the Picture', description: 'What scenes are put together in. Larger is sharper and asks more of this device.', category: 'Recorder', type: 'enum', default: '1920x1080', options: SIZES },
				{
					key: 'recorder.quality',
					title: 'Quality',
					description: 'Higher makes larger files.',
					category: 'Recorder',
					type: 'enum',
					default: 'high',
					options: [
						{ value: 'low', label: 'Low' },
						{ value: 'medium', label: 'Medium' },
						{ value: 'high', label: 'High' },
						{ value: 'veryHigh', label: 'Very high' }
					]
				},
				{
					key: 'recorder.countdown',
					title: 'Count Down Before Recording',
					description: 'Time to get ready.',
					category: 'Recorder',
					type: 'enum',
					default: '0',
					options: [
						{ value: '0', label: 'Off' },
						{ value: '3', label: '3 seconds' },
						{ value: '5', label: '5 seconds' },
						{ value: '10', label: '10 seconds' }
					]
				},
				{ key: 'recorder.folder', title: 'Folder for Recordings', description: 'A folder inside the open folder, such as "Recordings". Empty: the open folder itself.', category: 'Recorder', type: 'string', default: '' },
				{ key: 'recorder.computerSound', title: 'Sound of the Computer', description: 'Ask for the sound of a screen or window too. The system decides whether it can be recorded.', category: 'Recorder', type: 'boolean', default: true },
				{ key: 'recorder.cleanSound', title: 'Less Noise and Echo', description: 'Cleans the sound of microphones for speech. Turn it off for music. Applies when a microphone is turned on.', category: 'Recorder', type: 'boolean', default: true },
				{
					key: 'recorder.cursor',
					title: 'Mouse Pointer in Screens',
					description: 'Applies when a screen is chosen.',
					category: 'Recorder',
					type: 'enum',
					default: 'always',
					options: [
						{ value: 'always', label: 'Always' },
						{ value: 'motion', label: 'While it moves' },
						{ value: 'never', label: 'Never' }
					]
				},
				{
					key: 'recorder.background',
					title: 'Color Behind the Sources',
					category: 'Recorder',
					type: 'enum',
					default: '#000000',
					options: [
						{ value: '#000000', label: 'Black' },
						{ value: '#ffffff', label: 'White' },
						{ value: '#1b1f2a', label: 'Dark blue' },
						{ value: '#00b140', label: 'Green screen' }
					]
				},
				{
					key: 'recorder.transition',
					title: 'Change Between Scenes',
					category: 'Recorder',
					type: 'enum',
					default: 'fade',
					options: [
						{ value: 'fade', label: 'Fade' },
						{ value: 'cut', label: 'At once' }
					]
				},
				{ key: 'recorder.transitionTime', title: 'Length of the Fade', description: 'In thousandths of a second.', category: 'Recorder', type: 'number', default: 300, min: 50, max: 3000, step: 50 },
				{ key: 'recorder.snap', title: 'Snap Sources to Edges', description: 'When dragged in the preview. Hold Alt to place freely.', category: 'Recorder', type: 'boolean', default: true },
				{ key: 'recorder.open', title: 'Open Recordings', description: 'Open a recording as a video edit when it stops.', category: 'Recorder', type: 'boolean', default: true }
			])
		);
		const recorder = new Recorder(app);
		recorderState.recorder = recorder;
		const guard = () => (recorder.busy ? 'A recording is still running and will be lost.' : undefined);
		app.closeGuards.add(guard);
		subs.add({
			dispose: () => {
				app.closeGuards.delete(guard);
				recorder.dispose();
				recorderState.recorder = undefined;
			}
		});
		const studio = () => ({ typeId: RECORDER_STUDIO, title: 'Recorder', resource: undefined, singletonKey: RECORDER_STUDIO, model: {} });
		subs.add(app.editors.register({ typeId: RECORDER_STUDIO, label: 'Recorder', icon: CircleDot, owner: id, component: () => import('./Studio.svelte'), session: { save: () => ({}), restore: studio } }));
		subs.add(
			app.toolbar.register({
				id: 'recorder.toggle',
				label: 'Recorder',
				icon: CircleDot,
				zone: ToolbarZones.start,
				order: 19,
				hiddenByDefault: true,
				command: 'recorder.show',
				toggled: `activeEditorType == ${RECORDER_STUDIO}`,
				owner: id
			})
		);
		subs.add(
			app.commands.register({ id: 'recorder.show', title: 'Record Screen, Camera or Sound', category: 'Recorder', icon: CircleDot, owner: id, handler: () => void app.editorArea.open(studio()) })
		);
		subs.add(
			app.commands.register({
				id: 'recorder.start',
				title: 'Start Recording',
				category: 'Recorder',
				when: '!recording',
				owner: id,
				handler: async () => {
					app.editorArea.open(studio());
					if (recorder.setup.sources.length) await recorder.start();
				}
			})
		);
		subs.add(app.commands.register({ id: 'recorder.nextScene', title: 'Next Scene', category: 'Recorder', owner: id, handler: () => recorder.nextScene(1) }));
		subs.add(app.commands.register({ id: 'recorder.previousScene', title: 'Previous Scene', category: 'Recorder', owner: id, handler: () => recorder.nextScene(-1) }));
		subs.add(app.commands.register({ id: 'recorder.stop', title: 'Stop Recording', category: 'Recorder', when: 'recording', owner: id, handler: () => void recorder.stop() }));
		subs.add(app.commands.register({ id: 'recorder.pause', title: 'Pause or Resume Recording', category: 'Recorder', when: 'recording', owner: id, handler: () => recorder.togglePause() }));
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'recorder.show', title: 'Recording', group: '3_types', order: 6 }]));
		if (canRecordScreen()) {
			subs.add(app.commands.register({ id: 'recorder.screenshot', title: 'Take a Screenshot', category: 'Recorder', icon: Camera, owner: id, handler: () => void recorder.screenshot() }));
			subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'recorder.screenshot', title: 'Screenshot', group: '3_types', order: 7 }]));
		}
		subs.add(
			app.statusBar.register({
				id: 'recorder.status',
				name: 'Recording',
				alignment: 'right',
				priority: 30,
				icon: CircleDot,
				text: () => {
					const s = Math.floor(recorder.seconds);
					return `${recorder.state === 'paused' ? 'Paused' : 'Recording'} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
				},
				tooltip: () => 'Click to stop recording',
				command: 'recorder.stop',
				when: 'recording'
			})
		);
	}
};
