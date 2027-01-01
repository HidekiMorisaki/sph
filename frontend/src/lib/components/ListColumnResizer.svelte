<script lang="ts">
	import {tick, type Snippet} from 'svelte';
	import DragHandleIcon from './DragHandleIcon.svelte';
	import {minColumnWidth as min, maxColumnWidth as max, type ListPreferences} from '#lib/list-preferences.svelte.js';
	import {localization} from '#lib/localization.js';

	let {settings, id, label, heading}: {settings: ListPreferences; id: string; label: string; heading: Snippet} = $props();
	let measured = $state(0);
	let drag = $state.raw<{pointer: number; x: number; width: number; before: ListPreferences['widthDraft']} | null>(null);
	let blocked = $derived(settings.busy || Boolean(settings.issue));
	let ja = $derived($localization.displayLanguage === 'ja');
	const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
	let width = $derived(clamp(measured));

	function change(value?: number) {
		if (blocked || !settings.data) return;
		const widths = {...(settings.widthDraft ?? settings.data.widths)};
		if (value === undefined) delete widths[id];
		else widths[id] = clamp(value);
		settings.widthDraft = widths;
	}
	function begin(event: PointerEvent) {
		if (blocked || event.button !== 0 || !event.isPrimary) return;
		event.preventDefault();
		const handle = event.currentTarget as HTMLElement;
		handle.focus({preventScroll: true});
		handle.setPointerCapture(event.pointerId);
		drag = {pointer: event.pointerId, x: event.clientX, width, before: settings.widthDraft};
	}
	function finish(handle: HTMLElement, cancel: boolean) {
		if (!drag) return;
		const {before, pointer} = drag;
		drag = null;
		if (cancel) settings.widthDraft = before;
		if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
		handle.blur();
	}
	function key(event: KeyboardEvent) {
		if (drag && event.key === 'Escape') {
			event.preventDefault();
			finish(event.currentTarget as HTMLElement, true);
			return;
		}
		if (drag || blocked) return;
		const step = event.shiftKey ? 50 : 10;
		const current = settings.widthDraft?.[id] ?? width;
		switch (event.key) {
			case 'Home': change(min); break;
			case 'End': change(max); break;
			case 'ArrowRight': change(current + step); break;
			case 'ArrowLeft': change(current - step); break;
			case 'Delete': change(); break;
			default: return;
		}
		event.preventDefault();
		const handle = event.currentTarget as HTMLElement;
		void tick().then(() => {
			if (document.activeElement === handle) handle.scrollIntoView({block: 'nearest', inline: 'nearest'});
		});
	}
</script>

<div class="measure" bind:offsetWidth={measured}>
	<div class="heading">{@render heading()}</div>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex (the adjustable ARIA separator must receive keyboard focus) -->
	<div class="grip" class:dragging={drag !== null} role="separator" tabindex="0" aria-orientation="vertical"
		aria-label={ja ? label + ' の列幅を変更' : 'Resize column ' + label}
		aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={width + ' px'} aria-disabled={blocked}
		title={ja ? 'ドラッグまたは左右キーで幅を変更。ダブルクリックまたは Delete で自動幅に戻す。' : 'Drag or use the arrow keys to resize. Double-click or press Delete for automatic width.'}
		onpointerdown={begin}
		onpointermove={e => { if (drag?.pointer === e.pointerId) change(drag.width + e.clientX - drag.x); }}
		onpointerup={e => { if (drag?.pointer === e.pointerId) finish(e.currentTarget, false); }}
		onpointercancel={e => finish(e.currentTarget, true)} onlostpointercapture={e => finish(e.currentTarget, true)}
		onkeydown={key} ondblclick={() => change()}>
		<DragHandleIcon size={16}/>
	</div>
</div>

<style>
	.measure{position:relative;container-type:inline-size;--grip-width:24px}
	.heading{min-height:var(--grip-width);padding:var(--sph-space-8px) calc(var(--grip-width) + var(--sph-space-4px)) var(--sph-space-8px) var(--sph-space-8px);overflow-wrap:anywhere;white-space:normal}
	.grip{position:absolute;inset:0 0 0 auto;display:grid;place-items:center;width:var(--grip-width);min-height:var(--grip-width);touch-action:none;user-select:none;cursor:col-resize;color:var(--muted);border-right:1px solid var(--border)}
	.grip:hover,.grip.dragging,.grip:focus-visible{background:var(--surface-hover);color:var(--text)}
	.grip:focus-visible{outline:2px solid var(--action-primary);outline-offset:-2px}
	@media(any-pointer:coarse){.measure{--grip-width:44px}}
	@container (width < 76px) {
		.heading{padding-right:var(--sph-space-8px);padding-bottom:calc(var(--grip-width) + var(--sph-space-4px))}
		.grip{top:auto}
	}
	@media(any-pointer:coarse) {
		@container (width < 108px) {
			.heading{padding-right:var(--sph-space-8px);padding-bottom:calc(var(--grip-width) + var(--sph-space-4px))}
			.grip{top:auto}
		}
	}
</style>
