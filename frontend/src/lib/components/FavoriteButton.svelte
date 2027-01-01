<script lang="ts">
	import { personalNavigation, type Favorite, type MemberView } from '#lib/navigation-preferences.svelte.js';
	import IconActionButton from './IconActionButton.svelte';

	let {item, filterId, memberView, label = '', disabled = false, onRemoved}: {
		item?: Favorite;
		filterId?: number;
		memberView?: MemberView;
		label?: string;
		disabled?: boolean;
		onRemoved?: () => void;
	} = $props();
	const navigation = personalNavigation();
	const ref = $derived(item ?? (navigation.current && {...navigation.current, filterId, memberView}));
	const pressed = $derived(!!ref && navigation.includes(ref));
	const action = $derived((pressed ? navigation.text.remove : navigation.text.add) + (label ? ' · ' + label : ''));
	async function toggle() {
		if (!ref) return;
		const original = ref;
		await navigation.toggle(original,pressed);
		if (item && !navigation.includes(original)) onRemoved?.();
	}
</script>

{#if ref}
	<IconActionButton class="favorite-toggle" aria-pressed={pressed} aria-label={action} title={action}
		disabled={disabled || !navigation.available || navigation.updating || navigation.loading} onclick={toggle}>
		<svg viewBox="0 0 24 24" aria-hidden="true" fill={pressed ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
			<path d="m12 2 3 6.4 7 .9-5.1 5 1.3 7-6.2-3.4-6.2 3.4 1.3-7-5.1-5 7-.9z"/>
		</svg>
	</IconActionButton>
{/if}

<style>
	:global(.favorite-toggle[aria-pressed=true]){color:var(--action-primary-text)}
	@media(any-pointer:coarse){
		:global(.favorite-toggle){width:44px;height:44px}
	}
</style>
