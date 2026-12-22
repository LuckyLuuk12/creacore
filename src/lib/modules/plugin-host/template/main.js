/// <reference path="./creacore.d.ts" />
// All that a plugin can do is in creacore.d.ts. After a change: "Reload Plugins in Development".

async function count(editor) {
	if (!editor) return undefined;
	const selected = (await creacore.settings.get('selection')) && editor.to > editor.from;
	const text = selected ? editor.text.slice(editor.from, editor.to) : editor.text;
	return { name: editor.name, selected, words: text.match(/\S+/g)?.length ?? 0, characters: text.length };
}

async function show(editor) {
	const counts = await count(editor);
	await creacore.window.setStatus('words', counts ? `${counts.words} words` : '');
	await creacore.panels.render('counts', counts
		? [
				{ type: 'heading', text: counts.name },
				{ type: 'table', columns: ['', counts.selected ? 'Selection' : 'Whole text'], rows: [['Words', counts.words], ['Characters', counts.characters]] },
				{ type: 'button', text: 'Copy to the Top', onClick: () => creacore.editor.replace(0, 0, `${counts.words} words\n`) }
			]
		: [{ type: 'text', text: 'Open a text file to count its words.', subtle: true }]);
}

creacore.commands.handle('count', async () => {
	const counts = await count(await creacore.editor.get());
	await creacore.window.notify(counts ? `${counts.words} words, ${counts.characters} characters` : 'No text is open');
});

creacore.editor.onChange(show);
creacore.settings.onChange(async () => show(await creacore.editor.get()));
