<script lang="ts">
	import { onMount, tick } from 'svelte';
	import AddButton from '#lib/components/AddButton.svelte';
	import CopyIconButton from '#lib/components/CopyIconButton.svelte';
	import DetailModal from '#lib/components/DetailModal.svelte';
	import FormCheckbox from '#lib/components/FormCheckbox.svelte';
	import FormInput from '#lib/components/FormInput.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import ModalActionButton from '#lib/components/ModalActionButton.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import { formatTimestamp, localization } from '#lib/localization.js';
	import { formatLocaleTemplate, localeMessages } from '#lib/locale-messages.js';

	const path = '/v1/me/api-keys';
	const limit = 20;
	const resources = ['employees', 'it-assets', 'books', 'projects', 'tickets'] as const;
	const writeOperations = ['create', 'update', 'delete'] as const;
	type Resource = typeof resources[number];
	type ExtraWriteOperation = 'credentials.write' | 'purchases.write';
	type WriteOperation = typeof writeOperations[number] | ExtraWriteOperation;
	type WriteScope = `${Resource}:${WriteOperation}`;
	const extraWriteOperations: Partial<Record<Resource, ExtraWriteOperation>> = {
		'it-assets': 'credentials.write',
		books: 'purchases.write'
	};
	type KeyRow = {
		id: string; name: string; resources: Resource[]; writeScopes?: WriteScope[]; expiresAt: string;
		lastUsedAt: string | null; status: 'active' | 'expired' | 'revoked';
	};
	type KeyDisclosure = KeyRow & { key?: string };
	type Action = 'issue' | 'rotate' | 'revoke';
	type KeyEnvelope = { data?: KeyRow[] | KeyDisclosure; meta?: { hasMore: boolean }; error?: { code?: string } };
	const messages = $derived(localeMessages[$localization.displayLanguage]);
	const text = $derived(messages.settings.apiKeys);

	let keys = $state<KeyRow[]>([]);
	let offset = $state(0);
	let hasMore = $state(false);
	let loading = $state(true);
	let listFailed = $state(false);
	let action = $state<Action | null>(null);
	let selected = $state<KeyRow | null>(null);
	let name = $state('');
	let selectedResources = $state<Resource[]>([]);
	let selectedWriteScopes = $state<WriteScope[]>([]);
	let expiresInDays = $state('90');
	let hourlyLimit = $state('1000');
	let currentPassword = $state('');
	let busy = $state(false);
	let error = $state<keyof typeof text.errors | null>(null);
	let issued = $state<KeyDisclosure | null>(null);
	const issuedKey = $derived(issued?.key ?? '');
	let copyState = $state<'copied' | 'copyFailed' | null>(null);
	let returnFocus = $state<HTMLElement | null>(null);
	let addButton = $state<HTMLButtonElement>();

	async function load(pageOffset = offset) {
		loading = true;
		listFailed = false;
		try {
			const response = await fetch(`${path}?sortBy=createdAt&sortOrder=desc&limit=${limit}&offset=${pageOffset}`, { cache: 'no-store' });
			const result = await response.json() as KeyEnvelope;
			if (!response.ok || !Array.isArray(result.data)) throw new Error();
			keys = result.data;
			offset = pageOffset;
			hasMore = Boolean(result.meta?.hasMore);
		} catch {
			listFailed = true;
		} finally {
			loading = false;
		}
	}

	onMount(() => { void load(); });

	function operationsForResource(resource: Resource): readonly WriteOperation[] {
		const extra = extraWriteOperations[resource];
		return extra ? [...writeOperations, extra] : writeOperations;
	}

	function keepIssueDialogHeight(form: HTMLFormElement) {
		if (action !== 'issue') return;
		const dialog = form.closest('dialog');
		if (!dialog) return;

		let width = 0;
		function keepNaturalHeight() {
			if (!dialog || dialog.offsetWidth === width) return;
			width = dialog.offsetWidth;
			// Measure the content-driven height when opening or reflowing at a new width.
			dialog.style.removeProperty('--api-key-issue-height');
			dialog.style.setProperty('--api-key-issue-height', `${dialog.getBoundingClientRect().height}px`);
		}
		keepNaturalHeight();
		const observer = new ResizeObserver(keepNaturalHeight);
		observer.observe(dialog);
		return { destroy: () => observer.disconnect() };
	}

	function open(next: Action, row: KeyRow | null, event: MouseEvent) {
		action = next;
		selected = row;
		returnFocus = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
		name = '';
		selectedResources = [];
		selectedWriteScopes = [];
		expiresInDays = '90';
		hourlyLimit = '1000';
		currentPassword = '';
		error = null;
	}

	function close() {
		action = null;
		selected = null;
		issued = null;
		currentPassword = '';
		copyState = null;
	}

	function toggleResource(resource: Resource, checked: boolean) {
		selectedResources = checked ? [...selectedResources, resource] : selectedResources.filter(value => value !== resource);
		if (!checked) selectedWriteScopes = selectedWriteScopes.filter(scope => !scope.startsWith(`${resource}:`));
		if (error === 'resources' || error === 'writeScopes') error = null;
	}

	function toggleWriteScope(scope: WriteScope, checked: boolean) {
		selectedWriteScopes = checked ? [...selectedWriteScopes, scope] : selectedWriteScopes.filter(value => value !== scope);
		if (error === 'writeScopes') error = null;
	}

	function errorMessage(code: string | undefined, status: number): keyof typeof text.errors {
		switch (code) {
			case 'INVALID_CURRENT_PASSWORD': return 'password';
			case 'API_KEY_HTTPS_REQUIRED': return 'https';
			case 'API_KEYS_UNAVAILABLE':
			case 'PASSWORD_VERIFICATION_UNAVAILABLE': return 'unavailable';
			case 'INVALID_API_KEY_RESOURCES': return 'resources';
			case 'INVALID_API_KEY_WRITE_SCOPES': return 'writeScopes';
			case 'INVALID_API_KEY_NAME': return 'name';
			case 'API_KEY_ALREADY_REVOKED': return 'alreadyRevoked';
			default: return status === 429 ? 'limited' : status === 401 ? 'signIn' : 'request';
		}
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy || !action || issuedKey) return;
		const operation = action;
		const row = selected;
		const issue = operation === 'issue';
		if (!issue && !row) return;
		if (issue && !name.trim()) {
			error = 'name';
			document.getElementById('api-key-name')?.focus();
			return;
		}
		if (issue && !selectedResources.length) {
			error = 'resources';
			document.getElementById('api-key-resource-employees')?.focus();
			return;
		}
		busy = true;
		error = null;
		const target = issue ? path : `${path}/${encodeURIComponent(row!.id)}${operation === 'rotate' ? '/rotations' : ''}`;
		const body = issue ? {
			name, resources: selectedResources,
			...(selectedWriteScopes.length ? { writeScopes: selectedWriteScopes } : {}),
			expiresInDays: Number(expiresInDays), hourlyLimit: Number(hourlyLimit), currentPassword
		} : { currentPassword };
		try {
			const response = await fetch(target, {
				method: operation === 'revoke' ? 'DELETE' : 'POST', cache: 'no-store',
				headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
			});
			const result = await response.json() as KeyEnvelope;
			if (!response.ok) {
				error = errorMessage(result.error?.code, response.status);
				if (error === 'password') {
					currentPassword = '';
					await tick();
					document.getElementById('api-key-password')?.focus();
				}
				return;
			}
			currentPassword = '';
			if (operation === 'revoke') {
				close();
				await tick();
				addButton?.focus();
			} else if (result.data && !Array.isArray(result.data) && result.data.key) {
				issued = result.data;
				if (operation === 'rotate') returnFocus = addButton ?? null;
			} else {
				error = 'request';
			}
			void load(0);
		} catch {
			error = 'request';
		} finally {
			currentPassword = '';
			busy = false;
			if (error === 'writeScopes') {
				await tick();
				const checkedWrite = document.querySelector<HTMLInputElement>('#api-key-form input[id^="api-key-write-"]:checked');
				(checkedWrite ?? document.getElementById('api-key-resource-employees'))?.focus();
			}
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(issuedKey);
			copyState = 'copied';
		} catch {
			copyState = 'copyFailed';
			const field = document.getElementById('api-key-secret');
			if (field instanceof HTMLInputElement) { field.focus(); field.select(); }
		}
	}
</script>

{#snippet grants(row: KeyRow)}
	<dl class="key-grants">
		<div>
			<dt>{row.writeScopes?.length ? text.readAccess : text.readOnly}</dt>
			<dd>{row.resources.map(resource => text.resources[resource]).join(text.separator)}</dd>
		</div>
		{#if row.writeScopes?.length}
			<div>
				<dt>{text.writeAccess}</dt>
				<dd>
					<ul>
						{#each row.resources as resource (resource)}
							{@const operations = operationsForResource(resource).filter(operation => row.writeScopes?.includes(`${resource}:${operation}`))}
							{#if operations.length}
								<li><strong>{text.resources[resource]}</strong> {operations.map(operation => text.writeOperations[operation]).join(text.separator)}</li>
							{/if}
						{/each}
					</ul>
				</dd>
			</div>
		{/if}
	</dl>
{/snippet}

<div class="keys-card">
	<div class="toolbar"><AddButton bind:element={addButton} label={text.issue} onclick={event => open('issue', null, event)} /></div>
	{#if listFailed}
		<div class="empty" role="alert"><p>{text.errors.list}</p><ModalActionButton variant="secondary" label={text.retry} onclick={() => void load()} /></div>
	{:else if loading}
		<div class="empty"><LoadingSpinner /></div>
	{:else if keys.length === 0}
		<p class="empty">{text.empty}</p>
	{:else}
		<ul class="keys">
			{#each keys as row (row.id)}
				<li class="key-row">
					<div class="key-summary">
						<strong>{row.name}</strong>
						{@render grants(row)}
					</div>
					<dl class="key-metadata">
						<div><dt>{text.status}</dt><dd>{text.states[row.status]}</dd></div>
						<div><dt>{text.expires}</dt><dd>{formatTimestamp(row.expiresAt, $localization)}</dd></div>
						<div><dt>{text.lastUsed}</dt><dd>{formatTimestamp(row.lastUsedAt, $localization) || text.never}</dd></div>
					</dl>
					{#if row.status !== 'revoked'}
						<div class="row-actions">
							<ModalActionButton variant="secondary" size="field" label={text.rotate} ariaLabel={`${text.rotate} · ${row.name}`} onclick={event => open('rotate', row, event)} />
							<ModalActionButton variant="danger" size="field" label={text.revoke} ariaLabel={`${text.revoke} · ${row.name}`} onclick={event => open('revoke', row, event)} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if offset > 0 || hasMore}
			<div class="toolbar">
				<ModalActionButton variant="secondary" disabled={offset === 0} label={text.previous} onclick={() => void load(Math.max(0, offset - limit))} />
				<ModalActionButton variant="secondary" disabled={!hasMore} label={text.next} onclick={() => void load(offset + limit)} />
			</div>
		{/if}
	{/if}
</div>

{#snippet dialogActions()}
	{#if action}
		<ModalActionButton variant="secondary" label={messages.common.cancel} onclick={() => { close(); void tick().then(() => returnFocus?.focus()); }} disabled={busy} />
		<ModalActionButton type="submit" form="api-key-form" variant={action === 'revoke' || action === 'rotate' ? 'danger' : 'primary'} label={text[action]} disabled={busy} />
	{/if}
{/snippet}

{#if action}
	{#key Boolean(issuedKey)}
		<DetailModal
			title={issuedKey ? text.issued : text[action]} titleId="api-key-dialog-title"
			closeLabel={messages.common.close} closeDisabled={busy} compact
			dialogClass={action === 'issue' && !issuedKey ? 'personal-api-keys-dialog personal-api-keys-issue-dialog' : 'personal-api-keys-dialog'}
			{returnFocus} actions={issuedKey ? undefined : dialogActions}
			initialFocusSelector={issuedKey ? '.copy-icon-button' : action === 'issue' ? '#api-key-name' : '#api-key-password'}
			onClose={close}
		>
			{#if issued?.key}
				<div class="dialog-content">
					<p>{text.copyOnce}</p>
					<label for="api-key-secret">{text.secret}</label>
					<div class="secret-row">
						<input readonly id="api-key-secret" value={issuedKey} spellcheck="false" autocomplete="off" />
						<CopyIconButton label={text.copy} onclick={() => void copy()} />
					</div>
					{#if copyState}<p role="status">{text[copyState]}</p>{/if}
					{@render grants(issued)}
				</div>
			{:else}
			<form id="api-key-form" method="post" class="dialog-content" aria-labelledby="api-key-dialog-title" use:keepIssueDialogHeight onsubmit={submit}>
					{#if error && error !== 'resources' && error !== 'writeScopes' && error !== 'name'}
						<StatusNotice tone="error" message={text.errors[error]} onDismiss={() => { error = null; }} />
					{/if}
					{#if action === 'issue'}
						<FormInput label={text.name} field="api-key-name" value={name} required maxlength={120} disabled={busy} onValueChange={value => { name = value; if (error === 'name') error = null; }} error={error === 'name' ? text.errors.name : ''} />
						<fieldset disabled={busy} aria-describedby={error === 'resources' || error === 'writeScopes' ? 'api-key-scope-error' : undefined}>
							<legend>{text.scope}</legend>
							<div class="resource-options">
								{#each resources as resource (resource)}
									{@const readSelected = selectedResources.includes(resource)}
									<div>
										<FormCheckbox label={text.resources[resource]} field={`api-key-resource-${resource}`} checked={readSelected} onChange={checked => toggleResource(resource, checked)} />
										{#if readSelected}
											<fieldset class="write-options">
											<legend class="visually-hidden">{formatLocaleTemplate(text.resourceWriteAccess, text.resources[resource])}</legend>
												<div>
													{#each operationsForResource(resource) as operation (operation)}
														{@const scope = `${resource}:${operation}` as const}
														<FormCheckbox label={text.writeOperations[operation]} field={`api-key-write-${scope}`} checked={selectedWriteScopes.includes(scope)} onChange={checked => toggleWriteScope(scope, checked)} />
													{/each}
												</div>
											</fieldset>
										{/if}
									</div>
								{/each}
							</div>
							{#if error === 'resources' || error === 'writeScopes'}<p id="api-key-scope-error" class="error" role="alert">{text.errors[error]}</p>{/if}
						</fieldset>
						<div class="options">
							<FormInput label={text.expiryDays} field="api-key-days" type="number" min="1" max="90" required value={expiresInDays} disabled={busy} onValueChange={value => { expiresInDays = value; }} />
							<FormInput label={text.hourlyLimit} field="api-key-limit" type="number" min="1" max="10000" required value={hourlyLimit} disabled={busy} onValueChange={value => { hourlyLimit = value; }} />
						</div>
					{:else if selected}
						<p><strong>{selected.name}</strong></p>
						{#if action === 'rotate'}{@render grants(selected)}{/if}
						<p>{action === 'rotate' ? text.rotateEffect : text.revokeEffect}</p>
					{/if}
					<label class="password-field" for="api-key-password">{text.password}
						<input id="api-key-password" name="current-password" type="password" autocomplete="current-password" required maxlength="1024" bind:value={currentPassword} disabled={busy} />
					</label>
				</form>
			{/if}
		</DetailModal>
	{/key}
{/if}

<style>
	/* The settings content forms a stacking context below the fixed shell header. */
	:global(.app-modal-backdrop:has(> .personal-api-keys-dialog)) { --app-modal-top-gap:max(var(--sph-space-68px),env(safe-area-inset-top)); }
	:global(.app-modal.app-modal--compact.personal-api-keys-issue-dialog) { box-sizing:border-box; height:var(--api-key-issue-height,auto); }
	:global(.personal-api-keys-issue-dialog > .app-detail-body) { scrollbar-gutter:stable; overscroll-behavior-y:contain; }
	.visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
	.keys-card { display:grid; background:var(--surface); border:1px solid var(--border); border-radius:var(--sph-radius-6px); }
	.toolbar,.empty { margin:0; padding:var(--sph-space-16px); }
	.toolbar { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:var(--sph-space-8px); }
	.empty { color:var(--muted); border-block-start:1px solid var(--border-light); }
	.empty p { margin-block:0 var(--sph-space-8px); }
	.keys { padding:0; margin:0; list-style:none; }
	.key-row { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto; align-items:center; gap:var(--sph-space-16px); padding:var(--sph-space-12px) var(--sph-space-16px); border-block-start:1px solid var(--border-light); }
	.key-summary { display:grid; gap:var(--sph-space-4px); overflow-wrap:anywhere; min-width:0; }
	.key-metadata dt,.key-grants { font-size:var(--font-size-support); color:var(--muted); }
	.key-metadata,.key-grants { display:grid; margin:0; gap:var(--sph-space-8px); min-width:0; }
	.key-metadata { grid-template-columns:repeat(3,minmax(0,1fr)); }
	.key-metadata dd { margin:var(--sph-space-4px) 0 0; overflow-wrap:anywhere; }
	.key-grants dt { color:var(--text); font-weight:var(--sph-weight-500); }
	.key-grants dd,.key-grants ul { margin:0; }
	.key-grants ul { list-style:none; padding:0; }
	.key-grants li + li { margin-block-start:var(--sph-space-4px); }
	.key-grants li strong { font-weight:var(--sph-weight-500); margin-inline-end:var(--sph-space-4px); }
	.row-actions,.secret-row { display:flex; align-items:center; flex-wrap:wrap; gap:var(--sph-space-8px); }
	.dialog-content { display:grid; gap:var(--sph-space-14px); min-width:0; }
	.dialog-content p { margin:0; overflow-wrap:anywhere; }
	fieldset { min-width:0; border:0; margin:0; padding:0; }
	legend,.password-field,.dialog-content > label { color:var(--text); font-size:var(--font-size-support); font-weight:var(--sph-weight-500); }
	.resource-options,.options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--sph-space-8px); }
	.options { column-gap:var(--sph-space-16px); }
	.resource-options { align-items:start; padding-block-start:var(--sph-space-6px); }
	.resource-options :global(label) { min-block-size:32px; }
	.write-options { margin-inline-start:var(--sph-space-8px); padding-inline-start:var(--sph-space-12px); border-inline-start:1px solid var(--border); }
	.write-options div { display:flex; flex-wrap:wrap; column-gap:var(--sph-space-12px); }
	.password-field { display:grid; gap:var(--sph-space-6px); }
	.password-field input,.secret-row input { box-sizing:border-box; min-width:0; height:36px; padding:0 var(--sph-space-12px); border:1px solid var(--border); border-radius:var(--sph-radius-4px); color:var(--text); background:var(--surface); font:inherit; font-size:var(--font-size-body); }
	.password-field input:focus,.secret-row input:focus { outline:2px solid var(--action-primary); outline-offset:1px; }
	.secret-row input { flex:1 1 70%; }
	.error { color:var(--danger); font-size:var(--font-size-support); }
	@media(max-width:1050px) { .key-row { grid-template-columns:minmax(0,1fr); } }
	@media(max-width:700px) {
		.resource-options :global(label),.dialog-content :global(.form-input-field input),.password-field input,.secret-row input { min-height:44px; }
		.resource-options,.options { grid-template-columns:minmax(0,1fr); }
		.resource-options { row-gap:0; }
		.key-metadata { grid-template-columns:repeat(2,minmax(0,1fr)); }
	}
	@media(pointer:coarse) { .resource-options :global(label) { min-block-size:44px; } }
</style>
