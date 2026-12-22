import { describe, expect, it } from 'vitest';
import { outcome, sendError } from './send';

const result = { accepted: true, sent: 0, already: 0, failed: [] as string[], cancelled: false };

describe('sending files', () => {
	it('says how it went', () => {
		expect(outcome({ ...result, accepted: false }, 'PC').title).toBe('"PC" did not accept the files');
		expect(outcome({ ...result, sent: 1 }, 'PC').title).toBe('1 file sent to "PC"');
		expect(outcome({ ...result, already: 4 }, 'PC').title).toBe('"PC" has all of them already');
		expect(outcome({ ...result, sent: 2, failed: ['a'] }, 'PC').severity).toBe('warning');
		expect(outcome({ ...result, sent: 2, cancelled: true }, 'PC').title).toBe('Stopped after 2 files');
	});

	it('explains an older version on the other side', () => {
		expect(sendError(new Error('unknown request: send.offer'), 'PC')).toContain('too old');
		expect(sendError({ message: 'the device disconnected' }, 'PC')).toBe('the device disconnected');
	});
});
