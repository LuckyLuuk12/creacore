import { describe, expect, it } from 'vitest';
import type { FsEntry } from '#lib/app/native-project.ts';
import { buildRows, groupId, type TreeOptions, type TreeSource } from './tree';

const file = (path: string, modified = 0): FsEntry => ({ name: path.split('/').pop()!, path, isDir: false, isSymlink: false, size: 1, modified });
const dir = (path: string, extra: Partial<FsEntry> = {}): FsEntry => ({ name: path.split('/').pop()!, path, isDir: true, isSymlink: false, size: 0, ...extra });

const options: TreeOptions = { compactFolders: true, compactSingleFile: true, grouping: 'extension', sortOrder: 'foldersFirst', sortBy: 'name' };

function source(listing: Record<string, FsEntry[]>, expanded: string[] = []): TreeSource {
	return { children: (f) => listing[f], isExpanded: (id) => expanded.includes(id) };
}

describe('buildRows', () => {
	const chain = dir('/r/docs', { onlyChild: dir('/r/docs/guide', { onlyChild: file('/r/docs/guide/intro.md') }) });
	const lib = dir('/r/lib', { onlyChild: dir('/r/lib/utils', { empty: true }) });
	const listing = {
		'/r': [file('/r/index.js'), file('/r/index.css'), file('/r/index.html'), file('/r/README.md'), chain, lib, dir('/r/src')]
	};

	it('compacts folder chains and single files, sorts folders first', () => {
		const rows = buildRows('/r', source(listing), options);
		expect(rows.map((r) => r.name)).toEqual(['docs/guide/intro.md', 'lib/utils', 'src', 'index', 'README.md']);
		expect(rows[0]).toMatchObject({ kind: 'file', path: '/r/docs/guide/intro.md', parent: '/r/docs/guide' });
		expect(rows[1]).toMatchObject({ kind: 'folder', path: '/r/lib/utils', empty: true });
	});

	it('groups files that share a name and expands groups', () => {
		const id = groupId('/r', 'index');
		const rows = buildRows('/r', source(listing, [id]), options);
		const group = rows.find((r) => r.kind === 'group')!;
		expect(group.suffixes).toEqual(['.css', '.html', '.js']);
		const index = rows.indexOf(group);
		expect(rows.slice(index + 1, index + 4).map((r) => [r.name, r.depth])).toEqual([
			['index.css', 1],
			['index.html', 1],
			['index.js', 1]
		]);
	});

	it('can turn compaction and grouping off', () => {
		const rows = buildRows('/r', source(listing), { ...options, compactFolders: false, grouping: 'off' });
		expect(rows.map((r) => r.name)).toEqual(['docs', 'lib', 'src', 'index.css', 'index.html', 'index.js', 'README.md']);
	});

	it('keeps the folder row when only single files are not compacted', () => {
		const rows = buildRows('/r', source(listing), { ...options, compactSingleFile: false });
		expect(rows[0]).toMatchObject({ kind: 'folder', name: 'docs/guide', path: '/r/docs/guide' });
	});

	it('marks expanded folders that are not loaded yet', () => {
		const rows = buildRows('/r', source(listing, ['/r/src']), options);
		expect(rows.find((r) => r.path === '/r/src')).toMatchObject({ expanded: true, loading: true });
	});

	it('groups by prefix', () => {
		const rows = buildRows('/r', source({ '/r': [file('/r/App.svelte'), file('/r/App.test.ts'), file('/r/main.ts')] }), { ...options, grouping: 'prefix' });
		expect(rows.map((r) => r.name)).toEqual(['App', 'main.ts']);
	});
});
