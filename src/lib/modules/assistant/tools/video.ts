import { readText, statPath } from '#lib/app/native-project.ts';
import { dirname, samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { addCues, captionsOf, placeCaptions, removeCaptions } from '#lib/modules/video/captions.ts';
import { ANIMATIONS, type AnimationKind } from '#lib/modules/video/motion.ts';
import { nearTo } from '#lib/modules/video/moved.ts';
import { textStyleOf } from '#lib/modules/video/text.ts';
import {
	addAsset,
	addText,
	clipEnd,
	clipName,
	emptyProject,
	move,
	parseProject,
	placeAsset,
	projectLength,
	remove,
	setAnimation,
	setEffects,
	setSpeed,
	setText,
	setTransform,
	setVolume,
	split,
	trimEnd,
	trimStart,
	withLinked,
	type Asset,
	type Project
} from '#lib/modules/video/timeline.ts';
import type { VideoModel } from '#lib/modules/video/video-model.svelte.ts';
import { Access } from './access';
import { never } from './files';
import { capped, number, PATH, string, type Input, type Tool } from './tool';

const s = (seconds: number) => `${Math.round(seconds * 100) / 100}s`;
const only = <T extends object>(value: T): Partial<T> => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;

/** An edit in words: its tracks with their clips by id, and its captions. */
export function describeVideo(p: Project): string {
	const tracks = p.tracks.map((track) => {
		const clips = p.clips
			.filter((c) => c.trackId === track.id)
			.sort((a, b) => a.start - b.start)
			.map((c) => {
				const linked = [...withLinked(p, [c.id])].filter((id) => id !== c.id);
				const more = [c.speed !== 1 && `speed ${c.speed}`, c.volume !== 1 && `volume ${c.volume}`, c.enter && `comes in: ${c.enter.kind} ${s(c.enter.seconds)}`, c.leave && `goes out: ${c.leave.kind} ${s(c.leave.seconds)}`, linked.length && `linked to ${linked.join(', ')}`].filter(Boolean);
				return `  [${c.id}] ${s(c.start)} to ${s(clipEnd(c))} ${c.text ? `text ${JSON.stringify(c.text.content)}` : clipName(p, c)}${c.text ? '' : ` (from ${s(c.in)} of the file)`}${more.length ? `; ${more.join('; ')}` : ''}`;
			});
		return `${track.name} [${track.id}, ${track.kind}${track.off ? ', off' : ''}]\n${clips.join('\n') || '  empty'}`;
	});
	const captions = placeCaptions(p).map((c) => `  [${c.caption.id}] ${s(c.start)} to ${s(c.end)}: ${c.caption.text}`);
	return `${p.width} x ${p.height}, ${p.fps} frames per second, ${s(projectLength(p))} long. Later video tracks are in front.\n${tracks.join('\n')}${captions.length ? `\nCaptions:\n${captions.join('\n')}` : ''}`;
}

/** Does the changes one after another. `media` reads what a file is. */
export async function changeVideo(p: Project, steps: readonly Input[], media: (path: string) => Promise<Asset>): Promise<{ project: Project; lines: string[] }> {
	const lines: string[] = [];
	const names = new Map<string, string>();
	if (!steps.length) throw new Error('There are no changes.');
	for (const step of steps) {
		const clip = () => {
			const id = step.text('clip');
			const found = p.clips.find((c) => c.id === (names.get(id) ?? id));
			if (!found) throw new Error(`There is no clip "${id}".`);
			return found;
		};
		const start = (fallback: number) => Math.max(0, step.number('start') ?? fallback);
		const call = (id: string | undefined) => {
			const name = step.maybe('name');
			if (name && id) names.set(name, id);
		};
		const action = step.text('do');
		switch (action) {
			case 'add_media': {
				const asset = await media(step.text('path'));
				const known = p.assets.find((a) => samePath(a.path, asset.path));
				const track = step.maybe('track');
				if (track && !p.tracks.some((x) => x.id === track)) throw new Error(`There is no track "${track}".`);
				const at = start(projectLength(p));
				const placed = placeAsset(known ? p : addAsset(p, asset), (known ?? asset).id, at, track);
				p = placed.project;
				call(placed.ids[0]);
				lines.push(t('Add {0} at {1}', asset.name, s(at)));
				break;
			}
			case 'add_text': {
				const content = step.text('text');
				const at = start(0);
				const style = textStyleOf(only({ content, size: step.number('size'), color: colorOf(step) }), p.height);
				const added = addText(p, at, style);
				p = trimEnd(added.project, added.id, at + Math.max(0.1, step.number('seconds') ?? 5));
				p = pictureOf(p, added.id, step);
				call(added.id);
				lines.push(t('Add the text "{0}" at {1}', content.slice(0, 60), s(at)));
				break;
			}
			case 'move': {
				const c = clip();
				p = move(p, [c.id], step.need('start') - c.start);
				lines.push(t('Move "{0}" to {1}', clipName(p, c), s(step.need('start'))));
				break;
			}
			case 'trim': {
				const c = clip();
				const [from, to] = [step.number('start'), step.number('end')];
				if (from === undefined && to === undefined) throw new Error('trim needs start or end, in seconds on the timeline.');
				if (from !== undefined) p = trimStart(p, c.id, from);
				if (to !== undefined) p = trimEnd(p, c.id, to);
				const now = p.clips.find((x) => x.id === c.id)!;
				lines.push(t('Trim "{0}" to {1} until {2}', clipName(p, now), s(now.start), s(clipEnd(now))));
				break;
			}
			case 'split': {
				const c = clip();
				const at = step.need('at');
				const cut = split(p, withLinked(p, [c.id]), at);
				if (!cut.ids.length) throw new Error(`"${c.id}" is not there at ${s(at)}.`);
				p = cut.project;
				call(cut.ids.find((id) => p.clips.find((x) => x.id === id)?.trackId === c.trackId));
				lines.push(t('Split "{0}" at {1}', clipName(p, c), s(at)));
				break;
			}
			case 'speed': {
				const c = clip();
				p = setSpeed(p, [c.id], step.need('speed'));
				lines.push(t('Speed of "{0}": {1}', clipName(p, c), step.need('speed')));
				break;
			}
			case 'volume': {
				const c = clip();
				p = setVolume(p, withLinked(p, [c.id]), step.need('volume'));
				lines.push(t('Volume of "{0}": {1}', clipName(p, c), step.need('volume')));
				break;
			}
			case 'remove': {
				const c = clip();
				lines.push(t('Remove "{0}"', clipName(p, c)));
				p = remove(p, [c.id]);
				break;
			}
			case 'text': {
				const c = clip();
				if (!c.text) throw new Error(`"${c.id}" is no text.`);
				p = setText(p, [c.id], only({ content: step.maybe('text'), size: step.number('size'), color: colorOf(step) }));
				lines.push(t('Change the text "{0}"', clipName(p, c)));
				break;
			}
			case 'picture': {
				const c = clip();
				p = pictureOf(p, c.id, step);
				const effects = only({ brightness: step.number('brightness'), contrast: step.number('contrast'), saturation: step.number('saturation'), blur: step.number('blur') });
				if (Object.keys(effects).length) p = setEffects(p, [c.id], effects);
				lines.push(t('Change the look or place of "{0}"', clipName(p, c)));
				break;
			}
			case 'come_in':
			case 'go_out': {
				const c = clip();
				const kind = step.text('kind', 'fade');
				if (kind !== 'none' && !ANIMATIONS.some((a) => a.id === kind)) throw new Error(`"${kind}" is not one of ${ANIMATIONS.map((a) => a.id).join(', ')}, none.`);
				p = setAnimation(p, [c.id], action === 'come_in' ? 'enter' : 'leave', kind === 'none' ? undefined : { kind: kind as AnimationKind, seconds: Math.min(10, Math.max(0.1, step.number('seconds') ?? 0.5)) });
				lines.push(action === 'come_in' ? t('How "{0}" comes in: {1}', clipName(p, c), kind) : t('How "{0}" goes out: {1}', clipName(p, c), kind));
				break;
			}
			case 'captions': {
				const cues = step.items('captions').map((c) => ({ start: Math.max(0, c.need('start')), end: c.need('end'), text: c.text('text') }));
				if (!cues.length || cues.some((c) => c.end <= c.start)) throw new Error('Each caption needs a start, a later end, and a text.');
				p = addCues(p, cues).project;
				lines.push(t('Add {0} captions', cues.length));
				break;
			}
			case 'remove_captions': {
				const ids = new Set(step.list('ids').map(String));
				const count = captionsOf(p).items.filter((c) => !ids.size || ids.has(c.id)).length;
				p = removeCaptions(p, ids.size ? ids : new Set(captionsOf(p).items.map((c) => c.id)));
				lines.push(t('Remove {0} captions', count));
				break;
			}
			case 'frame': {
				const even = (n: number | undefined, now: number) => (n === undefined ? now : Math.min(8192, Math.max(16, Math.round(n / 2) * 2)));
				p = { ...p, width: even(step.number('width'), p.width), height: even(step.number('height'), p.height), fps: Math.min(240, Math.max(1, step.number('fps') ?? p.fps)) };
				lines.push(t('Frame: {0} x {1}, {2} frames per second', p.width, p.height, p.fps));
				break;
			}
			default:
				throw new Error(`"${action}" is not known.`);
		}
	}
	return { project: p, lines };
}

function colorOf(step: Input): string | undefined {
	const color = step.maybe('color');
	if (color && !/^#[\da-f]{6}$/i.test(color)) throw new Error('A color is written as #rrggbb.');
	return color;
}

function pictureOf(p: Project, id: string, step: Input): Project {
	const change = only({ x: step.number('x'), y: step.number('y'), scale: step.number('scale'), rotation: step.number('rotation'), opacity: step.number('opacity') });
	return Object.keys(change).length ? setTransform(p, [id], (now) => ({ ...now, ...change })) : p;
}

const isEdit = (path: string) => {
	if (!/\.ccvideo$/i.test(path)) throw new Error('A video edit is a .ccvideo file.');
	return path;
};

const DO = 'add_media, add_text, move, trim, split, speed, volume, remove, text, picture, come_in, go_out, captions, remove_captions, frame';

export const videoTools: Tool[] = [
	{
		name: 'read_video_edit',
		kind: 'read',
		description: 'Reads a video or sound edit (.ccvideo): its tracks, clips with their ids and times in seconds, and captions.',
		input: { type: 'object', properties: { path: PATH }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			const full = await access.path(isEdit(input.text('path')));
			return capped(describeVideo((await openEdit(access, app, full)).project));
		}
	},
	{
		name: 'edit_video',
		kind: 'edit',
		description: `Changes a video or sound edit (.ccvideo), or makes one, with steps that are done in order. "do" is one of: ${DO}. Times are in seconds on the timeline. Give something new a name to use it as clip in later steps. The media files themselves never change; the person exports the video in the editor.`,
		input: {
			type: 'object',
			properties: {
				path: PATH,
				steps: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							do: { type: 'string', enum: DO.split(', ') },
							clip: string('Id or name of a clip.'),
							name: string('Your name for what add_media, add_text or split (its right part) makes.'),
							path: string('add_media: a video, sound or picture in the open folder.'),
							track: string('add_media: id of a track.'),
							start: number('add_media, add_text, move: where it starts. trim: its new start.'),
							end: number('trim: its new end.'),
							at: number('split: where.'),
							seconds: number('add_text: how long. come_in, go_out: how long that takes.'),
							text: string('add_text, text: the words.'),
							size: number('add_text, text: size in pixels of the frame.'),
							color: string('add_text, text: #rrggbb'),
							speed: number('speed: 1 is as recorded.'),
							volume: number('volume: 1 is as recorded, 0 is silent.'),
							x: number('add_text, picture: pixels right of the middle of the frame.'),
							y: number('add_text, picture: pixels below the middle.'),
							scale: number('picture: 1 fits the frame.'),
							rotation: number('picture: degrees.'),
							opacity: number('picture: 0 to 1.'),
							brightness: number('picture: 1 is unchanged.'),
							contrast: number('picture: 1 is unchanged.'),
							saturation: number('picture: 1 is unchanged, 0 is grey.'),
							blur: number('picture: pixels.'),
							kind: string(`come_in, go_out: ${ANIMATIONS.map((a) => a.id).join(', ')} or none. Right after another clip, coming in is the transition between them.`),
							captions: { type: 'array', items: { type: 'object', properties: { start: number('Seconds.'), end: number('Seconds.'), text: string('The words.') }, required: ['start', 'end', 'text'] } },
							ids: { type: 'array', items: string('remove_captions: ids. Leave it out for all.') },
							width: number('frame: pixels.'),
							height: number('frame: pixels.'),
							fps: number('frame: frames per second.')
						},
						required: ['do']
					}
				}
			},
			required: ['path', 'steps']
		},
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const { app } = context;
			const access = new Access(context);
			const full = await access.path(isEdit(input.text('path')));
			const path = access.relative(full);
			const edit = await openEdit(access, app, full, true);
			const { probe } = await import('#lib/modules/video/media.ts');
			const { project, lines } = await changeVideo(edit.project, input.items('steps'), async (p) => {
				const media = await access.path(p);
				if (!(await statPath(media).catch(() => null))) throw new Error(`There is no file "${p}".`);
				return probe(media);
			});
			const told = `\n\n${capped(describeVideo(project))}`;
			if (!edit.model) return (await access.write(full, edit.text, serialize(project, dirname(full)), lines)) + told;
			const { model } = edit;
			await access.ask(t('Change {0}', path), path, lines);
			if (model.project !== edit.project) throw new Error('The edit was changed in the meantime. Read it again.');
			model.apply(project, 'AI');
			return `Changed ${path} in the editor. The person can undo it, and has to save it.${told}`;
		}
	}
];

/** With where each file is from the project file, to find it back when the folder moves. */
function serialize(project: Project, folder: string): string {
	return JSON.stringify({ ...project, assets: project.assets.map((a) => only({ ...a, near: nearTo(folder, a.path) })) }, null, '\t');
}

/** The edit as it is in the editor, or in its file. */
async function openEdit(access: Access, app: import('#lib/app/application.svelte.ts').Application, full: string, make = false): Promise<{ project: Project; model?: VideoModel; text?: string }> {
	const model = app.documents.all().map((d) => d.model as Partial<VideoModel> | undefined).find((m) => m?.projectPath && m.project && samePath(m.projectPath, full)) as VideoModel | undefined;
	if (model) {
		if (!model.loaded || model.error) throw new Error('This edit could not be opened.');
		return { project: model.project, model };
	}
	if (await statPath(full).catch(() => null)) {
		const text = await readText(full);
		return { project: parseProject(text), text };
	}
	if (!make) throw new Error('There is no such file.');
	return { project: emptyProject() };
}
