<script lang="ts">
 import StatusSwitch from '#lib/components/StatusSwitch.svelte';
 import ActionButton from '#lib/components/ActionButton.svelte';
 import IconActionButton from '#lib/components/IconActionButton.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import FormTabs from '#lib/components/FormTabs.svelte';
 import InfoPopover from '#lib/components/InfoPopover.svelte';
 import { forgetDetailReturn } from '#lib/detail-modal-return.js';
	import '#lib/styles/table-scroll.css';
	import { tick } from 'svelte';
	import AddButton from '#lib/components/AddButton.svelte';
	import DiscardChangesDialog from '#lib/components/DiscardChangesDialog.svelte';
	import FormSection from '#lib/components/FormSection.svelte';
	import MasterList from '#lib/components/MasterList.svelte';
	import MasterRecordDetailModal from '#lib/components/MasterRecordDetailModal.svelte';
	import DetailActionButtons from '#lib/components/DetailActionButtons.svelte';
	import ModalBackdrop from '#lib/components/ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import { formSnapshot } from '#lib/modalForm.js';
	import { granularPermissionLabel } from '#lib/granular-permission-labels.js';

	import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
	import { systemSettingError, systemSettingReason } from '#lib/system-setting-errors.js';
	import { localization } from '#lib/localization.js';
	let text = $derived(localeMessages[$localization.displayLanguage].systemSettings);
	let common = $derived(localeMessages[$localization.displayLanguage].common);

	type PermissionScope = { code: string; scopeType: 'global' | 'own_branch' };
	type Role = { id: number; name: string; notes: string | null; createdAt: string; updatedAt: string; usageCount: number; permissionCodes: string[]; permissionScopes: PermissionScope[]; editablePermissionScopes: PermissionScope[]; defaultPermissionCodes?: string[] | null; isSystemManagement: boolean; isBranchAdministrator: boolean };
	type Permission = { code: string; category: string; systemAdministratorOnly: boolean; allowOwnBranch: boolean; branchAdministratorOnly?: boolean; branchAdministratorAllowed?: boolean; derived?: boolean; dependencies?: Record<'global' | 'own_branch', PermissionScope[]> };
	type RoleField = 'name';

	let { onNotice = (_messages: string[]) => undefined }: { onNotice?: (messages: string[]) => void } = $props();
	let list = $state<MasterList>();
	let selected = $state<Role | null>(null);
	let isAdding = $state(false);
	let detailRole = $state<Role | null>(null);
	let detailBeforeEdit = $state<Role | null>(null);
	let name = $state('');
	let notes = $state('');
	let errors = $state<Partial<Record<RoleField, string>>>({});
	let formError = $state('');
	let saving = $state(false);
	let dialogElement = $state<HTMLDialogElement>();
	let returnFocus = $state<HTMLElement | null>(null);
	let initialSnapshot = $state('');
	let confirmingDiscard = $state(false);
	let reorderError = $state('');
	let permissions = $state<Permission[]>([]);
	let editingPermissions = $derived(permissions.filter(permission => selected?.isBranchAdministrator ? permission.branchAdministratorAllowed : !permission.branchAdministratorOnly));
	let selectedCodes = $state<string[]>([]);
	let scopeByCode = $state<Record<string, 'global' | 'own_branch'>>({});
	let selectedScopes = $derived(selectedCodes.map((code) => ({ code, scopeType: scopeByCode[code] ?? 'global' })).sort((a, b) => a.code.localeCompare(b.code)));
	let effectiveScopes = $derived.by(() => {
  const result: Record<string, 'global' | 'own_branch'> = {};
  const pending: PermissionScope[] = [...selectedScopes];
  while (pending.length) {
   const entry = pending.shift()!;
   if (result[entry.code] === 'global' || result[entry.code] === entry.scopeType) continue;
   result[entry.code] = entry.scopeType;
   pending.push(...(permissions.find(p => p.code === entry.code)?.dependencies?.[entry.scopeType] ?? []));
  }
  return result;
 });
 let dependencyCodes = $derived(new Set(selectedScopes.flatMap(entry => permissions.find(p => p.code === entry.code)?.dependencies?.[entry.scopeType].map(d => d.code) ?? [])));
	let permissionError = $state('');
	let deleteError = $state('');
	let removing = $state(false);
	let hasUnsavedChanges = $derived((Boolean(selected) || isAdding) && initialSnapshot !== '' && formSnapshot({ name, notes }) !== initialSnapshot);
	let permissionsChanged = $derived.by(() => {
		if (!selected && !isAdding) return false;
		const scopes = selected?.editablePermissionScopes ?? [];
		const byCode = (a: PermissionScope, b: PermissionScope) => a.code.localeCompare(b.code);
		const sortedScopes = typeof scopes.toSorted === 'function' ? scopes.toSorted(byCode) : [...scopes].sort(byCode);
		return JSON.stringify(selectedScopes) !== JSON.stringify(sortedScopes);
	});
	let defaultEditablePermissionCodes = $derived((selected?.defaultPermissionCodes ?? []).filter((code) => editingPermissions.some((permission) => permission.code === code && !permission.derived)));
	const defaultScope = (code: string): 'global' | 'own_branch' => selected?.isBranchAdministrator && permissions.find(permission => permission.code === code)?.allowOwnBranch ? 'own_branch' : 'global';
	let atDefaultPermissions = $derived(JSON.stringify(selectedScopes) === JSON.stringify(defaultEditablePermissionCodes.map((code) => ({ code, scopeType: defaultScope(code) })).sort((a, b) => a.code.localeCompare(b.code))));
	let permissionLabels = $derived<Record<string, string>>({
		'system.manage': text.permissionSystemManage,
		'employees.read': text.permissionEmployeeRead, 'employees.manage': text.permissionEmployeeManage,
		'masters.read': text.permissionMasterRead, 'masters.manage': text.permissionMasterManage,
		'branches.manage': text.permissionBranchManage,
		'calendars.read': text.permissionCalendarRead, 'calendars.assign': text.permissionCalendarAssign,
		'assets.read': text.permissionAssetRead, 'assets.manage': text.permissionAssetManage,
		'assets.credentials.read': text.permissionCredentialRead, 'assets.credentials.write': text.permissionCredentialWrite,
		'software.read': text.permissionSoftwareRead, 'software.manage': text.permissionSoftwareManage,
		'software.keys.read': text.permissionSoftwareKeyRead, 'software.keys.write': text.permissionSoftwareKeyWrite,
		'roles.read': text.permissionRoleRead
	});
	let categoryLabels = $derived<Record<string, string>>({ projects:$localization.displayLanguage==='ja'?'プロジェクト':'Projects',workflows:$localization.displayLanguage==='ja'?'ワークフロー':'Workflows',schedule:$localization.displayLanguage==='ja'?'スケジュール':'Schedule',notifications:$localization.displayLanguage==='ja'?'通知':'Notifications',employees: text.permissionEmployees, masters: text.permissionMasters, calendars: text.permissionCalendars, assets: text.permissionAssets, software: text.permissionSoftware, system: text.permissionSystem, books: $localization.displayLanguage === 'ja' ? '書籍' : 'Books', other: text.permissionOther });
	let permissionDescriptions = $derived<Record<string, string>>({
		'system.manage': text.permissionSystemManageHelp,
		'employees.read': text.permissionEmployeeReadHelp, 'employees.manage': text.permissionEmployeeManageHelp,
		'masters.read': text.permissionMasterReadHelp, 'masters.manage': text.permissionMasterManageHelp,
		'branches.manage': text.permissionBranchManageHelp,
		'calendars.read': text.permissionCalendarReadHelp, 'calendars.assign': text.permissionCalendarAssignHelp,
		'assets.read': text.permissionAssetReadHelp, 'assets.manage': text.permissionAssetManageHelp,
		'assets.credentials.read': text.permissionCredentialReadHelp, 'assets.credentials.write': text.permissionCredentialWriteHelp,
		'software.read': text.permissionSoftwareReadHelp, 'software.manage': text.permissionSoftwareManageHelp,
		'software.keys.read': text.permissionSoftwareKeyReadHelp, 'software.keys.write': text.permissionSoftwareKeyWriteHelp,
		'roles.read': text.permissionRoleReadHelp
	});
	const permissionCategoryByCode: Record<string, string> = {
		'employees.read': 'employees', 'employees.manage': 'employees',
		'masters.read': 'masters', 'masters.manage': 'masters', 'branches.manage': 'masters',
		'calendars.read': 'calendars', 'calendars.assign': 'calendars',
		'assets.read': 'assets', 'assets.manage': 'assets', 'assets.credentials.read': 'assets', 'assets.credentials.write': 'assets',
		'software.read': 'software', 'software.manage': 'software', 'software.keys.read': 'software', 'software.keys.write': 'software',
		'roles.read': 'system', 'system.manage': 'system'
	};
	const detailCategories = ['employees', 'masters', 'calendars', 'schedule', 'notifications', 'workflows', 'projects', 'assets', 'software', 'books', 'system', 'other'];
	const knownPermissionCodes = Object.keys(permissionCategoryByCode);
	function permissionCategory(code: string): string {
		const fromCatalog = permissions.find((permission) => permission.code === code)?.category;
		if (fromCatalog) return fromCatalog;
		if (permissionCategoryByCode[code]) return permissionCategoryByCode[code];
		if (/^(branches|rooms|storage)\./.test(code)) return 'masters';
		if (/^(financial|roles|system)\./.test(code)) return 'system';
		return detailCategories.includes(code.split('.')[0]) ? code.split('.')[0] : 'other';
	}
	function availableScopes(code: string): Array<'global' | 'own_branch'> {
		return permissions.find((permission) => permission.code === code)?.allowOwnBranch || detailRole?.permissionScopes.some((entry) => entry.code === code && entry.scopeType === 'own_branch')
			? ['global', 'own_branch'] : ['global'];
	}
	let detailPermissionGroups = $derived(detailCategories.map((category) => ({
		category,
		codes: [...new Set([...knownPermissionCodes, ...permissions.map((permission) => permission.code), ...(detailRole?.permissionCodes ?? [])])]
			.filter((code) => permissionCategory(code) === category)
	})).filter((group) => group.codes.length > 0));

	async function loadPermissions() {
		try {
			const response = await fetch('/v1/permissions');
			if (!response.ok) throw new Error();
			const body = await response.json() as { data?: { permissions?: Permission[] } };
			permissions = body.data?.permissions ?? [];
		} catch { permissionError = text.permissionLoadFailed; }
	}

	let columns = $derived([
		{ key: 'name', label: text.name, width: 90, value: (item: Role) => item.name }
	]);

	function openEdit(item: Role, trigger: HTMLElement | null) {
		if (item.isSystemManagement) return;
		returnFocus = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
		selected = item;
		isAdding = false;
		selectedCodes = item.editablePermissionScopes.map(({ code }) => code);
		scopeByCode = Object.fromEntries(item.editablePermissionScopes.map(({ code, scopeType }) => [code, scopeType]));
		permissionError = '';
		if (!permissions.length) void loadPermissions();
		name = item.name;
		notes = item.notes ?? '';
		errors = {};
		formError = '';
		confirmingDiscard = false;
		initialSnapshot = formSnapshot({ name, notes });
		void tick().then(() => dialogElement?.querySelector<HTMLInputElement>('[name="name"]')?.focus());
	}

	function openAdd() {
		detailBeforeEdit = null;
		returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		selected = null;
		isAdding = true;
		name = '';
		notes = '';
		selectedCodes = [];
		scopeByCode = {};
		errors = {};
		formError = '';
		permissionError = '';
		confirmingDiscard = false;
		initialSnapshot = formSnapshot({ name, notes });
		void loadPermissions();
		void tick().then(() => dialogElement?.querySelector<HTMLInputElement>('[name="name"]')?.focus());
	}

	function closeImmediately() {
		if (saving) return;
		confirmingDiscard = false;
		const detail = detailBeforeEdit;
		detailBeforeEdit = null;
		selected = null;
		isAdding = false;
		initialSnapshot = '';
		if (detail) detailRole = detail;
		else void tick().then(() => returnFocus?.focus());
	}

	function requestClose() {
		if (saving) return;
		if (hasUnsavedChanges || permissionsChanged) { confirmingDiscard = true; return; }
		closeImmediately();
	}

	function updateName(value: string) {
		name = value;
		if (errors.name) errors = {};
		if (!Object.keys(errors).length) formError = '';
	}

	function validate() {
		const next: Partial<Record<RoleField, string>> = {};
		if (!name.trim()) next.name = text.nameRequired;
		else if (name.trim().length > 128) next.name = text.nameLength;
		errors = next;
		if (!Object.keys(next).length) return true;
		formError = text.correctFields;
		void tick().then(() => dialogElement?.querySelector<HTMLInputElement>('[name="name"]')?.focus());
		return false;
	}

	async function save() {
		if (saving) return;
		if ((!selected && !isAdding) || selected?.isSystemManagement || (!isAdding && !hasUnsavedChanges && !permissionsChanged) || !validate()) return;
		saving = true;
		formError = '';
		const creating = isAdding;
		try {
			const updatingRoleInfo = hasUnsavedChanges;
			const updatingPermissions = permissionsChanged;
			const response = await fetch(isAdding ? '/v1/roles' : updatingPermissions ? `/v1/roles/${selected?.id}/permissions` : `/v1/roles/${selected?.id}`, {
				method: isAdding ? 'POST' : updatingPermissions ? 'PUT' : 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(isAdding ? { name: name.trim(), notes, permissionScopes: selectedScopes } : updatingPermissions
					? { permissionScopes: selectedScopes, expectedUpdatedAt: selected?.updatedAt, ...(updatingRoleInfo ? { name: name.trim(), notes } : {}) }
					: { name: name.trim(), notes })
			});
			if (!response.ok) {
				const payload = await response.json().catch(() => null) as { error?: { code?: string; details?: Array<{ field?: string; reason: string }> } } | null;
				errors = Object.fromEntries((payload?.error?.details ?? []).flatMap((detail) => detail.field === 'name' ? [['name', systemSettingReason(detail.reason, text, 'role')]] : []));
				formError = response.status === 403 ? text.roleForbidden
					: payload?.error?.code === 'STALE_ROLE' ? text.permissionConflict
					: payload?.error?.code === 'PERMISSION_DEPENDENCY' ? text.permissionDependency
					: systemSettingError(payload?.error?.code, response.status, text, 'role', isAdding ? text.roleCreateFailed : updatingPermissions ? text.permissionSaveFailed : text.roleSaveFailed);
				if (errors.name) void tick().then(() => dialogElement?.querySelector<HTMLInputElement>('[name="name"]')?.focus());
				return;
			}
			// Unpaged lists keep their old rows during refresh. Keep the editor
			// open until the saved role can be reopened from the updated rows.
			await list?.refresh();
			selected = null;
			detailBeforeEdit = null;
			isAdding = false;
			initialSnapshot = '';
			onNotice([
				...(creating ? [text.roleCreated] : updatingRoleInfo ? [text.roleInfoSaved] : []),
				...(!creating && updatingPermissions ? [text.rolePermissionsSaved] : [])
			]);
			void tick().then(() => returnFocus?.focus());
		} catch {
			formError = isAdding ? text.roleCreateRetry : text.roleSaveRetry;
		} finally {
			saving = false;
		}
	}

	async function remove(item: Role) {
		if (removing || item.isSystemManagement || !confirm(formatLocaleTemplate(text.deleteConfirm, item.name))) return;
		removing = true;
		deleteError = '';
		if (detailRole?.id === item.id) detailRole = null;
		try {
			const response = await fetch(`/v1/roles/${item.id}`, { method: 'DELETE' });
			if (!response.ok) {
				const payload = await response.json().catch(() => null) as { error?: { code?: string } } | null;
				deleteError = payload?.error?.code === 'RESOURCE_IN_USE' ? text.roleInUse
					: response.status === 403 ? text.roleForbidden
					: systemSettingError(payload?.error?.code, response.status, text, 'role', text.roleDeleteFailed);
				return;
			}
			selected = null; isAdding = false; detailBeforeEdit = null; onNotice([text.roleDeleted]);
			await list?.refresh();
		} catch { deleteError = text.roleDeleteFailed; }
		finally { removing = false; }
	}

	function togglePermission(code: string, scopeType: 'global' | 'own_branch', checked: boolean) {
		if (checked) {
   selectedCodes = [...new Set([...selectedCodes, code])];
   scopeByCode = { ...scopeByCode, [code]: scopeType };
  } else if (scopeType === 'global' && permissions.find(permission => permission.code === code)?.allowOwnBranch) {
   scopeByCode = { ...scopeByCode, [code]: 'own_branch' };
  } else selectedCodes = selectedCodes.filter(selected => selected !== code);
		permissionError = '';
	}

	function resetPermissionsToDefault() {
		if (!selected?.defaultPermissionCodes || saving) return;
		selectedCodes = [...defaultEditablePermissionCodes];
		scopeByCode = Object.fromEntries(selectedCodes.map((code) => [code, defaultScope(code)]));
		permissionError = '';
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || confirmingDiscard || (!selected && !isAdding) || !dialogElement) return;
		if (event.key === 'Escape') { event.preventDefault(); requestClose(); return; }
		if (event.key !== 'Tab') return;
		const focusable = [...dialogElement.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled])')].filter((item) => item.getClientRects().length);
		const first = focusable[0], last = focusable.at(-1);
		if (!first || !last) return;
		if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
		else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
	}
</script>

{#snippet listActions()}<AddButton label={text.addRole} onclick={openAdd} />{/snippet}

<svelte:window onkeydown={handleWindowKeydown} />

{#if reorderError}<StatusNotice message={reorderError} tone="error" onDismiss={() => reorderError = ''} />{/if}
{#if deleteError}<StatusNotice message={deleteError} tone="error" onDismiss={() => deleteError = ''} />{/if}
<MasterList bind:this={list} endpoint="/v1/roles" title={text.roles} listHeading="" description={text.rolesDescription} {columns} canManage canDetail headerActions={listActions} initialSortBy="sortOrder" unpaged hideColumnHeaders showNameIcon usageLabel={(count) => formatLocaleTemplate(text.roleAssignments, count)} minTableWidth={0} reorderEndpoint="/v1/system-setting-orders/roles" reorderHint={text.reorderHint} reorderSavingLabel={text.reorderSaving} onReorderError={(reason) => reorderError = reason === 'conflict' ? text.reorderConflict : reason === 'forbidden' ? text.reorderForbidden : text.reorderFailed} onDetail={(item, trigger) => { forgetDetailReturn(trigger, 'role-detail-title'); detailRole = item as Role; returnFocus = trigger; if (!permissions.length) void loadPermissions(); }} emptyLabel={text.noRoles} />

{#if detailRole}<MasterRecordDetailModal tabbed detailsLabel={text.permissionHeading} title={`${text.roles} ${common.detail}`} titleId="role-detail-title" sectionTitle={common.basicInformation} closeLabel={common.close} {returnFocus} endpoint="/v1/roles" itemId={detailRole.id} fields={[{ key: 'name', label: text.name, value: detailRole.name }, { key: 'notes', label: text.notes, value: detailRole.notes }]} hiddenHistoryFields={['sortOrder']} onClose={() => detailRole = null}>
	{#snippet headerActions()}{#if detailRole && !detailRole.isSystemManagement}<DetailActionButtons editing={false} editLabel={common.edit} deleteLabel={common.delete} disabled={removing} onEdit={() => { const item = detailRole!; const row = returnFocus; detailBeforeEdit = item; detailRole = null; openEdit(item, row); }} onDelete={() => void remove(detailRole!)} />{/if}{/snippet}
	{#snippet details()}
		<section class="app-detail-section"><h3>{text.permissionHeading}</h3><p class="role-permission-description">{text.permissionAssignedDescription}</p>
			<div class="role-permission-table-wrap app-table-scroll app-table-scroll--bounded"><table class="role-permission-table role-permission-table--scoped"><thead><tr><th scope="col">{text.permissionColumn}</th><th scope="col">{text.permissionGlobalColumn}</th><th scope="col">{text.permissionOwnBranchColumn}</th></tr></thead>
				{#each detailPermissionGroups as group}
					<tbody><tr class="role-permission-category"><th scope="rowgroup" colspan="3">{categoryLabels[group.category]}</th></tr>
						{#each group.codes as code}
							{@const globalAllowed = detailRole?.permissionScopes.some((item) => item.code === code && item.scopeType === 'global') ?? false}
							{@const ownApplicable = availableScopes(code).includes('own_branch')}
							{@const ownAllowed = ownApplicable && (detailRole?.permissionScopes.some((item) => item.code === code) ?? false)}
							<tr><th scope="row"><div class="role-permission-name"><span>{permissionLabels[code] ?? granularPermissionLabel(code, $localization.displayLanguage)}</span>{#if permissionDescriptions[code]}<InfoPopover label={permissionLabels[code] ?? granularPermissionLabel(code, $localization.displayLanguage)} showHeading={false}><p>{permissionDescriptions[code]}</p></InfoPopover>{/if}</div></th><td><span class:allowed={globalAllowed} class="role-permission-state">{globalAllowed ? text.permissionAllowed : text.permissionNotAllowed}</span></td><td><span class:allowed={ownAllowed} class:unavailable={!ownApplicable} class="role-permission-state">{ownApplicable ? ownAllowed ? text.permissionAllowed : text.permissionNotAllowed : text.permissionNotApplicable}</span></td></tr>
						{/each}
					</tbody>
				{/each}
			</table></div>
		</section>
	{/snippet}
</MasterRecordDetailModal>{/if}

{#if selected || isAdding}
	<ModalBackdrop>
		<dialog bind:this={dialogElement} class="role-dialog app-modal app-modal--compact" open aria-modal="true" aria-labelledby="role-dialog-title">
			<header><h2 id="role-dialog-title">{isAdding ? text.addRole : text.editRole}</h2><ModalMove/><IconActionButton class="app-modal-close" type="button" aria-label={text.closeRoleDialog} disabled={saving} onclick={requestClose} data-button-scope="button-ff387708e7"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></IconActionButton></header>
			<form class="app-modal-form" novalidate onsubmit={(event) => { event.preventDefault(); void save(); }}>
				<div class="app-modal-form-body role-form-body">{#if deleteError}<StatusNotice message={deleteError} tone="error" onDismiss={()=>deleteError=''} />{/if}<FormTabs label={text.roles} kind="role">
					{#if formError}<StatusNotice title={text.roleSaveHeading} message={formError} tone="error" onDismiss={() => formError = ''} />{/if}
					<div data-form-panel="basic">
<FormSection title={text.roleInformation} framed columns={2}>
						<label><span>{text.name} <span class="required" aria-hidden="true">*</span></span><input name="name" value={name} readonly={saving} required maxlength="128" class:invalid={Boolean(errors.name)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'role-name-error' : undefined} oninput={(event) => updateName(event.currentTarget.value)} />{#if errors.name}<span class="field-error" id="role-name-error" role="alert">{errors.name}</span>{/if}</label>
						<label class="wide"><span>{text.notes}</span><textarea name="notes" bind:value={notes} readonly={saving} maxlength="5000"></textarea></label>
					</FormSection>
</div><div data-form-panel="permissions">
<FormSection hideTitle title={text.permissionHeading} framed columns={2}>
						<div class="permission-section wide">
							{#if selected?.defaultPermissionCodes}<div class="permission-actions"><ActionButton class="permission-reset-button" type="button" disabled={saving || atDefaultPermissions} onclick={resetPermissionsToDefault} variant="secondary" data-button-scope="button-ff387708e7">{text.resetPermissionsToDefault}</ActionButton></div>{/if}
		{#each ['employees', 'masters', 'calendars', 'schedule', 'notifications', 'workflows', 'projects', 'assets', 'software', 'books', 'system'] as category}
							{#if editingPermissions.some((permission) => permission.category === category)}
								<fieldset><legend>{categoryLabels[category]}</legend><div class="role-permission-table-wrap app-table-scroll app-table-scroll--bounded"><table class="role-permission-table role-permission-table--scoped"><thead><tr><th scope="col">{text.permissionColumn}</th><th scope="col">{text.permissionGlobalColumn}</th><th scope="col">{text.permissionOwnBranchColumn}</th></tr></thead><tbody>
									{#each editingPermissions.filter((permission) => permission.category === category) as permission}
										{@const globalEnabled = effectiveScopes[permission.code] === 'global'}
										{@const ownEnabled = Boolean(effectiveScopes[permission.code])}
										<tr data-permission-code={permission.code}><th scope="row">{permissionLabels[permission.code] ?? granularPermissionLabel(permission.code, $localization.displayLanguage)}{#if permission.derived || (dependencyCodes.has(permission.code) || Boolean(effectiveScopes[permission.code]) && !selectedCodes.includes(permission.code))}<small>{$localization.displayLanguage === 'ja' ? '必要な補助権限（自動付与）' : 'Required permission (automatic)'}</small>{/if}{#if permissionDescriptions[permission.code]}<small>{permissionDescriptions[permission.code]}</small>{/if}</th><td><StatusSwitch width={48} checked={globalEnabled} label={`${permissionLabels[permission.code] ?? granularPermissionLabel(permission.code, $localization.displayLanguage)}: ${text.permissionGlobalColumn}`} disabled={saving || Boolean(selected?.isBranchAdministrator && permission.allowOwnBranch) || permission.systemAdministratorOnly || permission.derived || (dependencyCodes.has(permission.code) || Boolean(effectiveScopes[permission.code]) && !selectedCodes.includes(permission.code))} onclick={() => togglePermission(permission.code, 'global', !globalEnabled)} data-button-scope="button-ff387708e7"/></td><td>{#if permission.allowOwnBranch}<StatusSwitch width={48} checked={ownEnabled} label={`${permissionLabels[permission.code] ?? granularPermissionLabel(permission.code, $localization.displayLanguage)}: ${text.permissionOwnBranchColumn}`} disabled={saving || permission.systemAdministratorOnly || permission.derived || (dependencyCodes.has(permission.code) || Boolean(effectiveScopes[permission.code]) && !selectedCodes.includes(permission.code)) || globalEnabled} onclick={() => togglePermission(permission.code, 'own_branch', !ownEnabled)} data-button-scope="button-ff387708e7"/>{:else}<span class="role-permission-state unavailable">{text.permissionNotApplicable}</span>{/if}</td></tr>
									{/each}
								</tbody></table></div></fieldset>
							{/if}
						{/each}
						{#if permissionError}<StatusNotice message={permissionError} tone="error" onDismiss={() => permissionError = ''} />{/if}
						</div>
					</FormSection>
</div></FormTabs></div>
				<footer class="app-modal-footer">{#if selected && !selected.isSystemManagement}<ModalActionButton class="app-danger-action editor-delete" type="button" disabled={saving} onclick={()=>void remove(selected!)} variant="danger" data-button-scope="button-ff387708e7">{common.delete}</ModalActionButton>{/if}<ModalActionButton class="secondary" type="button" disabled={saving} onclick={requestClose} variant="secondary" data-button-scope="button-ff387708e7">{common.cancel}</ModalActionButton><ModalActionButton class="app-primary-action" type="submit" disabled={saving || (!isAdding && !hasUnsavedChanges && !permissionsChanged)} variant="primary" data-button-scope="button-ff387708e7">{saving ? common.saving : isAdding ? text.createRole : common.saveChanges}</ModalActionButton></footer>
			</form>
		</dialog>
	</ModalBackdrop>
	{#if confirmingDiscard}<DiscardChangesDialog onContinue={() => confirmingDiscard = false} onDiscard={closeImmediately} />{/if}
{/if}

<style>
	.role-permission-name{display:flex;align-items:center;gap:var(--sph-space-6px)}.role-permission-name>span{min-width:0}
	:global(.permission-reset-button[data-button-scope="button-ff387708e7"]){height:32px;min-height:32px;padding:0 var(--sph-space-12px);background:var(--surface)!important;color:var(--text-secondary)!important;border:1px solid var(--border);border-radius:var(--sph-radius-4px);font-size:var(--font-size-support);font-weight:var(--sph-weight-500);line-height:var(--sph-leading-1);white-space:nowrap}
	:global(.permission-reset-button:hover:not(:disabled)[data-button-scope="button-ff387708e7"]){background:var(--surface-hover,var(--surface-secondary))!important;color:var(--text)!important}
	:global(.permission-reset-button:focus-visible[data-button-scope="button-ff387708e7"]){outline:2px solid var(--action-primary);outline-offset:2px}
	:global(.permission-reset-button:disabled[data-button-scope="button-ff387708e7"]){cursor:not-allowed;opacity:.6}
	.role-dialog,:global(dialog[aria-labelledby="role-detail-title"]){width:min(100%,650px)}.role-form-body{grid-template-columns:1fr}
	.permission-section{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:var(--sph-space-12px)}
	.permission-actions{justify-self:end}
	.permission-section fieldset{min-width:0;border:1px solid var(--border-light);border-radius:var(--sph-radius-5px);padding:var(--sph-space-10px)}
	.permission-section legend{font-weight:var(--sph-weight-600);padding:0 var(--sph-space-4px)}
	.role-permission-description{margin:0 0 var(--sph-space-16px);color:var(--text-secondary)}.role-permission-table-wrap{max-width:100%;overflow-x:auto}.role-permission-table{width:100%;border-collapse:collapse;table-layout:fixed;color:var(--text-secondary)}.role-permission-table th,.role-permission-table td{padding:var(--sph-space-10px) var(--sph-space-8px);border-bottom:1px solid var(--border-light);text-align:left;vertical-align:top;overflow-wrap:anywhere}.role-permission-table thead th{background:var(--surface-secondary);color:var(--muted);font-size:var(--font-size-support);font-weight:var(--sph-weight-700)}.role-permission-table thead th:last-child,.role-permission-table td{width:104px;text-align:center}.role-permission-table tbody th[scope="row"]{font-weight:var(--sph-weight-500)}.role-permission-table tbody small{display:block;margin-top:var(--sph-space-3px);color:var(--muted);font-size:var(--font-size-support);font-weight:var(--sph-weight-400);line-height:var(--sph-leading-1-4)}.role-permission-table .role-permission-category th{background:var(--surface-secondary);color:var(--text);font-weight:var(--sph-weight-700)}
	.role-permission-state{display:inline-flex;justify-content:center;align-items:center;max-width:100%;padding:var(--sph-space-2px) var(--sph-space-6px);border:1px solid var(--border-light);border-radius:var(--sph-radius-4px);background:var(--surface-secondary);color:var(--text-secondary);font-size:var(--font-size-support);font-weight:var(--sph-weight-600);line-height:var(--sph-leading-1-3)}.role-permission-state.allowed{border-color:color-mix(in srgb,var(--action-primary) 25%,var(--border));background:color-mix(in srgb,var(--action-primary) 10%,var(--surface));color:var(--action-primary)}.role-permission-state.unavailable{border-color:transparent;background:transparent;color:var(--muted);font-weight:var(--sph-weight-400)}
	.role-permission-table--scoped thead th:nth-child(n+2){width:104px;text-align:center}
	@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.role-permission-table{min-width:380px}.role-permission-table thead th:last-child,.role-permission-table td{width:100px}.role-permission-table th,.role-permission-table td{padding:var(--sph-space-9px) var(--sph-space-6px)}.role-permission-table--scoped thead th:nth-child(n+2){width:100px}}
</style>
