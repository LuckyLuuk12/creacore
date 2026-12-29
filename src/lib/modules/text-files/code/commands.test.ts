import { describe, expect, it } from 'vitest';
import { importSourceOf } from './commands';

describe('importSourceOf', () => {
	const text = "import { describe, expect } from 'vitest';\nimport { capitalize, formatBytes as fb } from '../lib/format';\nimport Default from './default.js';\nimport type { Shape } from './types';\n";
	it('finds named, aliased, default and type imports', () => {
		expect(importSourceOf(text, 'capitalize')).toBe('../lib/format');
		expect(importSourceOf(text, 'fb')).toBe('../lib/format');
		expect(importSourceOf(text, 'Default')).toBe('./default.js');
		expect(importSourceOf(text, 'Shape')).toBe('./types');
		expect(importSourceOf(text, 'missing')).toBeUndefined();
	});
});

it('takes a name as it is written', () => {
	expect(importSourceOf("import { $a } from './x'", '$a')).toBe('./x');
	expect(importSourceOf("import { ab } from './x'", 'a.')).toBeUndefined();
	expect(importSourceOf("import { ab } from './x'", '(')).toBeUndefined();
});
