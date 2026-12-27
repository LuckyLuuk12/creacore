import { describe, expect, it } from 'vitest';
import { downloadQuestion, megabytes, needsText, type WebTool } from './tools.ts';

const tool = (label: string, download: number, caution?: string): WebTool => ({ id: label, label, description: 'Does things.', caution, download, size: download * 3, installed: false });

describe('converter tools', () => {
	it('writes sizes', () => {
		expect(megabytes(17_233_028)).toBe('17 MB');
		expect(megabytes(160_000)).toBe('0.2 MB');
		expect(megabytes(10)).toBe('0.1 MB');
	});

	it('adds up what a format needs', () => {
		expect(needsText([tool('Pandoc', 17e6), tool('Typst', 18e6)])).toBe('needs Pandoc and Typst, 35 MB');
	});

	it('asks with the size, the origin and any caution', () => {
		const { title, message } = downloadQuestion([tool('Program maker', 2e5, 'Antivirus programs may block this.')], 'Windows program', false);
		expect(title).toBe('Download Program maker to convert to Windows program?');
		expect(message).toContain('0.2 MB to download');
		expect(message).toContain('Antivirus programs may block this.');
		expect(message).toContain("CreaCore's releases on GitHub");
		expect(message).not.toContain('without');
		expect(downloadQuestion([tool('Typst', 1e6)], 'PDF', true).message).toContain('possible without it');
	});
});
