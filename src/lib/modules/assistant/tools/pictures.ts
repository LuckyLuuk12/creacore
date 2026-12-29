import { readBytes, statPath } from '#lib/app/native-project.ts';
import { t } from '#lib/i18n/index.ts';
import { isPicture, type Automation } from '#lib/modules/automations/automation.ts';
import { fit, plan, run } from '#lib/modules/automations/run.ts';
import type { Picture } from '../wire';
import { Access } from './access';
import { never } from './files';
import { capped, number, PATH, string, type Tool } from './tool';

/** Larger pictures are made smaller by the services anyway. */
const LONGEST = 1568;
const MOST_BYTES = 60 * 1024 * 1024;

async function pictureOf(full: string): Promise<{ picture: Picture; width: number; height: number }> {
	const bytes = await readBytes(full);
	const type = /\.svg$/i.test(full) ? 'image/svg+xml' : '';
	const url = URL.createObjectURL(new Blob([bytes], { type }));
	try {
		// An `<img>` runs nothing in an SVG and loads nothing for it.
		const image = new Image();
		image.src = url;
		await image.decode().catch(() => {
			throw new Error('This picture could not be read.');
		});
		const [width, height] = [image.naturalWidth || 512, image.naturalHeight || 512];
		const size = fit(width, height, { width: LONGEST, height: LONGEST });
		const canvas = document.createElement('canvas');
		Object.assign(canvas, size);
		const context = canvas.getContext('2d');
		if (!context) throw new Error('This picture is too large.');
		context.imageSmoothingQuality = 'high';
		context.drawImage(image, 0, 0, size.width, size.height);
		const { data } = context.getImageData(0, 0, size.width, size.height);
		let clear = false;
		for (let i = 3; i < data.length && !clear; i += 4) clear = data[i]! < 255;
		const kind = clear ? 'image/png' : 'image/jpeg';
		const address = canvas.toDataURL(kind, 0.85);
		return { picture: { type: kind, data: address.slice(address.indexOf(',') + 1) }, width, height };
	} finally {
		URL.revokeObjectURL(url);
	}
}

export const pictureTools: Tool[] = [
	{
		name: 'view_image',
		kind: 'read',
		description: 'Lets you see a picture (PNG, JPEG, WebP, GIF, SVG, ...). Only of use when you can look at pictures.',
		input: { type: 'object', properties: { path: PATH }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			const full = await access.path(input.text('path'));
			const entry = await statPath(full).catch(() => null);
			if (!entry) throw new Error('There is no such file.');
			if (!isPicture(full)) throw new Error('This is no picture that can be shown.');
			if (entry.size > MOST_BYTES) throw new Error('This picture is too large.');
			const { picture, width, height } = await pictureOf(full);
			return { text: `${access.relative(full)}: ${width} x ${height} pixels, ${entry.size} bytes`, picture };
		}
	},
	{
		name: 'convert_files',
		kind: 'edit',
		description: 'Makes changed copies of files: pictures made smaller, or pictures and other files (sound, video, documents) in another type. The originals stay, and nothing is written over.',
		input: {
			type: 'object',
			properties: {
				paths: { type: 'array', items: PATH },
				to: string('Type of the copies, such as webp, jpg, png, mp3, mp4 or pdf. Leave it out to keep the type.'),
				width: number('Pictures are at most this wide.'),
				height: number('Pictures are at most this high.'),
				quality: number('1 to 100, for jpg and webp. 85 without it.'),
				folder: string('Folder for the copies, from the open folder. Without it they go next to the originals.')
			},
			required: ['paths']
		},
		about: (input) => input.list('paths').map(String).join(', '),
		async run(context, input) {
			const { app, signal } = context;
			const access = new Access(context);
			const inputs = [];
			for (const p of input.list('paths').slice(0, 500)) {
				const path = await access.path(String(p));
				const entry = await statPath(path).catch(() => null);
				if (!entry || entry.isDir) throw new Error(`There is no file "${String(p)}".`);
				inputs.push({ path });
			}
			if (!inputs.length) throw new Error('There are no files.');
			const to = input.maybe('to')?.toLowerCase().replace(/^\./, '');
			if (to && !/^[a-z\d]{1,8}$/.test(to)) throw new Error('This type is not known.');
			const side = (name: string) => Math.min(30_000, Math.max(0, Math.round(input.number(name) ?? 0)));
			const [width, height] = [side('width'), side('height')];
			if (!to && !width && !height) throw new Error('Give a type or a size.');
			const target = input.maybe('folder');
			const automation: Automation = {
				steps: [...(width || height ? [{ type: 'resize' as const, width, height }] : []), ...(to ? [{ type: 'convert' as const, to, quality: Math.min(100, Math.max(1, Math.round(input.number('quality') ?? 85))) }] : [])],
				folder: target ? await access.folder(target) : '',
				originals: 'keep'
			};
			const { jobs } = await plan(automation, inputs);
			const names = (list: { from: string; to: string }[]) => list.map((j) => `${access.relative(j.from)} → ${access.relative(j.to)}`);
			await access.ask(jobs.length === 1 ? t('Make a changed copy') : t('Make {0} changed copies', jobs.length), undefined, names(jobs));
			if (target) await access.folder(target);
			const done: string[] = [];
			await run(app, automation, jobs, (o) => done.push(o.error ? `${access.relative(o.job.from)}: failed, ${o.error}` : `${access.relative(o.job.from)}: made ${o.outputs.map((p) => access.relative(p)).join(', ')}`), signal);
			return capped(`${done.join('\n')}${signal.aborted ? '\n[Stopped]' : ''}`);
		}
	}
];
