<script lang="ts">
	import { onMount, tick } from 'svelte';
	import ActionButton from '#lib/components/ActionButton.svelte';
	import DetailModal from '#lib/components/DetailModal.svelte';
	import FormSection from '#lib/components/FormSection.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import ModalActionButton from '#lib/components/ModalActionButton.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';

	let { canUpdate }: { canUpdate: boolean } = $props();
	const path = '/v1/api-key-settings';
	type Settings = { allowInternalHttp: boolean; internalHttpAvailable: boolean; internalHttpActive: boolean; revision: number };
	const messages = $derived(localeMessages[$localization.displayLanguage]);
	const text = $derived(messages.systemSettings.personalApiKeys);
	let settings = $state<Settings>();
	let loading = $state(true);
	let saving = $state(false);
	let confirming = $state(false);
	let password = $state('');
	let trigger = $state<HTMLButtonElement>();
	let disableButton = $state<HTMLButtonElement>();
	let notice = $state<'loadFailed' | 'saveFailed' | 'saved' | 'conflict' | 'invalidPassword' | 'limited' | ''>('');

	async function load() {
		loading = true;
		try {
			const response = await fetch(path, { cache: 'no-store' });
			if (!response.ok) throw new Error();
			settings = (await response.json()).data;
		} catch {
			settings = undefined;
			notice = 'loadFailed';
		} finally {
			loading = false;
		}
	}

	onMount(() => { void load(); });

	function close() {
		confirming = false;
		password = '';
	}

	async function save(allowInternalHttp: boolean) {
		if (!settings || !canUpdate || saving || allowInternalHttp && !settings.internalHttpAvailable) return;
		saving = true;
		notice = '';
		try {
			const response = await fetch(path, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					allowInternalHttp, expectedRevision: settings.revision,
					...(allowInternalHttp ? { currentPassword: password } : {})
				})
			});
			const body = await response.json();
			if (response.status === 409) {
				close();
				await load();
				if (settings) notice = 'conflict';
			} else if (response.ok) {
				settings = body.data;
				close();
				notice = 'saved';
			} else if (body.error?.code === 'INVALID_CURRENT_PASSWORD') {
				notice = 'invalidPassword';
			} else {
				notice = response.status === 429 ? 'limited' : 'saveFailed';
			}
		} catch {
			notice = 'saveFailed';
		} finally {
			password = '';
			saving = false;
			await tick();
			if (!confirming) (trigger ?? disableButton)?.focus({ preventScroll: true });
			if (confirming && notice === 'invalidPassword') document.getElementById('api-key-settings-password')?.focus();
		}
	}
</script>

<section id="api-key-access" class="app-detail-section">
	<FormSection title={text.title}>
		<div class="access-settings">
			{#if notice && !confirming}
				<StatusNotice message={text[notice]} tone={notice === 'saved' ? 'success' : 'error'} onDismiss={() => { notice = ''; }} />
			{/if}
			{#if loading}
				<LoadingSpinner label={messages.common.loading} compact />
			{:else if settings}
				<div class="access-row">
					<p>{settings.internalHttpActive ? text.enabled : settings.allowInternalHttp ? text.inactive : settings.internalHttpAvailable ? text.disabled : text.unavailable}</p>
					{#if canUpdate && settings.internalHttpAvailable && !settings.internalHttpActive}
						<ActionButton bind:element={trigger} type="button" variant="primary" aria-haspopup="dialog" disabled={saving}
							onclick={() => { notice = ''; confirming = true; }}>{text.enable}</ActionButton>
					{/if}
					{#if canUpdate && settings.allowInternalHttp}
						<ActionButton bind:element={disableButton} type="button" variant="secondary" disabled={saving} onclick={() => void save(false)}>{text.disable}</ActionButton>
					{/if}
				</div>
			{/if}
		</div>
	</FormSection>
</section>

{#if confirming}
	<DetailModal title={text.confirmationTitle} titleId="confirm-api-key-http" closeLabel={messages.common.close}
		compact dialogClass="api-key-http-dialog" closeDisabled={saving} returnFocus={trigger ?? null}
		initialFocusSelector="#api-key-settings-password" onClose={close}
	>
		{#snippet actions()}
			<ModalActionButton variant="secondary" label={messages.common.cancel} disabled={saving}
				onclick={() => { close(); void tick().then(() => trigger?.focus()); }} />
			<ModalActionButton type="submit" variant="danger" form="confirm-api-key-http-form" label={text.enable} disabled={saving} />
		{/snippet}
		<form id="confirm-api-key-http-form" method="post" aria-labelledby="confirm-api-key-http" onsubmit={event => { event.preventDefault(); void save(true); }}>
			<p id="api-key-http-warning">{text.warning}</p>
			{#if notice}
				<StatusNotice message={text[notice]} tone="error" onDismiss={() => { notice = ''; }} />
			{/if}
			<label for="api-key-settings-password">
				<span>{text.currentPassword}<span class="required" aria-hidden="true"> *</span></span>
				<input id="api-key-settings-password" name="current-password" type="password" autocomplete="current-password"
					required maxlength="1024" aria-describedby="api-key-http-warning" aria-invalid={notice === 'invalidPassword'}
					bind:value={password} disabled={saving}
				/>
			</label>
		</form>
	</DetailModal>
{/if}

<style>
	.access-settings { grid-column:1/-1; min-width:0; }
	.access-row { display:flex; flex-wrap:wrap; align-items:center; gap:var(--sph-space-16px); }
	.access-row p, form p { margin:0; overflow-wrap:anywhere; }
	form { display:grid; gap:var(--sph-space-16px); }
	label { display:grid; gap:var(--sph-space-6px); color:var(--text); font-size:var(--font-size-support); font-weight:var(--sph-weight-500); }
	.required { color:var(--danger,var(--sph-color-danger)); }
	input {
		box-sizing:border-box; min-width:0; height:36px; padding:0 var(--sph-space-12px);
		border:1px solid var(--border); border-radius:var(--sph-radius-4px); background:var(--surface);
		color:var(--text); font:inherit; font-size:var(--font-size-body); font-weight:var(--sph-weight-400);
	}
	input:focus-visible { outline:2px solid var(--action-primary); outline-offset:1px; }
	@media(max-width:700px) { input { min-height:44px; font-size:max(1rem,var(--font-size-body)); } }
</style>
