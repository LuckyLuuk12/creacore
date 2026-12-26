import { describe, expect, it } from 'vitest';
import { EventBus } from '#lib/core/events/event-bus.ts';
import { DocumentService } from './document-service.svelte';
import { SavedText } from './saved-text';

function open(text: string, dirty = false) {
	const model = { text, saved: new SavedText() };
	const service = new DocumentService(new EventBus());
	const document = service.open({ typeId: 't', title: 'a', model, dirty, save: async () => undefined });
	const type = (next: string) => {
		model.text = next;
		document.dirty = true;
		service.notifyContentChanged(document);
	};
	return { model, service, document, type };
}

describe('undoing all edits', () => {
	it('makes the document saved again', () => {
		const { document, type } = open('one');
		type('one!');
		expect(document.dirty).toBe(true);
		type('one');
		expect(document.dirty).toBe(false);
	});

	it('counts from the last save', async () => {
		const { service, document, type } = open('one');
		type('two');
		await service.save(document.id);
		type('one');
		expect(document.dirty).toBe(true);
		type('two');
		expect(document.dirty).toBe(false);
	});

	it('leaves text that was never saved unsaved', () => {
		const { document, type } = open('from a picture', true);
		type('x');
		type('from a picture');
		expect(document.dirty).toBe(true);
	});

	it('looks past mixed line breaks, but not past changed ones', () => {
		const mixed = new SavedText();
		mixed.mark('a\r\nb\nc');
		expect(mixed.matches('a\r\nb\r\nc')).toBe(true);
		const crlf = new SavedText();
		crlf.mark('a\r\nb');
		expect(crlf.matches('a\nb')).toBe(false);
	});
});
