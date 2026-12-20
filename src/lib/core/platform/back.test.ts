import { describe, expect, it } from 'vitest';
import { BackPriority, goBack, onBack } from './back';

describe('back handlers', () => {
	it('runs the highest priority first, then the latest registered', () => {
		const calls: string[] = [];
		const a = onBack(() => (calls.push('view a'), false));
		const b = onBack(() => (calls.push('view b'), true));
		const w = onBack(() => (calls.push('workbench'), false), BackPriority.workbench);
		expect(goBack()).toBe(true);
		expect(calls).toEqual(['workbench', 'view b']);
		a();
		b();
		w();
	});

	it('reports false when nothing takes the press', () => {
		const off = onBack(() => false);
		expect(goBack()).toBe(false);
		off();
		expect(goBack()).toBe(false);
	});
});
