<script lang="ts" generics="Item extends { id: number }">
	import { beforeNavigate } from '$app/navigation';
	import { onMount } from 'svelte';
	import { apiData } from '#lib/api.js';
	import { detailRequests, detailRoutes, sameViewer, type DetailRequest, type DetailTarget } from '#lib/global-search.js';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import StatusNotice from './StatusNotice.svelte';

	let { target, userId, showDetail }: {
		target: DetailTarget;
		userId: number | null;
		showDetail: (item: Item, trigger: HTMLElement | null) => void;
	} = $props();
	let pending = $state<DetailRequest | null>(null);
	let failed = $state(false);

	export function cancelPending() { pending = null; failed = false; }
	onMount(() => {
		function receive(event: Event) {
			const request = (event as CustomEvent<DetailRequest>).detail;
			if (request.target === target) {
				failed = false;
				pending = request;
			}
		}
		detailRequests.addEventListener('open', receive);
		return () => detailRequests.removeEventListener('open', receive);
	});
	beforeNavigate(() => { pending = null; });

	$effect(() => {
		const request = pending;
		if (!request || !userId) return;
		if (request.owner !== userId) { pending = null; return; }
		const controller = new AbortController();
		const { signal } = controller;
		async function load({ id, owner }: DetailRequest) {
			try {
				const response = await fetch(detailRoutes[target].endpoint + id, { cache: 'no-store', signal });
				if (!response.ok) throw new Error('Detail unavailable');
				const item = await apiData<Item>(response);
				if (item.id !== id || !await sameViewer(owner, signal) || request !== pending) return;
				showDetail(item, document.querySelector('.command-trigger'));
			} catch {
				if (!signal.aborted && request === pending) failed = true;
			} finally {
				if (!signal.aborted && request === pending) pending = null;
			}
		}
		void load(request);
		return () => controller.abort();
	});
</script>

{#if failed}
	<StatusNotice tone="error" message={localeMessages[$localization.displayLanguage].common.loadFailed} onDismiss={() => failed = false}/>
{/if}
