<script lang="ts" module>
	import { createContext } from 'svelte';

	export const [getPosition, providePosition] = createContext<{
		read: () => { left: number; top: number; maxLeft: number; maxTop: number; gap: number };
		move: (left: number, top: number) => void;
		center: () => void;
	}>();
</script>

<script lang="ts">
	import { localization } from '#lib/localization.js';
	import LayoutAdjustment from './LayoutAdjustment.svelte';

	const position = getPosition();
	let ja = $derived($localization.displayLanguage === 'ja');
	function read() {
		const { left, top, maxLeft, maxTop, gap } = position.read();
		return [
			{ label: ja ? '左から (px)' : 'From left (px)', value: left, min: gap, max: maxLeft, step: 10 },
			{ label: ja ? '上から (px)' : 'From top (px)', value: top, min: gap, max: maxTop, step: 10 }
		];
	}
</script>

<div class="modal-move">
	<LayoutAdjustment icon="move" label={ja ? 'ダイアログを移動' : 'Move dialog'} {read}
		apply={([x, y]) => position.move(x, y)} reset={position.center} resetLabel={ja ? '中央に戻す' : 'Center dialog'}/>
</div>

<style>
	.modal-move{flex:none;margin-inline-start:auto;display:flex}
	@media(max-width:700px),(min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.modal-move{display:none}}
</style>
