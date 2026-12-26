/** The text a file holds, to tell whether edits were undone back to it. */
export class SavedText {
	#text: string | undefined;
	/** Compared without line breaks' kinds: the code editor gives a file with mixed ones only one kind. */
	#plain: string | undefined;

	/** `undefined`: the text is in no file yet. */
	mark(text: string | undefined): void {
		this.#text = text;
		const mixed = text !== undefined && /\r(?!\n)/.test(text) || (text?.includes('\r\n') && /(^|[^\r])\n/.test(text));
		this.#plain = mixed ? plain(text!) : undefined;
	}

	matches(text: string): boolean {
		if (this.#text === undefined) return false;
		return text === this.#text || (this.#plain !== undefined && plain(text) === this.#plain);
	}
}

const plain = (text: string) => text.replace(/\r\n?/g, '\n');
