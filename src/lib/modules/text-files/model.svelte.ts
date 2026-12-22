/** Contents of an open text file, shared by all views of the document. */
export class TextFileModel {
	text = $state('');
	/** False until the file has been read (after a restart the text arrives asynchronously). */
	loaded = $state(true);
	/** The file cannot be changed (it lies inside an archive). */
	readOnly = $state(false);
	/** Set to have editors with a rendered view (Markdown) switch to the source, to show a place in it. */
	showSource = $state(false);

	constructor(text = '', loaded = true, readOnly = false) {
		this.text = text;
		this.loaded = loaded;
		this.readOnly = readOnly;
	}
}
