import { SavedText } from '#lib/workspace/documents/saved-text.ts';

/**
 * Document model of a scratch buffer: plain text kept in memory. Shared by
 * all views of the document, so duplicated views stay in sync.
 */
export class ScratchModel {
	text = $state('');
	readonly saved = new SavedText();

	constructor(text = '') {
		this.text = text;
	}
}
