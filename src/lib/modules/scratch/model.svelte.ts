/**
 * Document model of a scratch buffer: plain text kept in memory. Shared by
 * all views of the document, so duplicated views stay in sync.
 */
export class ScratchModel {
	text = $state('');

	constructor(text = '') {
		this.text = text;
	}
}
