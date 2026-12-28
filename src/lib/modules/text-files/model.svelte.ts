import type { Extension, ChangeSet } from '@codemirror/state';
import { SavedText } from '#lib/workspace/documents/saved-text.ts';

/** A code editor that shows a text which others edit too. */
export interface LiveView {
	text(): string;
	/** Changes that were not made in it. */
	apply(changes: ChangeSet): void;
}

/** The text of a file that several people edit at once (Live Share, docs/decisions/0073). */
export interface LiveText {
	/** A code editor starts to show it. */
	show(view: LiveView): () => void;
	/** A code editor changed it. */
	edit(changes: ChangeSet, from: LiveView): void;
	/** Shows where the others are, in a code editor. */
	readonly extension?: Extension;
	/** Saves it where the file is, when that is not here. */
	save?(): Promise<void>;
}

/** Contents of an open text file, shared by all views of the document. */
export class TextFileModel {
	text = $state('');
	/** False until the file has been read (after a restart the text arrives asynchronously). */
	loaded = $state(true);
	/** The file cannot be changed (it lies inside an archive). */
	readOnly = $state(false);
	/** Set to have editors with a rendered view (Markdown) switch to the source, to show a place in it. */
	showSource = $state(false);

	/** What the file holds, so that undoing every edit makes the document saved again. */
	readonly saved = new SavedText();

	/** Set by an editor that writes its changes to the text a moment later: brings the text up to date. */
	flush: (() => void) | undefined;

	/** Set while others edit the text too. */
	live = $state.raw<LiveText | undefined>(undefined);

	constructor(text = '', loaded = true, readOnly = false) {
		this.text = text;
		this.loaded = loaded;
		this.readOnly = readOnly;
	}
}
