import { expect, it } from 'vitest';
import { runsWhenOpened } from './project-commands';

it('knows files that run when they are opened', () => {
	for (const path of ['C:\\a\\setup.EXE', '/a/b.lnk', 'x.pdf.js', 'a.bat ', 'a.hta.', 'a.settingcontent-ms']) expect(runsWhenOpened(path), path).toBe(true);
	for (const path of ['a.pdf', 'exe', 'a.docx', '/a.exe/readme.md', 'photo.png']) expect(runsWhenOpened(path), path).toBe(false);
});
