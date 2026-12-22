import Camera from '@lucide/svelte/icons/camera';
import CircleDot from '@lucide/svelte/icons/circle-dot';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { Recorder, recorderState } from './recorder.svelte';
import { canRecordScreen } from './recording';

export const RECORDER_PANEL = 'recorder.panel';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'recorder.fps': string;
		'recorder.open': boolean;
	}
}

/** Recorder: the screen, a window, the camera or the microphone to a file, and screenshots. */
export const recorderModule: ModuleDefinition = {
	id: 'recorder',
	name: 'Recorder',
	category: 'Media',
	description: 'Records the screen, a window, the camera or the microphone and opens the result as a video edit. Takes screenshots for the image editor.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'recorder.fps',
					title: 'Frame Rate of Screen Recordings',
					description: '60 is smoother for games and makes larger files.',
					category: 'Recorder',
					type: 'enum',
					default: '30',
					options: [
						{ value: '30', label: '30 per second' },
						{ value: '60', label: '60 per second' }
					]
				},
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
				void recorder.stop();
				recorderState.recorder = undefined;
			}
		});
		subs.add(app.panels.register({ id: RECORDER_PANEL, title: 'Recorder', icon: CircleDot, defaultLocation: 'left', owner: id, component: () => import('./RecorderPanel.svelte') }));
		subs.add(
			app.toolbar.register({
				id: 'recorder.toggle',
				label: 'Recorder',
				icon: CircleDot,
				zone: ToolbarZones.start,
				order: 19,
				hiddenByDefault: true,
				command: `workbench.panel.${RECORDER_PANEL}.toggle`,
				toggled: `panelShown.${RECORDER_PANEL}`,
				owner: id
			})
		);
		subs.add(
			app.commands.register({ id: 'recorder.show', title: 'Record Screen, Camera or Sound', category: 'Recorder', icon: CircleDot, owner: id, handler: () => app.workbench.showPanel(RECORDER_PANEL) })
		);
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
