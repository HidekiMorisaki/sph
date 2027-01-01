<script lang="ts">
	import { containDialogTab, isTopDialog } from '#lib/dialog-focus.js';
	import { onMount, tick, type Snippet } from 'svelte';
	import ModalBackdrop from './ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
	import ModalHeader from './ModalHeader.svelte';
	import type { ListDetail } from '#lib/list-detail.svelte.js';
	import DetailViewToggle from './DetailViewToggle.svelte';
	import { rememberDetailReturn, takeDetailReturn, forgetDetailReturn } from '#lib/detail-modal-return.js';

	let {
		title,
		titleId,
		pretitle = '',
		closeLabel,
		closeDisabled = false,
		returnFocus = null,
		initialFocusSelector = '.app-modal-close',
		initialFocusFromPointer = false,
		compact = false,
		compactHeader = false,
		dialogClass = '',
		detailView,
		headerActions,
		actions,
		children,
		onClose
	}: {
		title: string;
		titleId: string;
		pretitle?: string;
		closeLabel: string;
		closeDisabled?: boolean;
		returnFocus?: HTMLElement | null;
		initialFocusSelector?: string;
		initialFocusFromPointer?: boolean;
		compact?: boolean;
		compactHeader?: boolean;
		dialogClass?: string;
		detailView?: ListDetail;
		headerActions?: Snippet;
		actions?: Snippet;
		children: Snippet;
		onClose: () => void;
	} = $props();

	let dialogElement = $state<HTMLDialogElement>();
	let keyboardUsed = $state(false);
	let side = $derived(Boolean(detailView?.side));

	// The same dialog and fields survive a resize or a change of presentation.
	$effect(() => {
		if (!detailView || side || !isTopDialog(dialogElement)) return;
		if (!dialogElement.contains(document.activeElement)) {
			dialogElement.querySelector<HTMLElement>(initialFocusSelector)?.focus({preventScroll:true});
		}
	});

	function close() {
		if (closeDisabled) return;
		const target = returnFocus;
		forgetDetailReturn(target, titleId);
		onClose();
		void tick().then(() => target?.focus({ preventScroll: true }));
	}

	function rememberAction(event: MouseEvent) {
		const button = event.target instanceof Element ? event.target.closest('button') : null;
		const selector = button?.classList.contains('detail-header-edit') ? '.detail-header-edit'
			: button?.classList.contains('detail-header-delete') ? '.detail-header-delete' : null;
		if (selector && dialogElement) rememberDetailReturn(returnFocus, titleId, dialogElement, selector);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || !isTopDialog(dialogElement)) return;
		keyboardUsed = true;
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
			return;
		}
		if (!side) containDialogTab(event, dialogElement);
	}

	onMount(() => void tick().then(() => {
		const state = takeDetailReturn(returnFocus, titleId);
		if (state?.tab) dialogElement?.dispatchEvent(new CustomEvent('detail-return', { detail: state }));
		const body = dialogElement?.querySelector<HTMLElement>('.app-detail-body');
		if (state && body) { body.scrollTop = state.scrollTop; body.scrollLeft = state.scrollLeft; }
		(dialogElement?.querySelector<HTMLElement>(state?.selector ?? initialFocusSelector))?.focus({ preventScroll: Boolean(state) });
	}));
</script>

<svelte:window onkeydown={handleKeydown} />
<ModalBackdrop className={side ? 'side-detail' : ''}>
	<dialog bind:this={dialogElement} tabindex="-1" class={`app-modal app-detail-modal ${dialogClass}`} class:app-modal--pointer-focus={initialFocusFromPointer && !keyboardUsed} class:app-modal--compact={compact} class:app-modal--compact-header={compactHeader} class:app-modal--list-detail={!!detailView} open data-side-detail={side ? '' : undefined} aria-modal={!side} aria-labelledby={titleId}>
		{#if !pretitle && !headerActions && !detailView}
			<ModalHeader {title} {titleId} {closeLabel} disabled={closeDisabled} onClose={close} />
		{:else}
		<header>
			<div>
				{#if pretitle}<p class="app-detail-pretitle">{pretitle}</p>{/if}
				<h2 id={titleId}>{title}</h2>
			</div>
			{#if !side}<ModalMove/>{/if}
			<div class="app-detail-header-actions" onclickcapture={rememberAction}>{#if headerActions}{@render headerActions()}{/if}{#if detailView}<DetailViewToggle view={detailView}/>{/if}<button class="app-modal-close" type="button" aria-label={closeLabel} disabled={closeDisabled} onclick={close}>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
			</button></div>
		</header>
		{/if}
		<div class="app-detail-body">{@render children()}</div>
		{#if actions}<footer class="app-modal-footer app-detail-actions">{@render actions()}</footer>{/if}
	</dialog>
</ModalBackdrop>

<style>
	.app-modal--list-detail :global(.page-tabs){--primary:var(--text)}
	/* Pointer input inside a sandboxed iframe does not update host focus modality. */
	.app-modal--pointer-focus :global(.app-modal-close:focus-visible){outline:none!important}
	.app-detail-header-actions{display:flex;align-items:center;gap:var(--sph-space-4px);flex:none}
</style>
