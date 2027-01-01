<script lang="ts">
	import {tick, untrack} from 'svelte';
	import DetailModal from './DetailModal.svelte';
	import ActionButton from './ActionButton.svelte';
	import StatusSwitch from './StatusSwitch.svelte';
	import SortableList from './SortableList.svelte';
	import {localization} from '#lib/localization.js';
	import {defaultLayout, identifiers, minColumnWidth, maxColumnWidth, type Layout, type ListPreferences} from '#lib/list-preferences.svelte.js';

	let {settings, labels}: {settings: ListPreferences; labels: Map<string, string>} = $props();
	const initial = untrack(() => settings.data!);
	const trigger = untrack(() => settings.trigger);
	const required = identifiers[initial.screen];
	const keys = initial.availableColumns;
	const ids = new Map(keys.map((key, index) => [key, index + 1]));
	const keyFor = (id: number) => keys[id - 1];
	const labelFor = (id: number) => labels.get(keyFor(id)) ?? '';
	const instanceId = $props.id();
	const titleId = initial.screen === 'projects' ? 'project-column-title' :
		initial.screen === 'projectTickets' ? 'ticket-column-title' : instanceId;
	let draft = $state<Layout>({
		order: [...initial.order], columns: [...initial.columns], widths: {...initial.widths}, pinned: initial.pinned
	});
	let selected = $derived(new Set(draft.columns));
	let first = $derived(draft.order.find(key => selected.has(key))!);
	let invalid = $state<Record<string, boolean>>({});
	let invalidWidth = $derived(Object.values(invalid).some(Boolean));
	let locked = $derived(required.filter(key => selected.has(key)));
	let blocked = $derived(settings.busy || Boolean(settings.issue));
	let ja = $derived($localization.displayLanguage === 'ja');
	const tr = (j: string, e: string) => ja ? j : e;
	let widthLabel = $derived(tr('列幅 (px)', 'Width (px)'));
	let pinLabel = $derived(tr('先頭列を固定', 'Pin first column'));

	function changeWidth(key: string, input: HTMLInputElement) {
		invalid[key] = !input.validity.valid;
		if (input.value === '') delete draft.widths[key];
		else draft.widths[key] = input.valueAsNumber;
	}

	function reset() {
		draft = defaultLayout(initial.screen, keys);
		invalid = {};
	}

	function toggle(key: string) {
		if (blocked || (locked.length === 1 && locked[0] === key)) return;
		draft.columns = selected.has(key) ? draft.columns.filter(column => column !== key) : [...draft.columns, key];
	}

	function restoreFocus() {
		void tick().then(() => trigger?.focus({preventScroll: true}));
	}

	function close() {
		if (settings.busy) return;
		settings.trigger = null;
		if (settings.issue) void settings.loadOrSave().then(restoreFocus);
		else restoreFocus();
	}

	async function save() {
		if (blocked || invalidWidth) return;
		const columns = draft.order.filter(key => selected.has(key));
		await settings.loadOrSave({
			columns, order: draft.order, widths: draft.widths,
			pinned: draft.pinned ? columns[0] : null
		});
		if (!settings.trigger) restoreFocus();
	}
</script>

<DetailModal title={tr('表示項目','Display columns')} {titleId} closeLabel={tr('閉じる','Close')}
	returnFocus={trigger} closeDisabled={settings.busy} onClose={close}>
	<div class="column-options">
		<div class="pin-first">
			<span>{pinLabel}</span>
			<StatusSwitch width={52} checked={Boolean(draft.pinned)} label={pinLabel}
				disabled={blocked} onclick={() => draft.pinned = draft.pinned ? null : first}/>
		</div>
		<div class="width-label">{widthLabel}</div>
		<SortableList ids={draft.order.map(key => ids.get(key)!)} label={tr('表示項目の順序を変更','Reorder display columns')}
			{labelFor} disabled={blocked} onreorder={next => draft.order = next.map(keyFor)}>
			{#snippet children(id: number)}
				{@const key = keyFor(id)}
				<div class="option" data-column={key}>
					<span>{labelFor(id)}</span>
					<input type="number" inputmode="numeric" min={minColumnWidth} max={maxColumnWidth}
						aria-label={labelFor(id) + ' ' + widthLabel} placeholder={tr('自動','Auto')}
						value={draft.widths[key] ?? ''} aria-invalid={Boolean(invalid[key])}
						aria-describedby={invalid[key] ? instanceId + '-error' : undefined}
						disabled={blocked} oninput={event => changeWidth(key, event.currentTarget)}/>
					<StatusSwitch width={52} checked={selected.has(key)} label={labelFor(id)}
						disabled={blocked || (locked.length === 1 && locked[0] === key) ||
							(initial.screen === 'projectTickets' && selected.size >= 1017 && !selected.has(key))}
						onclick={() => toggle(key)}/>
				</div>
			{/snippet}
		</SortableList>
	</div>
	{#snippet actions()}
		{#if invalidWidth}
			<span class="save-error" role="alert" id={instanceId + '-error'}>
				{tr('列幅は 64 〜 2,000 の整数で指定するか、空欄にしてください。','Enter a whole number from 64 to 2,000 for the width, or leave it blank.')}
			</span>
		{/if}
		{#if settings.issue}
			<span class="save-error" role="alert">{settings.issue === 'conflict'
				? tr('別の画面で設定が変更されました。最新の設定を読み込むと下書きは破棄されます。','Settings changed elsewhere. Loading the latest settings will discard your draft.')
				: tr('保存を確認できません。最新の設定を読み込んでください。','Could not confirm the save. Load the latest settings.')}</span>
			<ActionButton label={tr('最新の設定を読み込む','Load latest settings')} disabled={settings.busy} onclick={close}/>
		{:else}
			<ActionButton label={tr('初期設定に戻す','Restore defaults')} disabled={blocked} onclick={reset}/>
		{/if}
		<ActionButton label={tr('キャンセル','Cancel')} disabled={settings.busy} onclick={close}/>
		<ActionButton label={tr('保存','Save')} variant="primary" disabled={blocked || invalidWidth} onclick={save}/>
	{/snippet}
</DetailModal>
<style>
	.column-options{min-width:0;--width-field:88px}
	.pin-first,.option{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px);min-height:44px;border-bottom:1px solid var(--border);padding:var(--sph-space-6px) 0}
	.option>span,.pin-first>span{flex:1;min-width:0;overflow-wrap:anywhere}
	.width-label{width:var(--width-field);margin:var(--sph-space-12px) 64px var(--sph-space-4px) auto;text-align:center;font-size:var(--font-size-support);color:var(--text-secondary)}
	.option input{box-sizing:border-box;width:var(--width-field);min-width:0;height:36px;border:1px solid var(--muted);background:var(--surface);color:var(--text);font:inherit;text-align:center;border-radius:var(--sph-radius-4px)}
	.option input::placeholder{color:var(--text-secondary);opacity:1}
	.option input[aria-invalid=true]{border-color:var(--sph-color-danger-hover)}
	@media(max-width:700px),(any-pointer:coarse){.option input{height:44px}}
	@media(max-width:420px){
		.width-label{margin-inline:calc(var(--sph-space-32px) + var(--sph-space-8px)) 0}
		.option{display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:var(--sph-space-8px)}
		.option>span{grid-column:1/-1}
		.option input{max-width:100%}
	}
	.column-options :global(button.app-status-switch[role='switch']){border-color:var(--text-secondary);background:var(--surface-secondary)}
	.column-options :global(button.app-status-switch[role='switch']:hover:not(:disabled)){background:var(--surface);border-color:var(--text)}
	.column-options :global(.app-status-switch .app-status-switch__knob){border-color:var(--text-secondary);background:var(--text-secondary)}
	.column-options :global(button.app-status-switch[role='switch'].is-on){--track:color-mix(in srgb,var(--sph-color-accent) 65%,var(--text));border-color:var(--track);background:var(--track)}
	.column-options :global(button.app-status-switch[role='switch'].is-on:hover:not(:disabled)){--track:color-mix(in srgb,var(--sph-color-accent) 50%,var(--text));border-color:var(--track);background:var(--track)}
	.column-options :global(.app-status-switch.is-on .app-status-switch__knob){border-color:var(--surface);background:var(--surface)}
	.save-error{flex:1 0 100%;overflow-wrap:anywhere;color:var(--sph-color-danger-hover);font-size:var(--font-size-support)}
	:global([data-theme='dark']) .save-error{color:var(--sph-color-danger-text-dark)}
</style>
