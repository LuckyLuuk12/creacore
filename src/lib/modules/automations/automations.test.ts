import { describe, expect, it } from 'vitest';
import { nameMatcher, parseAutomation, planRun, writeAutomation, type Automation, type Step } from './automation';
import { fit } from './run';

const make = (steps: Step[], rest: Partial<Automation> = {}): Automation => ({ steps, folder: 'out', originals: 'keep', ...rest });
const files = (...names: string[]) => names.map((n) => ({ path: `/w/${n}`, modified: new Date(2026, 2, 5).getTime() }));
const results = (a: Automation, inputs = files('A.PNG', 'b.jpg', 'c.txt'), taken?: (p: string) => boolean) => planRun(a, inputs, taken).jobs.map((j) => j.to);
const rename = (more: Partial<Extract<Step, { type: 'rename' }>>): Step => ({ type: 'rename', pattern: '{name}', find: '', replace: '', letters: 'keep', start: 1, ...more });

describe('automations', () => {
	it('reads back what it writes and refuses what it does not know', () => {
		const a = make([{ type: 'only', match: '*.png' }, { type: 'resize', width: 100, height: 0 }, { type: 'convert', to: 'webp', quality: 80 }, rename({ pattern: '{n}' })], { originals: 'trash' });
		expect(parseAutomation(writeAutomation(a))).toEqual(a);
		expect(parseAutomation('').steps).toEqual([]);
		expect(() => parseAutomation('{"steps":[{"type":"run"}]}')).toThrow('does not know');
		expect(() => parseAutomation('{}')).toThrow('no steps');
	});

	it('follows the steps in order', () => {
		const a = make([{ type: 'only', match: '*.png, *.jpg' }, { type: 'convert', to: 'webp', quality: 80 }, rename({ pattern: 'pic-{n:2}' })]);
		const plan = planRun(a, files('A.PNG', 'c.txt', 'b.jpg'));
		expect(plan.jobs.map((j) => j.to)).toEqual(['/w/out/pic-01.webp', '/w/out/pic-02.webp']);
		expect(plan.skipped).toEqual(['/w/c.txt']);
		// After the conversion the name ends differently.
		expect(results(make([{ type: 'convert', to: 'webp', quality: 80 }, { type: 'only', match: '*.webp' }]), files('a.png'))).toEqual(['/w/out/a.webp']);
	});

	it('never writes over a file', () => {
		const same = make([rename({ pattern: 'x' })]);
		expect(results(same, files('a.png', 'b.png'))).toEqual(['/w/out/x.png', '/w/out/x 2.png']);
		expect(results(same, files('a.png'), (p) => p === '/w/out/x.png')).toEqual(['/w/out/x 2.png']);
		expect(results(make([], { folder: '' }), files('a.png'), (p) => p === '/w/a.png')).toEqual(['/w/a 2.png']);
		expect(results(make([], { folder: '', originals: 'trash' }), files('a.png'), (p) => p === '/w/a.png')).toEqual(['/w/a.png']);
	});

	it('sorts into folders', () => {
		expect(results(make([], { folder: '../{type}/{year}-{month}' }), files('A.PNG'))).toEqual(['/png/2026-03/A.PNG']);
		expect(results(make([], { folder: '/other/{folder}' }), files('a.png'))).toEqual(['/other/w/a.png']);
	});

	it('says what cannot be done', () => {
		const resize: Step = { type: 'resize', width: 10, height: 10 };
		expect(planRun(make([resize]), files('a.txt')).jobs[0]!.error).toContain('Only pictures');
		expect(planRun(make([resize]), files('a.gif')).jobs[0]!.error).toContain('Convert');
		expect(planRun(make([resize, { type: 'convert', to: 'png', quality: 90 }]), files('a.gif')).jobs[0]!.error).toBeUndefined();
		expect(planRun(make([rename({ pattern: 'a:b' })]), files('a.gif')).jobs[0]!.error).toBeTruthy();
	});

	it('matches names and fits sizes', () => {
		expect(['a.PNG', 'a.png.txt', 'photo1.jpg', 'photo12.jpg'].filter(nameMatcher('*.png, photo?.jpg'))).toEqual(['a.PNG', 'photo1.jpg']);
		expect(fit(4000, 2000, { width: 1000, height: 1000 })).toEqual({ width: 1000, height: 500 });
		expect(fit(100, 50, { width: 1000, height: 0 })).toEqual({ width: 100, height: 50 });
	});
});
