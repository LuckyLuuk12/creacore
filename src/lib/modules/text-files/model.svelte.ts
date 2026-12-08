/** Contents of an open text file, shared by all views of the document. */
export class TextFileModel {
	text = $state('');
	/** False until the file has been read (after a restart the text arrives asynchronously). */
	loaded = $state(true);
	/** The file cannot be changed (it lies inside an archive). */
	readOnly = $state(false);

	constructor(text = '', loaded = true, readOnly = false) {
		this.text = text;
		this.loaded = loaded;
		this.readOnly = readOnly;
	}
}
