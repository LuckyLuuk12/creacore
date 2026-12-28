<script lang="ts">
	/** The picture used in several previews: hills, a sun and a fox-coloured balloon. */
	let { sky = true, land = true, thing = true, size = '100%', at = 0 }: { sky?: boolean; land?: boolean; thing?: boolean; size?: string; at?: number } = $props();
	const id = $props.id();
</script>

<svg viewBox="0 0 320 200" width={size} height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
	<defs>
		<linearGradient id="{id}-s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a7fd6" /><stop offset="1" stop-color="#f5b98a" /></linearGradient>
	</defs>
	{#if sky}
		<rect width="320" height="200" fill="url(#{id}-s)" />
		<circle cx="238" cy="112" r="22" fill="#ffe3a3" />
	{/if}
	{#if land}
		<path d="M0 150 Q70 95 150 140 T320 120 V200 H0Z" fill="#40669b" />
		<path d="M0 172 Q90 130 190 168 T320 160 V200 H0Z" fill="#2c4a5e" />
	{/if}
	{#if thing}
		<g transform="translate({at} 0)">
			<path d="M118 78 L112 104 H128 L122 78Z" fill="none" stroke="#5b3a29" stroke-width="1.5" />
			<circle cx="120" cy="56" r="30" fill="#e2558f" />
			<path d="M120 26 a30 30 0 0 1 0 60 a14 30 0 0 0 0 -60" fill="#ffb35c" />
			<rect x="112" y="102" width="16" height="11" rx="2" fill="#7a4b32" />
		</g>
	{/if}
</svg>
