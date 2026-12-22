import { expect, it } from 'vitest';
import { argument, parseScripts, runnerOf } from './scripts';

const commands = (file: string, text: string, files?: string[]) => parseScripts(file, text, files).map((s) => s.command);

it('reads package.json with the right package manager', () => {
	const text = JSON.stringify({ packageManager: 'bun@1.5.0', scripts: { dev: 'vite', 'build:web': 'x', 'two words': 'y', 'a; rm -rf /': 'z', "it's": 'q', '$(x)': 'w', '-x': 'v' } });
	expect(commands('package.json', text)).toEqual(['bun run dev', 'bun run build:web', "bun run 'two words'", "bun run 'a; rm -rf /'"]);
	expect(runnerOf(undefined, ['pnpm-lock.yaml'])).toBe('pnpm');
	expect(runnerOf(undefined, [])).toBe('npm');
	expect(parseScripts('package.json', '{}')).toEqual([]);
	for (const bad of ['a`b', 'x\u2019; calc; \u2018', 'a\u202eb', 'a\u0000b', 'a\nb']) expect(argument(bad)).toBeUndefined();
	expect(argument('build all (prod)')).toBe("'build all (prod)'");
});

it('reads other project files', () => {
	expect(commands('deno.json', '{ // tasks\n"tasks": {"start": "deno run x.ts",}, }')).toEqual(['deno task start']);
	expect(commands('composer.json', '{"scripts":{"test":["a","b"]}}')).toEqual(['composer run-script test']);
	expect(commands('Cargo.toml', '[package]')).not.toContain('cargo run');
	expect(commands('Cargo.toml', '[package]', ['main.rs'])).toContain('cargo run');
	expect(commands('Makefile', 'CC := gcc\nA = b\n.PHONY: all\nall: main.o\n\tgcc: x\nclean:\n%.o: %.c\n')).toEqual(['make all', 'make clean']);
	expect(commands('justfile', 'x := "1"\nbuild: dep\n  echo\n_hidden:\ndeploy target:\ntest mode="fast":\n')).toEqual(['just build', 'just test']);
});
