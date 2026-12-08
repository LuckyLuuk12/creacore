import { describe, expect, it } from 'vitest';
import { describeActivity, repositoryWebUrl, type PresenceInput } from './presence';

const base: PresenceInput = {
	project: 'creacore',
	hidden: false,
	idle: false,
	showFileName: true,
	showProjectName: true,
	start: 1000,
	largeImage: 'logo'
};

describe('discord presence', () => {
	it('names the file and project', () => {
		const p = describeActivity({ ...base, document: { typeId: 'text.code', title: 'main.ts •', hasFile: true } });
		expect(p.details).toBe('Editing main.ts');
		expect(p.state).toBe('Project: creacore');
		expect(p.start).toBe(1000);
	});

	it('hides names when asked', () => {
		const p = describeActivity({ ...base, showFileName: false, showProjectName: false, document: { typeId: 'graphics.image', title: 'logo.png', hasFile: true }, repositoryUrl: 'https://github.com/a/b' });
		expect(p.details).toBe('Editing an image');
		expect(p.state).toBe('Working on a project');
		expect(p.buttons).toEqual([]);
	});

	it('says nothing about hidden projects', () => {
		const p = describeActivity({ ...base, hidden: true, document: { typeId: 'text.code', title: 'secret.ts', hasFile: true } });
		expect(p.details).toBe('Working on a private project');
		expect(p.state).toBeUndefined();
	});

	it('shows idle and the repository button', () => {
		const p = describeActivity({ ...base, idle: true, repositoryUrl: 'https://github.com/a/b' });
		expect(p.details).toBe('Idle');
		expect(p.buttons).toEqual([{ label: 'View Repository', url: 'https://github.com/a/b' }]);
	});

	it('turns git remotes into web addresses', () => {
		expect(repositoryWebUrl('git@github.com:LuckyLuuk12/creacore.git')).toBe('https://github.com/LuckyLuuk12/creacore');
		expect(repositoryWebUrl('https://user:token@github.com/a/b.git')).toBe('https://github.com/a/b');
		expect(repositoryWebUrl('https://gitlab.com/group/sub/proj')).toBe('https://gitlab.com/group/sub/proj');
		expect(repositoryWebUrl('C:/repos/local')).toBeUndefined();
		expect(repositoryWebUrl('https://internal.example.com/a/b.git')).toBeUndefined();
	});
});
