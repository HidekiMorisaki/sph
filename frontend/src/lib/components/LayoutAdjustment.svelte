<script lang="ts" module>
	export type Dimension = { label: string; value: number; min: number; max: number; step?: number };
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import ActionButton from './ActionButton.svelte';
	import IconActionButton from './IconActionButton.svelte';

	let { label, icon, read, apply, reset, resetLabel, disabled = false }: {
		label: string;
		icon?: 'move' | 'width';
		read: () => Dimension[];
		apply: (values: number[]) => string | void;
		reset?: () => void;
		resetLabel?: string;
		disabled?: boolean;
	} = $props();
	const id = $props.id();
	let ja = $derived($localization.displayLanguage === 'ja');
	let trigger = $state<HTMLButtonElement>();
	let panel: HTMLDivElement;
	let expanded = $state(false);
	let fields = $state<Dimension[]>([]);
	let error = $state('');
	let invalid = $state(-1);
	let triggerProps = $derived({
		'aria-controls': id, 'aria-haspopup': 'dialog' as const, 'aria-expanded': expanded,
		disabled, onclick: toggle
	});

	async function toggle() {
		if (panel.matches(':popover-open')) return close();
		fields = read();
		error = '';
		invalid = -1;
		await tick();
		if (!trigger?.isConnected || !fields.length) return;
		panel.showPopover();
		const anchor = trigger.getBoundingClientRect();
		const above = anchor.top - panel.offsetHeight - 6;
		const y = anchor.bottom + panel.offsetHeight + 14 <= innerHeight ? anchor.bottom + 6 : above;
		panel.style.left = Math.max(8, Math.min(anchor.left, innerWidth - panel.offsetWidth - 8)) + 'px';
		panel.style.top = Math.max(8, y) + 'px';
		panel.scrollTop = 0;
		panel.focus({ preventScroll: true });
	}
	function close() {
		panel.hidePopover();
		trigger?.focus({ preventScroll: true });
	}
	function adjust(field: Dimension, direction: number) {
		const current = Number.isFinite(field.value) ? field.value : field.min;
		field.value = Math.min(field.max, Math.max(field.min, current + direction * (field.step ?? 1)));
	}
	function confirm() {
		if (disabled) return;
		invalid = fields.findIndex(f => !Number.isInteger(f.value) || f.value < f.min || f.value > f.max);
		if (invalid !== -1) {
			const f = fields[invalid];
			error = ja ? `${f.label} は ${f.min}〜${f.max} の整数で入力してください。` :
				`Enter a whole number from ${f.min} to ${f.max} for ${f.label}.`;
			panel.querySelectorAll('input')[invalid].focus();
			return;
		}
		error = apply(fields.map(f => f.value)) ?? '';
		if (!error) close();
	}
	$effect(() => {
		if (!expanded) return;
		function fit() {
			const rect = panel.getBoundingClientRect();
			if (rect.bottom > innerHeight - 8) panel.style.top = Math.max(8, innerHeight - rect.height - 8) + 'px';
			if (rect.right > innerWidth - 8) panel.style.left = Math.max(8, innerWidth - rect.width - 8) + 'px';
		}
		const observer = new ResizeObserver(fit);
		observer.observe(panel);
		window.addEventListener('resize', fit);
		return () => { observer.disconnect(); window.removeEventListener('resize', fit); };
	});
	function keydown(event: KeyboardEvent) {
		if (event.key === 'Tab') {
			// Keep focus in the adjustment dialog until it is applied or dismissed.
			const stops = panel.querySelectorAll<HTMLElement>('button:enabled,input:enabled');
			const first = stops[0], last = stops[stops.length - 1];
			if (event.shiftKey ? event.target === first || event.target === panel : event.target === last) {
				event.preventDefault();
				(event.shiftKey ? last : first).focus();
			}
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			close();
		} else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
			event.preventDefault();
			event.stopPropagation();
			confirm();
		}
	}
</script>

{#if icon}
	<IconActionButton bind:element={trigger} {...triggerProps} class="adjust-layout" aria-label={label} title={label}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
			{#if icon === 'move'}
				<path d="M3 12h18M6 9l-3 3 3 3m12-6 3 3-3 3M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3"/>
			{:else}
				<path d="M3 4v16M21 4v16M6 12h12M9 9l-3 3 3 3M15 9l3 3-3 3"/>
			{/if}
		</svg>
	</IconActionButton>
{:else}
	<ActionButton bind:element={trigger} {...triggerProps}>{label}</ActionButton>
{/if}
<div bind:this={panel} {id} popover="auto" role="dialog" tabindex="-1" aria-label={label}
	class="layout-adjustment" data-modal-drag-ignore
	ontoggle={() => expanded = panel.matches(':popover-open')} onkeydown={keydown}
	onfocusout={e => { if (e.relatedTarget instanceof Node && e.relatedTarget !== trigger && !panel.contains(e.relatedTarget)) panel.hidePopover(); }}>
	<strong>{label}</strong>
	{#each fields as field, index}
		<div class="dimension">
			<label for={id + '-' + index}>{field.label}</label>
			<ActionButton size="touch" aria-label={ja ? field.label + ' を減らす' : 'Decrease ' + field.label}
				disabled={field.value <= field.min} onclick={() => adjust(field, -1)}>−</ActionButton>
			<input id={id + '-' + index} type="number" inputmode="numeric" min={field.min} max={field.max} bind:value={field.value}
				aria-invalid={invalid === index} aria-describedby={invalid === index ? id + '-error' : undefined}/>
			<ActionButton size="touch" aria-label={ja ? field.label + ' を増やす' : 'Increase ' + field.label}
				disabled={field.value >= field.max} onclick={() => adjust(field, 1)}>＋</ActionButton>
		</div>
	{/each}
	{#if error}<span id={id + '-error'} role="alert">{error}</span>{/if}
	{#if reset}<ActionButton size="touch" onclick={() => { reset?.(); close(); }}>{resetLabel}</ActionButton>{/if}
	<div class="actions">
		<ActionButton size="touch" onclick={close}>{localeMessages[$localization.displayLanguage].common.cancel}</ActionButton>
		<ActionButton size="touch" variant="primary" {disabled} onclick={confirm}>{ja ? '適用' : 'Apply'}</ActionButton>
	</div>
</div>

<style>
	.layout-adjustment{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(280px,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;overscroll-behavior:contain;padding:var(--sph-space-12px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--sph-shadow-popover);font:inherit;font-size:var(--font-size-body);font-weight:var(--sph-weight-400);text-align:left;cursor:auto;user-select:text;overflow-wrap:anywhere}
	.layout-adjustment:popover-open{display:grid;gap:var(--sph-space-12px)}
	.dimension{display:grid;gap:var(--sph-space-4px) var(--sph-space-8px);grid-template-columns:44px minmax(0,1fr) 44px}
	.dimension label{grid-column:1/-1;font-size:var(--font-size-support)}
	.dimension input{width:100%;height:44px;min-width:0;box-sizing:border-box;text-align:center;font:inherit;background:var(--surface);color:var(--text);border:1px solid var(--muted);border-radius:var(--sph-radius-4px)}
	.layout-adjustment :global(button.app-modal-action){justify-self:stretch;min-width:44px}
	.actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--sph-space-8px)}
	@media(any-pointer:coarse),(max-width:700px){:global(.app-icon-action.adjust-layout){width:44px;height:44px}}
</style>
