<script lang="ts">
	import { localeMessages } from '#lib/locale-messages.js';
	import { localization } from '#lib/localization.js';
	let { label, exporting = false, disabled = false, onExport }: { label?: string; exporting?: boolean; disabled?: boolean; onExport: () => void } = $props();
	let text = $derived(localeMessages[$localization.displayLanguage].common);
</script>

<button class="export-button" type="button" disabled={exporting || disabled} aria-busy={exporting} onclick={onExport}>{exporting ? text.exporting : label ?? text.exportCsv}</button>

<style>
	.export-button{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 var(--sph-space-12px);background:var(--surface)!important;color:var(--text-secondary)!important;border:1px solid var(--border);border-radius:var(--sph-radius-4px);box-shadow:var(--shadow);font-size:var(--font-size-body);font-weight:var(--sph-weight-500);line-height:var(--sph-leading-1);transition:background 120ms,border-color 120ms,color 120ms,box-shadow 120ms;white-space:nowrap;cursor:pointer}.export-button:hover:not(:disabled){background:var(--surface-hover,var(--surface-secondary))!important;color:var(--text)!important}.export-button:disabled{cursor:not-allowed;opacity:.5}.export-button:focus{outline:none}.export-button:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}@media(max-width:700px){.export-button{width:100%}}

 @media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.export-button{display:none}}
</style>
