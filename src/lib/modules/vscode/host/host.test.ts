import { describe, expect, it } from 'vitest';
import { createHost, type ExtensionModule } from './api';
import type { FromHost, TreeItemData } from './protocol';
import { packBytes, unpackBytes } from './binary';
import { commandLineOf, ShellExecution, type RunProcess } from './tasks';

const PATH = '/work/Cargo.toml';
// The real types are not installed; the API object is checked by what it does.
type Vscode = Any;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A host with one extension; `answers` plays the app. */
async function start(activate: (vscode: Any, context: Any) => void, answers: Record<string, (...args: Any[]) => unknown> = {}, run?: RunProcess) {
	const sent: FromHost[] = [];
	const calls: { method: string; args: Any[] }[] = [];
	const waiting = new Map<number, (m: Any) => void>();
	const host = createHost({
		kind: 'node',
		run,
		windows: true,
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

	it('sends the command of a status bar item with what it passes on, as Java does it', async () => {
		const got: unknown[] = [];
		const { ask, called } = await start((vscode: Vscode) => {
			// Only made in code: its manifest does not name it.
			vscode.commands.registerCommand('_java.openShortcuts', (kind: Any) => void got.push(kind));
			const item = vscode.window.createStatusBarItem('java.serverStatus', vscode.StatusBarAlignment.Left);
			item.text = '70%';
			item.command = { title: 'Show', command: '_java.openShortcuts', arguments: ['busy'] };
			item.show();
		});
		await settle();
		const item = called('statusBar')[0]!.args[0];
		expect(item).toMatchObject({ command: '_java.openShortcuts', args: ['busy'] });
		await ask({ type: 'command', command: item.command, args: item.args });
		expect(got).toEqual(['busy']);
		await expect(ask({ type: 'command', command: 'none', args: [] })).rejects.toThrow('"none" is not available');
	});

	it('shows terminals an extension draws', async () => {
		const got: unknown[] = [];
		const { host, called } = await start((vscode: Vscode) => {
			const write = new vscode.EventEmitter();
			const close = new vscode.EventEmitter();
			vscode.window.createTerminal({
				name: 'Drawn',
				pty: {
					onDidWrite: write.event,
					onDidClose: close.event,
					open: (size: Any) => (got.push(size), write.fire('hello')),
					close: () => got.push('close'),
					handleInput: (data: string) => (data === 'q' ? close.fire(3) : got.push(data))
				}
			});
		});
		const [id, options] = called('terminal.create')[0]!.args;
		expect(options).toMatchObject({ name: 'Drawn', drawn: true });
		await host.receive({ type: 'ui', name: 'terminal.opened', args: [id, 80, 24] });
		await host.receive({ type: 'ui', name: 'terminal.input', args: [id, 'x'] });
		await host.receive({ type: 'ui', name: 'terminal.input', args: [id, 'q'] });
		expect(got).toEqual([{ columns: 80, rows: 24 }, 'x']);
		expect(called('terminal.data')[0]!.args).toEqual([id, 'hello']);
		expect(called('terminal.ended')[0]!.args).toEqual([id, 3, true]);
	});

	it('lists and runs tasks', async () => {
		const events: unknown[] = [];
		const ran: unknown[] = [];
		const run: RunProcess = (command, args, options, on) => {
			ran.push([command, args, options.shell, options.cwd]);
			queueMicrotask(() => (on.data('done\n'), on.exit(0)));
			return { pid: 7, write: () => undefined, kill: () => undefined };
		};
		const { host, ask, called } = await start(
			(vscode: Vscode) => {
				vscode.tasks.registerTaskProvider('t', { provideTasks: () => [new vscode.Task({ type: 't' }, vscode.TaskScope.Workspace, 'build', 'gradle', new vscode.ShellExecution('gradlew', ['a b', 'c']))] });
				vscode.tasks.onDidStartTask((e: Any) => events.push(['start', e.execution.task.name]));
				vscode.tasks.onDidEndTaskProcess((e: Any) => events.push(['end', e.exitCode, vscode.tasks.taskExecutions.length]));
			},
			{},
			run
		);
		expect(await ask({ type: 'askUi', name: 'tasks.list', args: [] })).toMatchObject([{ name: 'build', source: 'gradle' }]);
		await ask({ type: 'askUi', name: 'tasks.run', args: [0] });
		const id = called('terminal.create')[0]!.args[0];
		await host.receive({ type: 'ui', name: 'terminal.opened', args: [id, 80, 24] });
		await settle();
		expect(ran).toEqual([['gradlew "a b" c', [], true, '/work']]);
		expect(events).toEqual([['start', 'build'], ['end', 0, 0]]);
		expect(called('terminal.data').map((c) => c.args[1])).toContain('done\r\n');
		// What it said stays readable.
		expect(called('terminal.ended')[0]!.args).toEqual([id, 0, true]);
	});

	it('writes arguments with spaces for the shell that runs them', () => {
		const e = new ShellExecution('mvn', ['-Dx=a b', { value: '$HOME', quoting: 2 }, 'clean']);
		expect(commandLineOf(e, true)).toBe('mvn "-Dx=a b" "$HOME" clean');
		expect(commandLineOf(e, false)).toBe(`mvn '-Dx=a b' '$HOME' clean`);
	});

	it('goes to a class in a library, whose text only the extension has', async () => {
		const { ask } = await start((vscode: Vscode) => {
			vscode.workspace.registerTextDocumentContentProvider('jdt', { provideTextDocumentContent: (uri: Any) => `class String {} // ${uri.query}` });
			vscode.languages.registerDefinitionProvider('toml', { provideDefinition: () => new vscode.Location(vscode.Uri.parse('jdt://contents/java.base/java.lang/String.class?=x/a%5C/b'), new vscode.Range(0, 6, 0, 12)) });
		}, { languageOf: () => 'java' });
		const [found] = await ask({ type: 'provide', feature: 'definition', path: PATH, position: [0, 0] });
		expect(found).toEqual({ path: 'jdt://contents/java.base/java.lang/String.class?=x/a%5C/b', range: [0, 6, 0, 12] });
		expect(await ask({ type: 'askUi', name: 'address.read', args: [found.path] })).toEqual({ title: 'String.class', text: 'class String {} // =x/a%5C/b', languageId: 'java' });
		expect(await ask({ type: 'askUi', name: 'address.read', args: ['other://x/y'] })).toBeNull();
	});

	it('answers the commands with which extensions ask each other', async () => {
		let api: Any;
		const { called } = await start(
			(vscode: Vscode) => {
				api = vscode;
				vscode.languages.registerDocumentFormattingEditProvider('toml', { provideDocumentFormattingEdits: (_d: Any, o: Any) => [vscode.TextEdit.insert(new vscode.Position(0, 0), String(o.tabSize))] });
				vscode.languages.registerCompletionItemProvider('toml', { provideCompletionItems: (_d: Any, _p: Any, token: Any, context: Any) => (token.isCancellationRequested === false && context.triggerKind === 0 ? [new vscode.CompletionItem('serde')] : []) });
				vscode.languages.registerCodeLensProvider('toml', { provideCodeLenses: () => [new vscode.CodeLens(new vscode.Range(0, 0, 0, 1))], resolveCodeLens: (l: Any) => ((l.command = { title: 'Run', command: 'x' }), l) });
			},
			{ readDocument: (path: string) => ({ path, languageId: 'toml', version: 1, text: 'other', dirty: false, eol: 'lf' }) }
		);
		const run = (command: string, ...args: unknown[]) => api.commands.executeCommand(command, api.Uri.file(PATH), ...args);
		expect((await run('vscode.executeFormatDocumentProvider', { tabSize: 2 }))[0].newText).toBe('2');
		expect((await run('vscode.executeCompletionItemProvider', new api.Position(0, 0))).items[0].label).toBe('serde');
		expect((await run('vscode.executeCodeLensProvider'))[0].command).toBeUndefined();
		expect((await run('vscode.executeCodeLensProvider', 1))[0].command.title).toBe('Run');
		await run('vscode.diff', api.Uri.file('/work/Other.toml'), 'Two files');
		expect(called('openDiff')[0]!.args[0]).toMatchObject({ title: 'Two files', right: 'other' });
	});

	it('carries binary data between a page and its extension', () => {
		const value = { a: new Uint16Array([1, 65535]), b: [new Uint8Array([7]).buffer], c: 'text', d: null };
		expect(unpackBytes(JSON.parse(JSON.stringify(packBytes(value))))).toEqual(value);
	});

	it('lets an extension draw a text file and change it', async () => {
		const got: unknown[] = [];
		const { host, ask, called } = await start((vscode: Vscode) => {
			vscode.window.registerCustomEditorProvider('t.text', {
				resolveCustomTextEditor(document: Any, panel: Any) {
					panel.webview.options = { enableScripts: true };
					panel.webview.html = document.getText();
					panel.webview.onDidReceiveMessage((m: Any) => {
						got.push(m);
						const edit = new vscode.WorkspaceEdit();
						edit.replace(document.uri, new vscode.Range(0, 0, 0, 5), 'tokio');
						void vscode.workspace.applyEdit(edit);
					});
				}
			});
		}, { applyEdits: () => true });
		expect(await ask({ type: 'askUi', name: 'custom.kind', args: ['t.text'] })).toEqual({ kind: 'text', editable: false });
		expect(await ask({ type: 'askUi', name: 'custom.kind', args: ['other'] })).toBeNull();
		await ask({ type: 'askUi', name: 'custom.open', args: ['t.text', 'webview-1', PATH, null] });
		expect(called('webview.open')).toHaveLength(0);
		expect(called('webview.update').at(-1)!.args).toMatchObject(['webview-1', { scripts: true, html: 'serde = "1.0"\nrand = "0.8"\n' }]);
		await host.receive({ type: 'ui', name: 'webview.message', args: ['webview-1', packBytes({ data: new Uint8Array([1, 255]) })] });
		await settle();
		expect(got).toEqual([{ data: new Uint8Array([1, 255]) }]);
		expect(called('applyEdits')[0]!.args[0]).toEqual([{ path: PATH, range: [0, 0, 0, 5], newText: 'tokio' }]);
	});

	it('undoes, saves and backs up a document an extension keeps', async () => {
		const log: string[] = [];
		let change: Any;
		let made: Any;
		const { host, ask, called } = await start((vscode: Vscode) => {
			change = new vscode.EventEmitter();
			vscode.window.registerCustomEditorProvider('t.own', {
				onDidChangeCustomDocument: change.event,
				openCustomDocument: (uri: Any, context: Any) => (made = { uri, dispose: () => log.push('dispose'), from: context.backupId }),
				resolveCustomEditor: () => log.push('drawn'),
				saveCustomDocument: async () => void log.push('save'),
				saveCustomDocumentAs: async (_d: Any, to: Any) => void log.push(`save ${to.path}`),
				backupCustomDocument: async () => ({ id: 'b1', delete: () => log.push('forget b1') })
			});
		});
		const tell = (name: string, ...args: unknown[]) => ask({ type: 'askUi', name, args: ['webview-1', ...args] });
		const last = () => called('custom.state').at(-1)!.args[1];
		await ask({ type: 'askUi', name: 'custom.open', args: ['t.own', 'webview-1', '/work/a.bin', null] });
		for (const n of [1, 2]) change.fire({ document: made, undo: () => log.push(`undo ${n}`), redo: () => log.push(`redo ${n}`) });
		expect(last()).toEqual({ dirty: true, undo: true, redo: false });
		expect(await tell('custom.save', null)).toBe(false);
		await tell('custom.undo');
		expect(last()).toEqual({ dirty: true, undo: true, redo: true });
		await tell('custom.redo');
		expect(last()).toEqual({ dirty: false, undo: true, redo: false });
		// Another way after going back: the saved state cannot be reached any more.
		await tell('custom.undo');
		change.fire({ document: made, undo: () => undefined, redo: () => undefined });
		expect(last().dirty).toBe(true);
		// A copy leaves this one unsaved.
		expect(await tell('custom.save', '/work/b.bin', true)).toBe(true);
		// No storage in this host: nothing to back up to.
		expect(await tell('custom.backup')).toBeNull();
		change.fire({ document: made });
		expect(await tell('custom.save', null)).toBe(false);
		await host.receive({ type: 'ui', name: 'webview.closed', args: ['webview-1'] });
		expect(log).toEqual(['drawn', 'save', 'undo 2', 'redo 2', 'undo 2', 'save /work/b.bin', 'save', 'dispose']);
		// Changes that came back from a backup are not saved yet.
		await ask({ type: 'askUi', name: 'custom.open', args: ['t.own', 'webview-1', '/work/a.bin', 'b0'] });
		expect(made.from).toBe('b0');
		change.fire({ document: made, undo: () => undefined, redo: () => undefined });
		await tell('custom.undo');
		expect(last().dirty).toBe(true);
	});
});
