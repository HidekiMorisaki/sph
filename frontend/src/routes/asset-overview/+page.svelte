<script lang="ts">
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
	import { onMount } from 'svelte';
	import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import { localeMessages } from '#lib/locale-messages.js';
	import { localization, formatDate } from '#lib/localization.js';
	type Item = { id: number; name: string; count: number };
	type Summary = { asOf: string; scope: 'global' | 'own_branch'; branchId: number | null; total: number; types: Item[]; branches: Item[] };
	let text = $derived(localeMessages[$localization.displayLanguage].assetOverview);
	let data = $state<Summary | null>(null), loading = $state(true), failure = $state<'forbidden' | 'loadFailed' | null>(null), dismissed = $state(false);
	let controller: AbortController | undefined;
	const count = (value: number) => new Intl.NumberFormat($localization.displayLanguage).format(value);
	function link(kind?: 'types' | 'branches', id?: number) {
		const query = new URLSearchParams({ unassigned: 'true' });
		if (kind === 'types' && id !== undefined) query.set('typeIds', String(id));
		if (kind === 'branches' && id !== undefined) query.set('branchId', String(id));
		return `/it-assets?${query}`;
	}
	async function load() {
		controller?.abort();
		const current = new AbortController(); controller = current;
		loading = true; failure = null; dismissed = false; data = null;
		try {
			const response = await fetch('/v1/it-asset-summary', { cache: 'no-store', signal: current.signal });
			if (!response.ok) { failure = response.status === 403 ? 'forbidden' : 'loadFailed'; return; }
			const payload = await response.json();
			if (!current.signal.aborted) data = payload.data;
		} catch { if (!current.signal.aborted) failure = 'loadFailed'; }
		finally { if (!current.signal.aborted) loading = false; }
	}
	onMount(() => { void load(); return () => controller?.abort(); });
</script>

<AssetManagementShell title={text.title}>
	<div class="asset-overview" aria-busy={loading}>
		{#if loading}<LoadingSpinner label={text.loading} />
		{:else if failure}
			{#if !dismissed}<StatusNotice tone="error" message={text[failure]} onDismiss={() => dismissed = true} />{/if}
			{#if failure !== 'forbidden'}<ModalActionButton class="app-primary-action" onclick={load} variant="primary" data-button-scope="button-047ef950b3">{text.retry}</ModalActionButton>{/if}
		{:else if data}
			<section class="summary-card summary-total" aria-labelledby="asset-summary-heading">
				<h2 id="asset-summary-heading">{text.unassigned}</h2>
				<a class="total-count" data-summary-total href={link()} aria-label={text.unassigned + ': ' + count(data.total) + ' · ' + text.openList}>
					{count(data.total)}<span>{data.total === 1 ? text.asset : text.assets}</span>
				</a>
				<div class="scope">
					<strong>{formatDate(data.asOf, $localization)} JST · {data.scope === 'own_branch' ? text.ownBranch : text.allBranches}</strong>
					<p>{text.definition}</p>
				</div>
			</section>
			<div class="summary-groups">
				{#each ['types', 'branches'] as kind}
					{@const key = kind as 'types' | 'branches'}
					<section class="summary-card" aria-labelledby={`asset-summary-${key}`}><h2 id={`asset-summary-${key}`}>{text[key]}</h2>
						{#if !data[key].length}<p class="empty">{text.empty}</p>{:else}<ul>{#each data[key] as item}<li><a data-summary-kind={key} data-summary-id={item.id} href={link(key, item.id)}><span>{item.name}</span>
							<span class="share" aria-hidden="true"><span style:width={(data.total ? item.count / data.total * 100 : 0) + '%'}></span></span>
							<strong>{count(item.count)}</strong></a></li>{/each}</ul>{/if}
					</section>
				{/each}
			</div>
		{/if}
	</div>
</AssetManagementShell>

<style>
	.asset-overview{min-width:0;color:var(--text)}.summary-card{min-width:0;padding:var(--sph-space-24px);background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px)}.summary-card h2{margin:0 0 var(--sph-space-12px);font-size:var(--font-size-section)}.summary-card p{margin:var(--sph-space-8px) 0 0;color:var(--muted);font-size:var(--font-size-support);line-height:var(--sph-leading-1-7);overflow-wrap:anywhere}
	.summary-total{display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);align-items:center;column-gap:var(--sph-space-32px);margin-bottom:var(--sph-space-20px)}
	.summary-total h2{margin-bottom:var(--sph-space-4px)}
	.scope{grid-column:2;grid-row:1/3;border-left:1px solid var(--border);padding-left:var(--sph-space-24px)}
	.scope strong{font-weight:var(--sph-weight-600)}
	.total-count{display:flex;justify-self:start;overflow-wrap:anywhere;gap:var(--sph-space-8px);align-items:baseline;align-self:center;font-size:var(--sph-type-48px);line-height:var(--sph-leading-1-2);font-weight:var(--sph-weight-600);color:color-mix(in srgb,var(--action-primary) 65%,var(--text));text-decoration:none}.total-count span{font-size:var(--font-size-body);font-weight:var(--sph-weight-400)}.total-count:hover{text-decoration:underline}
	.share{height:6px;background:var(--border);border-radius:var(--sph-radius-4px);overflow:hidden}
	.share span{display:block;height:100%;background:var(--action-primary)}
	li strong{text-align:right;font-variant-numeric:tabular-nums}
	@media(max-width:700px){.summary-total{grid-template-columns:minmax(0,1fr)}.scope{grid-column:auto;grid-row:auto;border:0;padding:0;margin-top:var(--sph-space-12px)}}
	.summary-groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--sph-space-20px)}ul{padding:0;margin:0;list-style:none}li a{display:grid;grid-template-columns:minmax(0,1fr) 28% minmax(4ch,max-content);align-items:center;min-height:44px;gap:var(--sph-space-16px);padding:var(--sph-space-10px) var(--sph-space-8px);border-bottom:1px solid var(--border);color:var(--text);font-size:var(--font-size-body);text-decoration:none}li a:hover{background:var(--surface-hover)}li span{min-width:0;overflow-wrap:anywhere}li strong{color:color-mix(in srgb,var(--action-primary) 65%,var(--text));white-space:nowrap}a:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}.empty{padding:var(--sph-space-12px) 0}@media(max-width:900px){.summary-groups{grid-template-columns:minmax(0,1fr)}}@media(max-width:500px){.summary-card{padding:var(--sph-space-16px)}li a{gap:var(--sph-space-8px)}.total-count{font-size:var(--sph-type-40px)}}
</style>
