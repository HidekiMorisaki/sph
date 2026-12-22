<script lang="ts">
 import { tick } from 'svelte';
 import { localization } from '#lib/localization.js';
 import { localeMessages } from '#lib/locale-messages.js';
 import ActionButton from './ActionButton.svelte';

 type Grid = { row: number; column: number; maxColumn: number; maxRow: number; place: (row: number, column: number) => boolean };
 type Options = { up?: () => void; down?: () => void; grid?: Grid };
 let panel: HTMLDivElement;
 let trigger: HTMLElement | undefined;
 let start: { x: number; y: number } | undefined;
 let options = $state<Options>({});
 let common = $derived(localeMessages[$localization.displayLanguage].common);
 let ja = $derived($localization.displayLanguage === 'ja');
 let invalid = $state(false);
 let row = $state(1), column = $state(1);

 // Pointer capture also sends clicks after a drop. Only taps should open the controls.
 export function press(event: PointerEvent) {
  start = { x: event.clientX, y: event.clientY };
 }
 export async function open(event: MouseEvent, actions: Options) {
  if (event.detail && start && Math.hypot(start.x-event.clientX, start.y-event.clientY) >= 5) return;
  trigger = event.currentTarget as HTMLElement;
  options = actions;
  row = actions.grid?.row ?? 1;
  column = actions.grid?.column ?? 1;
  invalid = false;
  await tick();
  if (!trigger?.isConnected || !panel?.isConnected) return;
  panel.showPopover();
  const box = trigger.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(box.left, innerWidth - panel.offsetWidth - 8)) + 'px';
  const above = box.top - panel.offsetHeight - 6;
  panel.style.top = Math.max(8, box.bottom + panel.offsetHeight + 14 <= innerHeight ? box.bottom + 6 : above) + 'px';
  (panel.querySelector<HTMLElement>('button:enabled,input') ?? panel).focus({preventScroll:true});
 }
 function close() {
  panel.hidePopover();
  trigger?.focus();
 }
 function move(action?: () => void) {
  close();
  action?.();
 }
 function place() {
  if (!options.grid || !Number.isInteger(row) || !Number.isInteger(column) || !options.grid.place(row,column)) {
   invalid = true;
   return;
  }
  close();
 }
 function keydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  close();
 }
</script>

<div bind:this={panel} class="reorder-actions" popover="auto" role="dialog" tabindex="-1"
 aria-label={ja?'並べ替え':'Reorder'} onkeydown={keydown}
 onfocusout={event=>{if(event.relatedTarget instanceof Node && !panel.contains(event.relatedTarget))panel.hidePopover();}}>
 <div class="steps">
  <ActionButton size="touch" disabled={!options.up} onclick={()=>move(options.up)}>{common.moveUp}</ActionButton>
  <ActionButton size="touch" disabled={!options.down} onclick={()=>move(options.down)}>{common.moveDown}</ActionButton>
 </div>
 {#if options.grid}
  <div class="steps">
   <label>{ja?'行':'Row'}<input type="number" min="1" max={options.grid.maxRow} bind:value={row} /></label>
   <label>{ja?'列':'Column'}<input type="number" min="1" max={options.grid.maxColumn} bind:value={column} /></label>
  </div>
  <ActionButton size="touch" onclick={place}>{ja?'空き位置へ移動':'Move to empty space'}</ActionButton>
  {#if invalid}<span role="alert">{ja?'配置できる空き位置を指定してください。':'Choose an available position.'}</span>{/if}
 {/if}
</div>

<style>
 .reorder-actions{position:fixed;inset:auto;margin:0;width:max-content;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:auto;padding:var(--sph-space-12px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--sph-shadow-popover)}
 .reorder-actions:popover-open{display:grid;gap:var(--sph-space-8px)}
 .steps{display:flex;gap:var(--sph-space-8px);flex-wrap:wrap}
 .steps label{display:grid;gap:var(--sph-space-4px);flex:1}
 .steps input{width:100%;min-width:0;height:44px;color:var(--text);background:var(--surface);border:1px solid var(--muted);border-radius:var(--sph-radius-4px)}
 [role=alert]{max-width:220px}
</style>
