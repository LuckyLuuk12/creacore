import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backendLog, logged } from './backend-log';

let lines: string[];
beforeEach(() => {
	vi.useFakeTimers();
	lines = [];
	const to = (level: string) => (text: string) => void lines.push(`${level} ${text}`);
	backendLog.logger = { debug: to('debug'), info: to('info'), warn: to('warn'), error: to('error') };
});
afterEach(() => {
	backendLog.logger = undefined;
	vi.useRealTimers();
});

it('tells about failures once, without private arguments', async () => {
	const fail = (command: string, message: string) => logged(command, { path: 'C:\\a.txt', token: 'secret' }, () => Promise.reject({ kind: 'io', message })).catch((e) => e.message);
	expect(await fail('file_write', 'no access (os error 5)')).toBe('no access (os error 5)');
	await fail('file_write', 'no access (os error 5)');
	await fail('file_read_text', 'not there (os error 2)');
	expect(lines).toEqual(['warn file_write C:\\a.txt: no access (os error 5)', 'debug file_read_text C:\\a.txt: not there (os error 2)']);
});

it('tells about calls that hang, but not about dialogs', async () => {
	const wait = () => new Promise<void>((done) => setTimeout(done, 32_000));
	void logged('fs_list_files', { root: 'C:\\' }, wait);
	void logged('pick_file_or_folder', {}, wait);
	await vi.advanceTimersByTimeAsync(11_000);
	expect(lines).toEqual(['warn fs_list_files C:\\ has not finished after 10 s']);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(lines.at(-1)).toBe('info fs_list_files C:\\ finished after 32 s');
});
