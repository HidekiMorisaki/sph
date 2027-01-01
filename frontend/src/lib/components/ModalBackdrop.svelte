<script lang="ts">
	import { COMPACT_CONTENT_QUERY } from '#lib/responsive-layout.js';
	import type { Snippet } from 'svelte';
	import { providePosition } from './ModalMove.svelte';

	let {
		children,
		className = ''
	}: {
		children: Snippet;
		className?: string;
	} = $props();
	let backdropElement = $state<HTMLDivElement>();
	let dragState: {
		pointerId: number;
		header: HTMLElement;
		dialog: HTMLDialogElement;
		startX: number;
		startY: number;
		startOffsetX: number;
		startOffsetY: number;
		minimumX: number;
		maximumX: number;
		minimumY: number;
		maximumY: number;
	} | null = null;
	let offsetX = 0;
	let offsetY = 0;
	const edgeGap = 8;

	function bounds(dialog: HTMLDialogElement) {
		const box = dialog.getBoundingClientRect();
		const area = backdropElement!.getBoundingClientRect();
		return {
			left: box.left - area.left, top: box.top - area.top,
			maxLeft: area.width - box.width - edgeGap, maxTop: area.height - box.height - edgeGap
		};
	}
	function currentDialog() {
		return backdropElement!.querySelector<HTMLDialogElement>(':scope > dialog.app-modal')!;
	}
	providePosition({
		read() {
			const { left, top, maxLeft, maxTop } = bounds(currentDialog());
			return {
				left: Math.round(left), top: Math.round(top), gap: edgeGap,
				maxLeft: Math.round(maxLeft), maxTop: Math.round(maxTop)
			};
		},
		move(x, y) {
			if (window.matchMedia(COMPACT_CONTENT_QUERY).matches) return;
			const dialog = currentDialog();
			const { left, top, maxLeft, maxTop } = bounds(dialog);
			offsetX += Math.min(maxLeft, Math.max(edgeGap, x)) - left;
			offsetY += Math.min(maxTop, Math.max(edgeGap, y)) - top;
			applyPosition(dialog);
		},
		center: resetPosition
	});

	function spaceModalCards(backdrop: HTMLDivElement) {
		let previous = new Map<Element, string>();
		const scrollBodies = '.app-detail-body, .app-modal-form-body';
		const secondCard = ':nth-child(n+2 of .app-form-section--framed, .app-detail-section)';
		function update() {
			const next = new Map<Element, string>();
			for (const dialog of backdrop.querySelectorAll(':scope > dialog.app-modal')) {
				for (const card of dialog.querySelectorAll(secondCard)) {
					const stack = card.parentElement;
					const body = stack?.closest(scrollBodies);
					if (!stack || !body || body.closest('dialog') !== dialog || card.closest('dialog') !== dialog) continue;
					next.set(body, 'body');
					if (stack !== body) next.set(stack, 'stack');
					const tabs = stack.closest('[data-form-tabs-root], [data-detail-tabs-root]');
					if (tabs && body.contains(tabs)) next.set(tabs, 'tabs');
				}
			}
			for (const element of previous.keys()) {
				if (!next.has(element)) element.removeAttribute('data-modal-card-spacing');
			}
			for (const [element, role] of next) {
				if (previous.get(element) !== role) element.setAttribute('data-modal-card-spacing', role);
			}
			previous = next;
		}
		update();
		const observer = new MutationObserver(update);
		observer.observe(backdrop, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
		return { destroy() { observer.disconnect(); } };
	}

	function applyPosition(dialog: HTMLDialogElement) {
		dialog.style.setProperty('--app-modal-translate-x', `${offsetX}px`);
		dialog.style.setProperty('--app-modal-translate-y', `${offsetY}px`);
	}

	function resetPosition() {
		if (dragState) finishDrag(dragState.pointerId);
		offsetX = 0;
		offsetY = 0;
		backdropElement?.querySelectorAll<HTMLDialogElement>(':scope > dialog.app-modal').forEach(applyPosition);
	}

	function handlePointerDown(event: PointerEvent) {
		if (event.button !== 0 || window.matchMedia(COMPACT_CONTENT_QUERY).matches || !backdropElement || backdropElement.classList.contains('side-detail')) return;
		const target = event.target;
		if (!(target instanceof Element) || target.closest('button,a,input,textarea,select,[role="button"],[data-modal-drag-ignore]')) return;
		const header = target.closest<HTMLElement>('dialog.app-modal > header');
		const dialog = header?.parentElement;
		if (!header || !(dialog instanceof HTMLDialogElement) || dialog.parentElement !== backdropElement) return;

		const { left, top, maxLeft, maxTop } = bounds(dialog);
		dragState = {
			pointerId: event.pointerId,
			header,
			dialog,
			startX: event.clientX,
			startY: event.clientY,
			startOffsetX: offsetX,
			startOffsetY: offsetY,
			minimumX: offsetX + edgeGap - left,
			maximumX: offsetX + maxLeft - left,
			minimumY: offsetY + edgeGap - top,
			maximumY: offsetY + maxTop - top
		};
		header.setPointerCapture(event.pointerId);
		dialog.classList.add('app-modal--dragging');
		event.preventDefault();
	}

	function handlePointerMove(event: PointerEvent) {
		if (!dragState || dragState.pointerId !== event.pointerId) return;
		offsetX = Math.min(dragState.maximumX, Math.max(dragState.minimumX, dragState.startOffsetX + event.clientX - dragState.startX));
		offsetY = Math.min(dragState.maximumY, Math.max(dragState.minimumY, dragState.startOffsetY + event.clientY - dragState.startY));
		applyPosition(dragState.dialog);
		event.preventDefault();
	}

	function finishDrag(pointerId: number) {
		if (!dragState || dragState.pointerId !== pointerId) return;
		if (dragState.header.hasPointerCapture(pointerId)) dragState.header.releasePointerCapture(pointerId);
		dragState.dialog.classList.remove('app-modal--dragging');
		dragState = null;
	}
</script>

<svelte:window onresize={resetPosition} />
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={backdropElement} use:spaceModalCards class={`app-modal-backdrop ${className}`.trim()} role="presentation" onpointerdown={handlePointerDown} onpointermove={handlePointerMove} onpointerup={(event) => finishDrag(event.pointerId)} onpointercancel={(event) => finishDrag(event.pointerId)}>
	{@render children()}
</div>
