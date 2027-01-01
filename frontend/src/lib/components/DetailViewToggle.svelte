<script lang="ts">
	import type { ListDetail } from '#lib/list-detail.svelte.js';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import IconActionButton from './IconActionButton.svelte';

	let { view }: { view: ListDetail } = $props();
	let label = $derived(localeMessages[$localization.displayLanguage].common.sideDetail);
</script>

{#if view.wide}
	<IconActionButton data-detail-toggle aria-label={label} title={label} aria-pressed={view.side}
		onclick={() => view.preferred = !view.preferred}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
			<rect x="2.5" y="4" width="19" height="16" rx="2"/>
			<path d="M13 4v16M6 9h4m-4 4h4" stroke-linecap="round"/>
			{#if view.side}<path fill="currentColor" stroke="none" d="M13 5h7.5v14H13z"/>{/if}
		</svg>
	</IconActionButton>
{/if}

<style>
	:global(.app-icon-action[data-detail-toggle][aria-pressed=true]){background:var(--action-primary);color:var(--sph-color-on-emphasis)}
	@media(any-pointer:coarse){:global(.app-icon-action[data-detail-toggle]){min-width:44px;min-height:44px}}
</style>
