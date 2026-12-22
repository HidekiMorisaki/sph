<script lang="ts">
	import { containDialogTab, isTopDialog } from '#lib/dialog-focus.js';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import { onMount, tick } from 'svelte';
	import ModalBackdrop from './ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';

	let commonText = $derived(localeMessages[$localization.displayLanguage].common);

	let { onContinue, onDiscard }: { onContinue: () => void; onDiscard: () => void } = $props();
	let dialogElement = $state<HTMLDialogElement>();
	let continueButton = $state<HTMLButtonElement>();
	let previousFocus: HTMLElement | null = null;

	function continueEditing() {
		onContinue();
		void tick().then(() => previousFocus?.focus());
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || !isTopDialog(dialogElement)) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			continueEditing();
			return;
		}
		containDialogTab(event, dialogElement);
	}

	onMount(() => {
		previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		void tick().then(() => continueButton?.focus());
	});
</script>

<svelte:window onkeydown={handleKeydown} />
<ModalBackdrop className="app-modal-backdrop--confirmation">
	<dialog bind:this={dialogElement} tabindex="-1" class="app-modal app-modal--compact app-confirm-dialog" open aria-modal="true" aria-labelledby="discard-changes-title" aria-describedby="discard-changes-description">
		<header><h2 id="discard-changes-title">{commonText.discardTitle}</h2><ModalMove/></header>
		<div class="app-confirm-body"><p id="discard-changes-description">{commonText.discardDescription}</p></div>
		<footer class="app-modal-footer"><ModalActionButton bind:element={continueButton} class="secondary" type="button" onclick={continueEditing} variant="secondary" data-button-scope="button-7148d70c62">{commonText.continueEditing}</ModalActionButton><ModalActionButton class="app-danger-action" type="button" onclick={onDiscard} variant="danger" data-button-scope="button-7148d70c62">{commonText.discard}</ModalActionButton></footer>
	</dialog>
</ModalBackdrop>
