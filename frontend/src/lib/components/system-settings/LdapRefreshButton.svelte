<script lang="ts">
    import IconActionButton from '#lib/components/IconActionButton.svelte';

    let { label, disabled, onclick }: { label: string; disabled: boolean; onclick: () => void } = $props();
</script>

<IconActionButton type="button" size="small" title={label} aria-label={label} {disabled} {onclick}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M20 9a8 8 0 1 0 .45 5.5M20 4v5h-5"/>
    </svg>
</IconActionButton>
