<script lang="ts">
	import ModalActionButton from "./ModalActionButton.svelte";
	let { label, field, accept, disabled = false, onchange }: {label:string;field:string;accept?:string;disabled?:boolean;onchange:(event:Event)=>void} = $props();
	let input: HTMLInputElement;
</script>
<ModalActionButton {label} variant="secondary" size="field" {disabled} onclick={() => input.click()} />
<input bind:this={input} hidden id={field} aria-label={label} type="file" {accept} {disabled} {onchange}/>
