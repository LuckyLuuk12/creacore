import { describe, expect, it } from 'vitest';
import { createHost, type ExtensionModule } from './api';
import type { FromHost, TreeItemData } from './protocol';

const PATH = '/work/Cargo.toml';
// The real types are not installed; the API object is checked by what it does.
type Vscode = Any;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A host with one extension; `answers` plays the app. */
async function start(activate: (vscode: Any, context: Any) => void, answers: Record<string, (...args: Any[]) => unknown> = {}) {
	const sent: FromHost[] = [];
	const calls: { method: string; args: Any[] }[] = [];
	const waiting = new Map<number, (m: Any) => void>();
	const host = createHost({
		kind: 'node',
		join: (...parts) => parts.join('/'),
		load: (_message, api) => ({ activate: (context: unknown) => activate(api, context) }) as ExtensionModule,
		post: (m: Any) => {
			sent.push(m);
			if (m.type === 'call') {
				calls.push({ method: m.method, args: m.args });
				if (m.requestId) void Promise.resolve(answers[m.method]?.(...m.args)).then((value) => host.receive({ type: 'result', requestId: m.requestId, value }));
			} else if (m.requestId) waiting.get(m.requestId)?.(m);
		}
	});
	let next = 1;
	const ask = (message: Any): Promise<Any> => {
		const requestId = next++;
		return new Promise((resolve, reject) => {
			waiting.set(requestId, (m) => (m.error ? reject(new Error(m.error)) : resolve(m.value)));
			void host.receive({ ...message, requestId });
		});
	};
	await host.receive({ type: 'init', state: { workspaceFolder: '/work', settings: {}, colorScheme: 'dark', commandScheme: 'cccommandtest', webviewBase: 'http://preview.localhost/' } } as Any);
	await host.receive({ type: 'docOpen', doc: { path: PATH, languageId: 'toml', version: 1, text: 'serde = "1.0"\nrand = "0.8"\n', dirty: false, eol: 'lf' } } as Any);
	await host.receive({ type: 'load', id: 'me.test', extensionPath: '/ext', manifest: { name: 'test', publisher: 'me' }, main: 'main.js', defaults: {}, mementos: {} } as Any);
	await ask({ type: 'activate', id: 'me.test' });
	return { host, ask, sent, calls, called: (method: string) => calls.filter((c) => c.method === method) };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('VS Code extension host API', () => {
	it('draws the text of each range, not the template of its type', async () => {
		// As Dependi does it: the type has placeholders, every range its own text.
		const { host, sent } = await start((vscode: Vscode) => {
			const type = vscode.window.createTextEditorDecorationType({ after: { margin: '2em' } });
			vscode.window.onDidChangeActiveTextEditor((editor: Any) =>
				editor?.setDecorations(type, [{ range: new vscode.Range(0, 0, 0, 13), hoverMessage: 'Latest', renderOptions: { after: { contentText: ' 1.0.2 is new' } } }])
			);
		});
		await host.receive({ type: 'editor', editor: { path: PATH, selections: [[0, 0, 0, 0]], tabSize: 4, insertSpaces: true } } as Any);
		await settle();
		const last = sent.filter((m) => m.type === 'decorations').at(-1) as Any;
		expect(last.ranges[0].range).toEqual([0, 0, 0, 13]);
		expect(last.ranges[0].style.after.contentText).toContain('1.0.2 is new');
		expect(last.ranges[0].hover).toBe('Latest');
	});

	it('shows one passing message in the status bar, the last one', async () => {
		let first: Any;
		const { called } = await start((vscode: Vscode) => {
			// As Dependi does it on a refresh.
			first = vscode.window.setStatusBarMessage('one', 60_000);
			vscode.window.setStatusBarMessage('two', 60_000);
		});
		first.dispose();
		const items = called('statusBar').map((c) => c.args[0]);
		expect(new Set(items.map((i) => i.id)).size).toBe(1);
		expect(items.at(-1)).toMatchObject({ visible: true, text: 'two' });
	});

	it('tells the app once about a status bar item that is set up in steps', async () => {
		const { called } = await start((vscode: Vscode) => {
			const item = vscode.window.createStatusBarItem(2, 5);
			item.show();
			item.text = 'a';
			item.tooltip = 'b';
			item.command = 'c';
		});
		await settle();
		expect(called('statusBar').map((c) => c.args[0])).toEqual([expect.objectContaining({ visible: true, text: 'a', tooltip: 'b', command: 'c', left: false, priority: 5 })]);
	});

	it('has the Git extension others build on', async () => {
		let api: Any;
		const { host, called } = await start((vscode: Vscode) => void (api = vscode), {
			'git.log': () => [{ hash: 'abc1', subject: 'First', author: 'T', date: 10 }],
			'git.show': () => 'old text'
		});
		expect(api.extensions.getExtension('vscode.git')).toBeUndefined();
		const repo = { root: 'C:/work', branch: 'main', commit: 'abc1', ahead: 0, behind: 0, remotes: [{ name: 'origin', url: 'https://x.test/a.git' }] };
		await host.receive({ type: 'state', state: { repositories: [repo] } } as Any);
		const git = api.extensions.getExtension('vscode.git').exports.getAPI(1);
		const [repository] = git.repositories;
		expect(api.Uri.file('C:\\work\\package.json').fsPath).toContain(repository.rootUri.fsPath);
		expect(git.getRepository(api.Uri.file('c:/work/src/a.ts'))).toBe(repository);
		expect(git.getRepository(api.Uri.file('C:/workshop/a.ts'))).toBeNull();
		expect(await repository.log({ path: 'C:/work/package.json' })).toMatchObject([{ hash: 'abc1', message: 'First', authorName: 'T' }]);
		expect(await repository.show('abc1', 'C:/work/package.json')).toBe('old text');
		expect(called('git.log')[0]!.args).toEqual(['C:/work', 'C:/work/package.json', 32]);
		// The object stays the same, with what is new in it.
		await host.receive({ type: 'state', state: { repositories: [{ ...repo, branch: 'dev' }] } } as Any);
		expect(git.repositories[0]).toBe(repository);
		expect(repository.state.HEAD.name).toBe('dev');
		await host.receive({ type: 'state', state: { repositories: null } } as Any);
		expect(api.extensions.getExtension('vscode.git')).toBeUndefined();
	});

	it('gives files as something whose text can be read, as VS Code does', async () => {
		let title = '';
		await start(
			async (vscode: Vscode) => {
				title = JSON.parse((await vscode.workspace.fs.readFile(vscode.Uri.file('/ext/a.json'))).toString()).title;
			},
			{ 'fs.readFile': () => [...new TextEncoder().encode('{"title":"é"}')] }
		);
		await settle();
		expect(title).toBe('é');
	});

	it('asks for folds, colors with their edits, and what is around the cursor', async () => {
		const { ask } = await start((vscode: Vscode) => {
			vscode.languages.registerFoldingRangeProvider('toml', { provideFoldingRanges: () => [new vscode.FoldingRange(0, 1)] });
			vscode.languages.registerColorProvider('toml', {
				provideDocumentColors: () => [new vscode.ColorInformation(new vscode.Range(0, 9, 0, 12), new vscode.Color(1, 0, 0, 1))],
				provideColorPresentations: (color: Any) => [new vscode.ColorPresentation(`rgb(${color.red},${color.green},${color.blue})`)]
			});
			vscode.languages.registerSelectionRangeProvider('toml', {
				provideSelectionRanges: () => [new vscode.SelectionRange(new vscode.Range(0, 0, 0, 5), new vscode.SelectionRange(new vscode.Range(0, 0, 0, 13)))]
			});
		});
		const provide = (feature: string, argument?: unknown) => ask({ type: 'provide', feature, path: PATH, argument });
		expect(await provide('foldingRanges')).toEqual([[0, 1]]);
		expect(await provide('colors')).toEqual([{ range: [0, 9, 0, 12], color: [1, 0, 0, 1], index: 0 }]);
		expect(await provide('colorEdits', { index: 0, color: [0, 1, 0, 1] })).toEqual([{ path: PATH, range: [0, 9, 0, 12], newText: 'rgb(0,1,0)' }]);
		expect(await provide('selectionRanges', [0, 2, 0, 2])).toEqual([[0, 0, 0, 5], [0, 0, 0, 13]]);
	});

	it('gives settings that can be copied as a whole', async () => {
		let api: Any;
		const { host } = await start((vscode: Vscode) => void (api = vscode));
		await host.receive({ type: 'state', state: { settings: { 'java.home': null, 'java.project.outputPath': 'out', 'java.project.tags': ['a'], 'java.trace': 'off', 'java.trace.server': 'on', 'other.x': 1 } } } as Any);
		const java = api.workspace.getConfiguration('java');
		// As the Java extension does it.
		expect(JSON.parse(JSON.stringify(java))).toEqual({ home: null, project: { outputPath: 'out', tags: ['a'] }, trace: 'off' });
		expect(java.project.outputPath).toBe('out');
		expect(java.get('trace.server')).toBe('on');
		expect(java['project.outputPath']).toBe('out');
		expect('home' in java && !('nothing' in java)).toBe(true);
		expect({ ...api.workspace.getConfiguration() }.other).toEqual({ x: 1 });
		expect(JSON.stringify(api.workspace.getConfiguration('missing'))).toBe('{}');
	});

	it('gives rows of a tree and runs their commands', async () => {
		const ran: unknown[] = [];
		const { ask } = await start((vscode: Vscode) => {
			vscode.commands.registerCommand('t.open', (x: Any) => void ran.push(x));
			vscode.window.registerTreeDataProvider('t.view', {
				getChildren: (e?: string) => (e ? [`${e}.1`] : ['a', 'b']),
				getTreeItem: (e: string) => {
					const item = new vscode.TreeItem(e, e.includes('.') ? 0 : 1);
					item.contextValue = 'row';
					item.iconPath = new vscode.ThemeIcon('folder');
					item.command = { command: 't.open', title: 'Open', arguments: [e] };
					return item;
				}
			});
		});
		const rows = (await ask({ type: 'askUi', name: 'tree.children', args: ['t.view', null] })) as TreeItemData[];
		expect(rows.map((r) => [r.label, r.state, r.context, r.runs])).toEqual([['a', 1, 'row', true], ['b', 1, 'row', true]]);
		expect(rows[0]!.icon).toEqual({ codicon: 'folder' });
		const below = (await ask({ type: 'askUi', name: 'tree.children', args: ['t.view', rows[1]!.handle] })) as TreeItemData[];
		expect(below[0]!.label).toBe('b.1');
		await ask({ type: 'askUi', name: 'tree.open', args: ['t.view', below[0]!.handle] });
		expect(ran).toEqual(['b.1']);
		expect(await ask({ type: 'askUi', name: 'tree.children', args: ['other', null] })).toBeNull();
	});

	it('opens a webview and passes messages both ways', async () => {
		const got: unknown[] = [];
		const { host, called } = await start((vscode: Vscode) => {
			const p = vscode.window.createWebviewPanel('t', 'Page', vscode.ViewColumn.One, { enableScripts: true });
			p.webview.html = `<img src="${p.webview.asWebviewUri(vscode.Uri.file('/ext/media/a b.png'))}">`;
			p.webview.onDidReceiveMessage((m: Any) => void got.push(m));
			void p.webview.postMessage({ hi: 1 });
			p.onDidDispose(() => got.push('closed'));
		});
		await settle();
		const id = called('webview.open')[0]!.args[0].id as string;
		const page = called('webview.update').at(-1)!.args[1];
		expect(page.scripts).toBe(true);
		expect(page.html).toContain(`http://preview.localhost/${id}/media/a%20b.png`);
		expect(called('webview.post')[0]!.args).toEqual([id, { hi: 1 }]);
		await host.receive({ type: 'ui', name: 'webview.message', args: [id, { ok: true }] });
		await host.receive({ type: 'ui', name: 'webview.closed', args: [id] });
		expect(got).toEqual([{ ok: true }, 'closed']);
	});

	it('offers quick fixes and lenses that run', async () => {
		const ran: unknown[] = [];
		const { ask } = await start((vscode: Vscode) => {
			vscode.commands.registerCommand('t.fix', (x: Any) => void ran.push(x));
			vscode.languages.registerCodeActionsProvider('toml', {
				provideCodeActions: () => {
					const action = new vscode.CodeAction('Update', vscode.CodeActionKind.QuickFix);
					action.command = { command: 't.fix', title: '', arguments: [1] };
					return [action];
				}
			});
			vscode.languages.registerCodeLensProvider('toml', { provideCodeLenses: () => [new vscode.CodeLens(new vscode.Range(0, 0, 0, 1), { command: 't.fix', title: 'Fix', arguments: [2] })] });
		});
		const actions = await ask({ type: 'provide', feature: 'codeActions', path: PATH, argument: { range: [0, 0, 0, 0] } });
		expect(actions[0].title).toBe('Update');
		await ask({ type: 'provide', feature: 'applyCodeAction', argument: actions[0].index });
		const lenses = await ask({ type: 'provide', feature: 'codeLenses', path: PATH });
		expect(lenses[0]).toMatchObject({ range: [0, 0, 0, 1], title: 'Fix' });
		await ask({ type: 'provide', feature: 'runStored', argument: lenses[0].command });
		expect(ran).toEqual([1, 2]);
	});

	it('gives menu commands the clicked file as a Uri', async () => {
		const got: string[] = [];
		const { ask } = await start((vscode: Vscode) => vscode.commands.registerCommand('t.on', (uri: Any, all: Any) => void got.push(uri.fsPath, ...all.map((u: Any) => u.scheme))));
		await ask({ type: 'command', command: 't.on', args: [{ $uri: PATH }, [{ $uri: PATH }]] });
		expect(got[0]!.replace(/\\/g, '/')).toBe(PATH);
		expect(got[1]).toBe('file');
	});

	it('only lets trusted text run commands', async () => {
		const { ask } = await start((vscode: Vscode) => {
			vscode.languages.registerHoverProvider('toml', {
				provideHover: (_d: Any, p: Any) => {
					const text = new vscode.MarkdownString('[x](command:t.run)');
					text.isTrusted = p.line === 1;
					return new vscode.Hover(text);
				}
			});
		});
		const hover = async (line: number) => JSON.stringify(await ask({ type: 'provide', feature: 'hover', path: PATH, position: [line, 0] }));
		expect(await hover(0)).not.toContain('cccommandtest');
		expect(await hover(1)).toContain('cccommandtest:t.run');
	});

	it('lets the user choose, enter and see progress', async () => {
		const out: unknown[] = [];
		const { called } = await start(
			async (vscode: Vscode) => {
				void vscode.window.showWarningMessage('Sure?', { modal: true, detail: 'Really' }, 'Yes').then((x: Any) => out.push(x));
				void vscode.window.showQuickPick(['a', 'b', 'c'], { canPickMany: true }).then((x: Any) => out.push(x));
				void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Busy' }, async (p: Any) => p.report({ message: 'half', increment: 50 }));
				void vscode.commands.executeCommand('setContext', 't.on', true);
			},
			{ message: () => 0, quickPickMany: () => [0, 2] }
		);
		await settle();
		expect(out).toEqual(['Yes', ['a', 'c']]);
		expect(called('message')[0]!.args[3]).toEqual({ detail: 'Really' });
		expect(called('progress').some((c) => c.args[1]?.title === 'Busy' && c.args[1].popup)).toBe(true);
		expect(called('progress').at(-1)!.args[1]).toBeNull();
		expect(called('setContext')[0]!.args).toEqual(['t.on', true]);
	});
});
