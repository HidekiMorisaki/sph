<script lang="ts">
 import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
 import MasterPageHeader from '#lib/components/MasterPageHeader.svelte';
 import { localization } from '#lib/localization.js';

 const ja = $derived($localization.displayLanguage === 'ja');
 const title = $derived(ja ? 'プレビュー' : 'Preview');
</script>

<AssetManagementShell {title} active="">
 <MasterPageHeader {title} />
 <p>{ja ? 'このページは現在利用できません。' : 'This page is currently unavailable.'}</p>
</AssetManagementShell>

<style>
 p{margin:0;padding:var(--sph-space-20px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-7px);font-size:var(--font-size-body)}
</style>
