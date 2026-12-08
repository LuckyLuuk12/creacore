<script lang="ts">
	import '#lib/styles/tokens.css';
	import '#lib/styles/base.css';
	import '#lib/workspace/dockview/vendor/dockview.css';
	import '#lib/workspace/dockview/dockview-theme.css';
	import '#lib/shell/menu.css';

	let { children } = $props();
</script>

{@render children()}
