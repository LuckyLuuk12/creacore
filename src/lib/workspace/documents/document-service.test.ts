import { describe, expect, it } from 'vitest';
import { EventBus } from '#lib/core/events/event-bus.ts';
import { DocumentService } from './document-service.svelte';

/** A service with one file, whose writes wait until they are let go. */
function setup(own?: { dirty: boolean }) {
	const disk = { text: 'old', time: 1 };
	const model = own ?? { text: 'old' };
	const waiting: (() => void)[] = [];
	let asked = 0;
	const answers: boolean[] = [];
	const service = new DocumentService(new EventBus());
	service.stampOf = async () => String(disk.time);
	service.confirmOverwrite = async () => (asked++, answers.shift() ?? false);
	const document = service.open({
		typeId: 't',
		title: 'a.txt',
		resource: '/a.txt',
		model,
		save: async () => {
			const { text } = model as { text: string };
			await new Promise<void>((resolve) => waiting.push(resolve));
			Object.assign(disk, { text, time: disk.time + 1 });
		}
	});
	const type = (text: string) => {
		(model as { text: string }).text = text;
		document.dirty = true;
	};
	const write = async () => {
		while (!waiting.length) await new Promise((r) => setTimeout(r));
		waiting.shift()!();
	};
	return { service, document, disk, type, write, answers, asked: () => asked };
}

describe('saving a document', () => {
	it('keeps what was typed while the file was written as unsaved', async () => {
		const s = setup();
		s.type('one');
		const saving = s.service.save(s.document.id);
		await new Promise((r) => setTimeout(r));
		s.type('two');
		await s.write();
		await saving;
		expect(s.disk.text).toBe('one');
		expect(s.document.dirty).toBe(true);
	});

	it('writes one after the other, the newest last', async () => {
		const s = setup();
		s.type('one');
		const first = s.service.save(s.document.id);
		await new Promise((r) => setTimeout(r));
		s.type('two');
		const second = s.service.save(s.document.id);
		await s.write();
		await first;
		await s.write();
		await second;
		expect(s.disk.text).toBe('two');
		expect(s.document.dirty).toBe(false);
		expect(s.asked()).toBe(0);
	});

	it('asks before it replaces what something else wrote', async () => {
		const s = setup();
		await s.document.stamping;
		s.type('mine');
		Object.assign(s.disk, { text: 'theirs', time: 9 });
		await expect(s.service.save(s.document.id)).rejects.toThrow('cancelled');
		expect(s.disk.text).toBe('theirs');
		expect(s.document.dirty).toBe(true);
		s.answers.push(true);
		const saving = s.service.save(s.document.id);
		await s.write();
		await saving;
		expect(s.disk.text).toBe('mine');
		expect(s.asked()).toBe(2);
	});

	it('believes a model that knows whether it is saved', async () => {
		const s = setup({ dirty: true });
		s.document.dirty = true;
		const saving = s.service.save(s.document.id);
		await s.write();
		await saving;
		expect(s.document.dirty).toBe(true);
	});
});
