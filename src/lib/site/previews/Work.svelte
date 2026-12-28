<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import FileText from '@lucide/svelte/icons/file-text';

	let { id }: { id: string } = $props();

	// data
	let data = $state({ name: 'balloon', seats: 4, ready: true });
	let folded = $state(false);

	// tables
	let rows = $state([
		{ town: 'Utrecht', flights: 12 },
		{ town: 'Breda', flights: 7 },
		{ town: 'Zwolle', flights: 18 },
		{ town: 'Arnhem', flights: 4 }
	]);
	let sort = $state<{ by: 'town' | 'flights'; down: boolean }>({ by: 'flights', down: true });
	const sorted = $derived([...rows].sort((a, b) => (sort.by === 'town' ? a.town.localeCompare(b.town) : a.flights - b.flights) * (sort.down ? -1 : 1)));
	const most = $derived(Math.max(1, ...rows.map((r) => r.flights || 0)));

	// hex
	const BYTES = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 64, 0, 0, 0, 200, 8, 6, 0, 0, 0, 66, 97, 108, 108, 111, 111, 110, 33, 0, 255, 127];
	let byte = $state(18);
	const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
	const char = (n: number) => (n > 31 && n < 127 ? String.fromCharCode(n) : '.');

	// logs
	const LOG = [
		['INFO', '10:02:11', 'Balloon filled'],
		['DEBUG', '10:02:14', 'burner=on height=0'],
		['INFO', '10:03:40', 'Leaving the ground'],
		['WARN', '10:09:02', 'Wind is getting stronger'],
		['ERROR', '10:09:30', 'Lost the map'],
		['DEBUG', '10:10:00', 'burner=off height=310'],
		['INFO', '10:31:18', 'Landed in a field']
	] as const;
	let levels = $state({ DEBUG: false, INFO: true, WARN: true, ERROR: true });
	let word = $state('');
	const lines = $derived(LOG.filter(([l, , t]) => levels[l] && t.toLowerCase().includes(word.toLowerCase())));

	// code
	const TOKENS: Record<string, [string, string]> = {
		fly: ['function fly(height: number): string', 'Lets the balloon rise to a height in metres.'],
		height: ['(parameter) height: number', 'How high to go.'],
		Balloon: ['class Balloon', 'A balloon with a basket.'],
		log: ['method Console.log(...data: any[]): void', 'Prints to the console.']
	};
	let token = $state('fly');

	// git
	let changes = $state([
		{ file: 'main.ts', mark: 'M', on: true },
		{ file: 'ideas.md', mark: 'M', on: false },
		{ file: 'balloon.png', mark: 'A', on: false }
	]);
	let message = $state('');
	let commits = $state(['Add the basket', 'First version']);
	const staged = $derived(changes.filter((c) => c.on));

	// terminal
	const SHELL: Record<string, string> = { ls: 'balloon.png  ideas.md  main.ts', 'git status': 'On branch main\n  modified: main.ts', 'bun run test': '✓ 12 tests passed', help: 'Any program of your computer runs here.' };
	let output = $state<string[]>([]);

	// scripts
	let running = $state('');
	const SCRIPTS = [['dev', 'vite'], ['build', 'vite build'], ['test', 'vitest'], ['cargo run', 'Cargo.toml']] as const;

	// snippets
	const SNIPPETS: Record<string, string> = { for: 'for (const item of items) {\n\t\n}', fn: 'function name() {\n\t\n}', log: 'console.log(value);' };
	let typed = $state('');
	const last = $derived(/(\w+)$/.exec(typed)?.[1] ?? '');
	const offers = $derived(last ? Object.keys(SNIPPETS).filter((s) => s.startsWith(last)) : []);

	// templates
	const TEMPLATES: Record<string, string[]> = {
		Website: ['index.html', 'src/main.ts', 'src/style.css', 'package.json'],
		'Desktop app': ['src/App.svelte', 'src-tauri/tauri.conf.json', 'src-tauri/src/main.rs', 'package.json'],
		'Minecraft plugin': ['build.gradle.kts', 'src/main/java/Main.java', 'src/main/resources/plugin.yml']
	};
	let template = $state('Website');
	let project = $state('balloon-club');
	let license = $state(true);

	// notebooks
	let count = $state(6);
	let answer = $state<number[]>([]);

	// api
	const REQUESTS = { 'GET /balloons': [200, '[\n  { "id": 1, "color": "red" },\n  { "id": 2, "color": "blue" }\n]'], 'POST /balloons': [201, '{ "id": 3, "color": "green" }'], 'GET /balloons/99': [404, '{ "error": "No such balloon" }'] } as const;
	let request = $state<keyof typeof REQUESTS>('GET /balloons');
	let sent = $state(false);

	// extensions
	let installed = $state<string[]>([]);
	const EXTENSIONS = [['Night Theme', 'Colours for code'], ['Balloon Language', 'Highlighting and suggestions'], ['Spell Check', 'Marks wrong words']] as const;
	const has = (n: string) => installed.includes(n);
</script>

{#if id === 'data'}
	<pre class="fill pad"><span class="dim"># kept as it is{'\n'}</span>name: "{data.name}"{'\n'}options:{'\n'}  seats: {data.seats ?? 0}{'\n'}  ready: {data.ready}</pre>
	<div class="col pad gap tree">
		<label>name <input bind:value={data.name} /></label>
		<button type="button" class="plain" onclick={() => (folded = !folded)}>{folded ? '▸' : '▾'} options</button>
		{#if !folded}<label class="in">seats <input type="number" bind:value={data.seats} /></label><label class="in">ready <input type="checkbox" bind:checked={data.ready} /></label>{/if}
	</div>
{:else if id === 'tables'}
	<div class="col pad">
		<table><thead><tr>{#each ['town', 'flights'] as const as c (c)}<th><button type="button" class="plain" onclick={() => (sort = { by: c, down: sort.by === c ? !sort.down : false })}>{c}{sort.by === c ? (sort.down ? ' ↓' : ' ↑') : ''}</button></th>{/each}</tr></thead>
			<tbody>{#each sorted as r (r)}<tr><td>{r.town}</td><td><input type="number" min="0" bind:value={r.flights} aria-label="Flights of {r.town}" /></td></tr>{/each}</tbody></table>
	</div>
	<div class="col pad chart" role="img" aria-label="Chart of the flights">{#each sorted as r (r)}<div><span class="small">{r.town}</span><i style="width: {((r.flights || 0) / most) * 100}%"></i></div>{/each}</div>
{:else if id === 'hex'}
	<div class="fill pad bytes">{#each BYTES as b, i (i)}<button type="button" class="plain mono" class:on={byte === i} onclick={() => (byte = i)}>{hex(b)}</button>{#if i % 8 === 7}<span class="mono dim">{BYTES.slice(i - 7, i + 1).map(char).join('')}</span>{/if}{/each}</div>
	<div class="side right mono col gap"><span class="dim">At {byte}</span><span>Number {BYTES[byte]}</span><span>Letter {char(BYTES[byte]!)}</span><span>Bits {BYTES[byte]!.toString(2).padStart(8, '0')}</span><span>16 bit {(BYTES[byte]! << 8) | (BYTES[byte + 1] ?? 0)}</span></div>
{:else if id === 'logs'}
	<div class="col">
		<div class="bar">{#each Object.keys(levels) as (keyof typeof levels)[] as l (l)}<button type="button" class:on={levels[l]} onclick={() => (levels[l] = !levels[l])}>{l}</button>{/each}<input class="grow find" bind:value={word} placeholder="Find" aria-label="Find" /></div>
		<pre class="pad">{#each lines as [l, t, m] (t)}<div class={l}><span class="dim">{t}</span> {l.padEnd(5)} {m}</div>{:else}<span class="dim">No lines</span>{/each}</pre>
	</div>
{:else if id === 'code'}
	{#snippet t(name: string, cls: string)}<button type="button" class="tok {cls}" class:cur={token === name} onpointerenter={() => (token = name)} onclick={() => (token = name)}>{name}</button>{/snippet}
	<div class="col">
		<pre class="pad fill"><span class="k">class</span> {@render t('Balloon', 'c')} {'{'}
  {@render t('fly', 'f')}({@render t('height', 'p')}: <span class="c">number</span>) {'{'}
    console.{@render t('log', 'f')}({@render t('height', 'p')});
    <span class="k">return</span> <span class="s">'up we go'</span>;
  {'}'}
{'}'}</pre>
		<div class="hover box pad"><div class="mono">{TOKENS[token]![0]}</div><div class="dim small">{TOKENS[token]![1]}</div></div>
	</div>
{:else if id === 'git'}
	<div class="col pad gap">
		{#each changes as c (c.file)}<label><input type="checkbox" bind:checked={c.on} />{c.file}<span class="grow {c.mark === 'M' ? 'amber' : 'green'}">{c.mark}</span></label>{:else}<span class="dim">No changes</span>{/each}
		<input bind:value={message} placeholder="What did you change?" aria-label="Commit message" />
		<button
			type="button"
			class="main"
			disabled={!staged.length || !message.trim()}
			onclick={() => {
				commits.unshift(message.trim());
				changes = changes.filter((c) => !c.on);
				message = '';
			}}>Commit {staged.length || ''}</button
		>
	</div>
	<div class="side right wide"><div class="dim small">Branch main</div>{#each commits as c, i (commits.length - i)}<div class="commit">{c}</div>{/each}</div>
{:else if id === 'terminal'}
	<div class="col">
		<div class="bar">{#each Object.keys(SHELL) as c (c)}<button type="button" class="mono" onclick={() => (output = [...output, `> ${c}`, SHELL[c]!].slice(-8))}>{c}</button>{/each}<button type="button" class="grow" onclick={() => (output = [])}>Clear</button></div>
		<pre class="pad fill black">{#each output as o, i (i)}<div class:dim={o.startsWith('> ')}>{o}</div>{/each}<span>~/balloon &gt; <b class="cursor"></b></span></pre>
	</div>
{:else if id === 'scripts'}
	<div class="side list">{#each SCRIPTS as [s, what] (s)}<button type="button" class:on={running === s} onclick={() => (running = s)}><Play size={14} />{s}<span class="grow dim small">{what}</span></button>{/each}</div>
	<pre class="fill pad black">{running ? `> ${running}\n\n${{ dev: 'Ready on http://localhost:5173', build: 'Built in 1.2 s', test: '✓ 12 tests passed', 'cargo run': 'Finished. Hello, balloon!' }[running]}` : 'Terminal'}</pre>
{:else if id === 'snippets'}
	<div class="col pad gap">
		<textarea class="fill" rows="7" bind:value={typed} aria-label="Code" placeholder="Type here" spellcheck="false"></textarea>
		<div class="box list" class:none={!offers.length}>{#each offers as o (o)}<button type="button" onclick={() => (typed = typed.slice(0, -last.length) + SNIPPETS[o] + '\n')}><b>{o}</b><span class="dim mono small">{SNIPPETS[o]!.split('\n')[0]}</span></button>{:else}<span class="dim small pad">Suggestions show here</span>{/each}</div>
	</div>
{:else if id === 'templates'}
	<div class="col pad gap">
		<label>Kind <select bind:value={template}>{#each Object.keys(TEMPLATES) as k (k)}<option>{k}</option>{/each}</select></label>
		<label>Name <input bind:value={project} /></label>
		<label><input type="checkbox" bind:checked={license} />Add a README</label>
	</div>
	<div class="col pad mono files"><b>{project || 'project'}/</b>{#each [...TEMPLATES[template]!, ...(license ? ['README.md'] : [])] as f (f)}<span><FileText size={13} /> {f}</span>{/each}</div>
{:else if id === 'notebooks'}
	<div class="col pad gap">
		<div><strong>Squares</strong><div class="dim small">A cell with text, then a cell with code.</div></div>
		<div class="box pad cell"><button type="button" class="main" aria-label="Run the cell" onclick={() => (answer = Array.from({ length: Math.max(1, Math.min(12, count || 1)) }, (_, i) => (i + 1) ** 2))}><Play size={14} /></button><div class="mono">n = <input type="number" min="1" max="12" bind:value={count} aria-label="n" /><br />plot([x**2 for x in range(1, n + 1)])</div></div>
		{#if answer.length}<div class="plot" role="img" aria-label="Chart of the squares">{#each answer as a, i (i)}<i title={String(a)} style="height: {(a / answer.at(-1)!) * 100}%"></i>{/each}</div>{/if}
	</div>
{:else if id === 'api'}
	<div class="col pad gap">
		{#each Object.keys(REQUESTS) as r (r)}<button type="button" class="mono" class:on={request === r} onclick={() => ((request = r as keyof typeof REQUESTS), (sent = false))}>{r}</button>{/each}
		<button type="button" class="main" onclick={() => (sent = true)}>Send</button>
	</div>
	<div class="col pad black">{#if sent}<div><span class={REQUESTS[request][0] < 300 ? 'green' : 'red'}>{REQUESTS[request][0]}</span> <span class="dim small">84 ms</span></div><pre>{REQUESTS[request][1]}</pre>{:else}<span class="dim">The answer shows here</span>{/if}</div>
{:else if id === 'extensions'}
	<div class="col pad gap">{#each EXTENSIONS as [n, d] (n)}<div class="box pad row"><div><strong>{n}</strong><div class="dim small">{d}</div></div><button type="button" class="grow" class:main={!has(n)} onclick={() => (installed = has(n) ? installed.filter((x) => x !== n) : [...installed, n])}>{has(n) ? 'Remove' : 'Install'}</button></div>{/each}</div>
	<pre class="col pad demo" class:night={has('Night Theme')} class:lang={has('Balloon Language')}><span><i class="k">rise</i> <i class="s">"red"</i> <i class="c">to</i> 300</span><span><i class="k">drift</i> <i class:wrong={has('Spell Check')}>estward</i></span><span><i class="k">land</i> <i class="s">"field"</i></span></pre>
{/if}

<style>
	.gap {
		gap: 10px;
	}
	.tree {
		border-left: 1px solid var(--pv-line);
	}
	.tree input:not([type='checkbox']) {
		flex: 1;
	}
	.in {
		padding-left: 24px;
	}
	td input {
		width: 80px;
	}
	.chart {
		justify-content: center;
		gap: 12px;
	}
	.chart i {
		display: block;
		height: 18px;
		border-radius: 0 4px 4px 0;
		background: var(--pv-accent);
		transition: width 0.2s;
	}
	.bytes {
		display: grid;
		grid-template-columns: repeat(8, auto) 1fr;
		gap: 2px;
		align-content: start;
		align-items: center;
	}
	.bytes button {
		justify-content: center;
		padding: 2px 4px;
	}
	.bytes span {
		padding-left: 8px;
	}
	.side.col {
		flex: none;
	}
	.side.wide {
		width: 40%;
	}
	.find {
		width: 130px;
	}
	.WARN {
		color: var(--pv-amber);
	}
	.ERROR,
	.red {
		color: var(--pv-red);
	}
	.DEBUG {
		color: var(--pv-dim);
	}
	.green {
		color: var(--pv-green);
	}
	.amber {
		color: var(--pv-amber);
	}
	.k {
		color: #c792ea;
	}
	.s {
		color: #9ece6a;
	}
	.c {
		color: #e5c07b;
	}
	.f {
		color: #61afef;
	}
	.p {
		color: #e59a9f;
	}
	.tok {
		display: inline;
		min-height: 0;
		padding: 0 2px;
		border: 0;
		border-radius: 3px;
		background: none;
		font: inherit;
	}
	.tok.c {
		color: #e5c07b;
	}
	.tok.f {
		color: #61afef;
	}
	.tok.p {
		color: #e59a9f;
	}
	.tok.cur {
		background: rgba(76, 141, 255, 0.3);
	}
	.hover {
		margin: 0 14px 14px;
		padding: 10px 14px;
	}
	.commit {
		position: relative;
		margin-left: 6px;
		padding: 6px 0 6px 16px;
		border-left: 2px solid var(--pv-violet);
		overflow-wrap: anywhere;
	}
	.commit::before {
		content: '';
		position: absolute;
		left: -6px;
		top: 11px;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--pv-violet);
	}
	.black {
		background: #101114;
	}
	.cursor {
		display: inline-block;
		width: 8px;
		height: 15px;
		vertical-align: -2px;
		background: var(--pv-fg);
	}
	.none {
		opacity: 0.6;
	}
	.box.list {
		min-height: 60px;
	}
	.files {
		gap: 6px;
		border-left: 1px solid var(--pv-line);
		overflow-wrap: anywhere;
	}
	.cell {
		display: flex;
		gap: 12px;
		align-items: flex-start;
	}
	.cell input {
		width: 64px;
	}
	.plot {
		display: flex;
		align-items: flex-end;
		gap: 4px;
		height: 90px;
	}
	.plot i {
		flex: 1;
		max-width: 40px;
		border-radius: 4px 4px 0 0;
		background: var(--pv-accent);
	}
	.demo {
		gap: 4px;
		border-left: 1px solid var(--pv-line);
	}
	.demo i {
		font-style: normal;
	}
	.demo:not(.lang) i {
		color: inherit;
	}
	.demo.night {
		background: #0b1030;
	}
	.wrong {
		text-decoration: underline wavy var(--pv-red);
	}
</style>
