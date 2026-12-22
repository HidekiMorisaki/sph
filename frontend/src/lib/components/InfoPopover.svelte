<script lang="ts">
 import InfoIconButton from './InfoIconButton.svelte';
	import type { Snippet } from 'svelte';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	let { label, children, showHeading = true }: { label: string; children: Snippet; showHeading?: boolean } = $props();
	const id = $props.id();
	let trigger = $state<HTMLButtonElement>();
	let panel: HTMLDivElement;
	const anchorName = `--info-${id}`;
	let expanded = $state(false), anchored = $state(false);
	let left = $state(8), top = $state(8);
	function supportsPopover() {
		return typeof panel.showPopover === 'function' && typeof panel.hidePopover === 'function';
	}
	function position(anchor = trigger?.getBoundingClientRect()) {
		if (!expanded || !anchor) return;
		// Short help always fits on at least one side. Let CSS follow layout shifts
		// and flip it. Long text still needs the available height on the larger side.
		anchored = supportsPopover() && CSS.supports('position-anchor: --info') &&
			CSS.supports('position-try-fallbacks: flip-block') &&
			panel.scrollHeight + 2 <= (innerHeight - anchor.height) / 2 - 14;
		if (anchored) { panel.style.maxHeight = ''; return; }
		const above = anchor.top - 14, below = innerHeight - anchor.bottom - 14;
		panel.style.maxHeight = Math.max(0, Math.min(innerHeight - 16, Math.max(above, below))) + 'px';
		const bounds = panel.getBoundingClientRect();
		left = Math.max(8, Math.min(innerWidth - bounds.width - 8, anchor.left));
		const y = below < bounds.height && above > below ? anchor.top - 6 - bounds.height : anchor.bottom + 6;
		top = Math.max(8, Math.min(innerHeight - bounds.height - 8, y));
	}
	function close(focus = true) {
		if (supportsPopover()) panel.hidePopover();
		else panel.hidden = true;
		expanded = false;
		if (focus) trigger?.focus({ preventScroll: true });
	}
	function leave(event: FocusEvent) {
		// A click on the trigger is handled by toggle. Tab must not steal focus back.
		if (event.relatedTarget instanceof Node && event.relatedTarget !== trigger &&
			!panel.contains(event.relatedTarget)) close(false);
	}
	function toggle() {
		if (expanded) { close(); return; }
		if (!supportsPopover()) panel.removeAttribute('popover');
		panel.hidden = false;
		if (supportsPopover()) panel.showPopover();
		expanded = true;
		position();
		panel.focus({ preventScroll: true });
	}
	function keydown(event: KeyboardEvent) {
		if (event.key === 'Tab' && event.shiftKey && event.target === panel) {
			event.preventDefault(); close(); return;
		}
		if (event.key === 'Escape' && expanded) {
			event.preventDefault(); event.stopPropagation(); close();
		}
	}
	$effect(() => {
		if (!expanded || !trigger) return;
		const button = trigger;
		let frame: number | undefined, previous: DOMRect | undefined;
		// Content above the trigger can reflow without resizing either element.
		function trackAnchor() {
			const rect = button.getBoundingClientRect();
			if (!previous || rect.top !== previous.top || rect.bottom !== previous.bottom || rect.left !== previous.left) {
				position(rect);
				previous = rect;
			}
			frame = requestAnimationFrame(trackAnchor);
		}
		const outside = (event: PointerEvent) => {
			if (event.target instanceof Node && !button.contains(event.target) && !panel.contains(event.target)) close(false);
		};
		if (!supportsPopover()) document.addEventListener('pointerdown', outside, true);
		const reposition = () => position();
		const resize = new ResizeObserver(reposition);
		resize.observe(panel);
		window.addEventListener('resize', reposition);
		if (!anchored) frame = requestAnimationFrame(trackAnchor);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			if (frame !== undefined) cancelAnimationFrame(frame);
			resize.disconnect();
			window.removeEventListener('resize', reposition);
		};
	});
</script>

<InfoIconButton bind:element={trigger} class="info-trigger" style="anchor-name: {anchorName}" label={label} aria-expanded={expanded} aria-controls={id} aria-haspopup="dialog" onclick={toggle} onkeydown={keydown}/>
<div bind:this={panel} {id} class="info-popover" class:anchored popover="auto" hidden role="dialog" aria-label={label} tabindex="-1" style:position-anchor={anchorName} style:left={anchored ? undefined : `${left}px`} style:top={anchored ? undefined : `${top}px`} ontoggle={() => expanded = panel?.matches(':popover-open') ?? false} onkeydown={keydown} onfocusout={leave}>
	{#if showHeading}<div class="info-heading"><strong>{label}</strong><button type="button" class="info-close" aria-label={localeMessages[$localization.displayLanguage].common.close} onclick={() => close()}>×</button></div>{/if}
	{@render children()}
</div>

<style>
	.info-close:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}
	.info-popover{position:fixed;inset:auto;margin:0;width:360px;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:auto;box-sizing:border-box;padding:var(--sph-space-12px);border:1px solid var(--border);border-radius:var(--sph-radius-6px);background:var(--surface);color:var(--text);box-shadow:var(--sph-shadow-popover);font-size:var(--font-size-support);font-weight:var(--sph-weight-400);line-height:var(--sph-leading-1-6);overflow-wrap:anywhere}
	.info-popover.anchored{left:clamp(8px,anchor(left),100% - 368px);top:calc(anchor(bottom) + 6px);position-try-fallbacks:flip-block}
	.info-popover:not([popover]){z-index:1400}
	.info-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px);margin-bottom:var(--sph-space-8px)}.info-close{display:grid;place-items:center;flex:none;width:28px;height:28px;margin:0;padding:0;border:0;border-radius:var(--sph-radius-4px);background:transparent;color:var(--muted);font-size:var(--sph-type-20px);cursor:pointer}
	.info-popover :global(p){margin:0}
	@media(max-width:700px){.info-close{width:44px;height:44px}}
</style>
