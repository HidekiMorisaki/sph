<script lang="ts">
	import { containDialogTab, isTopDialog } from '#lib/dialog-focus.js';
 import IconActionButton from '#lib/components/IconActionButton.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import type { Snippet } from 'svelte';
 import EmployeeDepartureModal, { type ReturnConfirmation } from './EmployeeDepartureModal.svelte';
 import EmployeeWorkforceSection from './EmployeeWorkforceSection.svelte';
 import WorkforceRecordModal from './WorkforceRecordModal.svelte';
 import type { RecordContext } from '#lib/workforce.js';
 import FormTabs from '#lib/components/FormTabs.svelte';
	import { localeMessages } from '#lib/locale-messages.js';
	import { onMount, tick } from 'svelte';
	import { employeeFieldError, employeeSaveError } from '#lib/employee-messages.js';
	import { apiData } from '#lib/api.js';
	import type { Team } from '#lib/teams.js';
	import type { Employee, EmployeeMaster, EmployeeRole } from '#lib/employees.js';
	import { genderOptions, localization, personNameFields } from '#lib/localization.js';
	import { formSnapshot } from '#lib/modalForm.js';
	import DatePicker from './DatePicker.svelte';
	import DiscardChangesDialog from './DiscardChangesDialog.svelte';
	import ControlButton from './ControlButton.svelte';
	import FormSection from './FormSection.svelte';
	import ModalBackdrop from './ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
	import SearchSelect from './SearchSelect.svelte';
	import SearchMultiSelect from './SearchMultiSelect.svelte';
	import StatusNotice from './StatusNotice.svelte';
	import PostalLookup from './PostalLookup.svelte';
	import { addressLabels, validPostalCode, type AddressCountry, type PostalCandidate } from '#lib/postal-address.js';

	let commonText = $derived(localeMessages[$localization.displayLanguage].common);
	let text = $derived(localeMessages[$localization.displayLanguage].employees);
	let nameFields = $derived(personNameFields($localization));

	type Mode = 'create' | 'admin-edit';
	type DateField = 'birthDate' | 'hiredAt' | 'retiredAt';
	type SelectField = 'gender' | 'bloodType' | 'primaryDepartmentId' | 'groupId' | 'employmentTypeId' | 'branchId';
	type SelectOption = { value: string; label: string; searchTerms?: string[] };
	type ApiErrorDetail = { field?: string; reason: string };
	type ApiErrorPayload = { error?: { code?: string; message?: string; details?: ApiErrorDetail[] } };
	type SavedEmployee = Employee;

	let {
		mode,
		employee = null,
		masters = {},
		roles = [],
		teamOptions = [],
		canManageTeamMemberships = false,
		teamsReady = false,
		canManageSystemSettings = false,
		canAssignEmployeeRoles = true,
		onDelete, extraActions, canEditEmployee = true, deleteError = '',
		returnFocus = null,
		onClose,
		onSaved
	}: {
		mode: Mode;
		employee?: Employee | null;
		masters?: Record<string, EmployeeMaster[]>;
		roles?: EmployeeRole[];
		teamOptions?: Team[];
		canManageTeamMemberships?: boolean;
		teamsReady?: boolean;
		canManageSystemSettings?: boolean;
		canAssignEmployeeRoles?: boolean;
		onDelete?: () => void;
		canEditEmployee?: boolean; deleteError?: string;
		extraActions?: Snippet;
		returnFocus?: HTMLElement | null;
		onClose: () => void;
		onSaved: (employee: SavedEmployee) => void | Promise<void>;
	} = $props();

	let workforceContext = $state<RecordContext | null>(null);
	let departureReturnFocus: HTMLElement | null = null;
 let departureOpen=$state(false);
	let skillsEditor = $state<EmployeeWorkforceSection>();
	let participationEditor = $state<EmployeeWorkforceSection>();
	const bloodTypes = ['A', 'B', 'AB', 'O'];
	const blank = () => ({
		employeeCode: '', firstName: '', middleName: '', lastName: '', nameKana: '', birthDate: '', gender: '', bloodType: '',
		countryCode: 'JP' as AddressCountry, postalCode: '', prefecture: '', city: '', streetAddress: '', buildingName: '', mobilePhone: '', email: '',
		hiredAt: '', teamIds: [] as string[], departmentIds: [] as string[], primaryDepartmentId: '', groupId: '', positionIds: [] as string[], employmentTypeId: '', branchId: '', retiredAt: '', notes: '', roleIds: [] as string[]
	});
	type Form = ReturnType<typeof blank>;

	let dialogElement = $state<HTMLDialogElement>();
	let form = $state(blank());
	let missingFields = $state<string[]>([]);
	let fieldErrors = $state<Record<string, string>>({});
	let formError = $state<{ code?: string; status: number } | 'saveConnectionFailed' | null>(null);
	let saving = $state(false);
	let activeDateField = $state<DateField | null>(null);
	let originalFields = $state<Record<string, string>>({});
	const changedLabel = $derived($localization.displayLanguage === 'ja' ? '変更あり' : 'Changed');
	$effect(() => {
		if (!dialogElement || !initialSnapshot) return;
		for (const [field, value] of Object.entries(form)) {
			const changed = originalFields[field] !== formSnapshot(value);
			const control = dialogElement.querySelector<HTMLElement>(field === 'roleIds' ? '.roles-field' : `[data-field="${field}"],input[name="${field}"],textarea[name="${field}"]`);
			if (control) control.toggleAttribute('data-edited', changed);
		}
	});
	function jumpToSection(button: HTMLElement, index: number) {
		const section = button.closest('fieldset')?.querySelectorAll<HTMLElement>('.app-form-section')[index];
		if (!section) return;
		section.querySelector<HTMLElement>('.app-form-section-grid :is(input:not([type=hidden]),button[role=combobox],textarea):not(:disabled)')?.focus({preventScroll:true});
		const body = section.closest<HTMLElement>('.app-modal-form-body');
		const tabs = section.closest('.form-tabs')?.querySelector('.form-tabs-card');
		if (body && tabs) body.scrollTop += section.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom - 12;
	}
	let initialSnapshot = $state('');
	let confirmingDiscard = $state(false);
	let genders = $derived(genderOptions($localization));
	let addressText = $derived(addressLabels(form.countryCode, $localization.displayLanguage));
	let availableGroups = $derived((masters['employee-groups'] ?? []).filter((item) => item.departmentId != null && String(item.departmentId) === form.primaryDepartmentId));
	let selectedDepartmentOptions = $derived((masters.departments ?? []).filter((item) => form.departmentIds.includes(String(item.id))).map((item) => ({ value: String(item.id), label: item.name })));
	let hasDraftChanges = $derived(initialSnapshot !== '' && formSnapshot(adminPayload()) !== initialSnapshot);
	let hasUnsavedChanges = $derived(mode !== 'create' && hasDraftChanges);

	const iso = (value: string | null | undefined) => value ? value.slice(0, 10) : '';
	const fieldError = (field: string) => field === 'postalCode' && ['postal_invalid', 'Enter a valid postal code for the selected country.'].includes(fieldErrors[field]) ? addressText.postalInvalid : (fieldErrors[field] ? employeeFieldError(fieldErrors[field], $localization.displayLanguage) : undefined) ?? (missingFields.includes(field) ? (field === 'roleIds' ? text.roleRequired : text.required) : '');
	function initializeForm() {
		if (!employee) { form = blank(); if (!canAssignEmployeeRoles) form.roleIds = roles.filter((role) => role.isGeneralUser).map((role) => String(role.id)); return; }
		const full = employee;
		form = {
			employeeCode: full?.employeeCode ?? '', firstName: employee.firstName, middleName: employee.middleName ?? '', lastName: employee.lastName,
			nameKana: employee.nameKana ?? '', birthDate: iso(employee.birthDate), gender: employee.gender ?? '', bloodType: employee.bloodType ?? '',
			countryCode: employee.countryCode, postalCode: employee.postalCode ?? '', prefecture: employee.prefecture ?? '', city: employee.city ?? '', streetAddress: employee.streetAddress ?? '',
			buildingName: employee.buildingName ?? '', mobilePhone: employee.mobilePhone ?? '', email: employee.email ?? '',
			teamIds: full.teamIds?.map(String) ?? [],
			hiredAt: iso(full?.hiredAt), departmentIds: full?.departmentIds?.map(String) ?? (full?.departmentId == null ? [] : [String(full.departmentId)]), primaryDepartmentId: full?.primaryDepartmentId == null ? (full?.departmentId == null ? '' : String(full.departmentId)) : String(full.primaryDepartmentId), groupId: full?.groupId == null ? '' : String(full.groupId),
			positionIds: full?.positionIds?.map(String) ?? (full?.positionId == null ? [] : [String(full.positionId)]), employmentTypeId: full?.employmentTypeId == null ? '' : String(full.employmentTypeId),
			branchId: full?.branchId == null ? '' : String(full.branchId), retiredAt: iso(full?.retiredAt), notes: full?.notes ?? '', roleIds: full?.roles.map((role) => String(role.id)) ?? []
		};
		if (!availableGroups.some((group) => String(group.id) === form.groupId)) form.groupId = '';
	}
	function clearFieldError(field: string) {
		if (fieldErrors[field]) { const next = { ...fieldErrors }; delete next[field]; fieldErrors = next; }
		missingFields = missingFields.filter((name) => name !== field);
		if (!Object.keys(fieldErrors).length && !missingFields.length) formError = null;
	}
	function updateTextField(field: Exclude<keyof Form, 'roleIds' | 'positionIds' | 'departmentIds' | 'teamIds' | 'countryCode'>, value: string) { form[field] = value; clearFieldError(field); }
	function selectAddress(candidate: PostalCandidate) { form.prefecture = candidate.prefecture; form.city = candidate.city; if (form.countryCode === 'JP') form.streetAddress = candidate.streetAddress; for (const field of ['prefecture', 'city', 'streetAddress']) clearFieldError(field); }
	function selectCountry(country: AddressCountry) { if (form.countryCode === country) return; form.countryCode = country; form.postalCode = ''; form.prefecture = ''; form.city = ''; form.streetAddress = ''; clearFieldError('countryCode'); clearFieldError('postalCode'); }
	function chooseDepartments(values: string[]) {
		form.departmentIds = values;
		if (!values.includes(form.primaryDepartmentId)) form.primaryDepartmentId = values[0] ?? '';
		if (!availableGroups.some((group) => String(group.id) === form.groupId)) form.groupId = '';
		clearFieldError('departmentIds'); clearFieldError('primaryDepartmentId'); clearFieldError('groupId');
	}
	function choosePositions(values: string[]) { form.positionIds = values; clearFieldError('positionIds'); clearFieldError('primaryPositionId'); }
	function chooseSelect(field: SelectField, value: string) {
		form[field] = value;
		clearFieldError(field);
		if (field !== 'primaryDepartmentId') return;
		if (!availableGroups.some((group) => String(group.id) === form.groupId)) form.groupId = '';
		clearFieldError('groupId');
	}
	function chooseDate(field: DateField, value: string) { form[field] = value; clearFieldError(field); activeDateField = null; }
	function roleIsLocked(role: EmployeeRole) { return !canAssignEmployeeRoles || Boolean(role.isSystemManagement || role.isBranchAdministrator) && !canManageSystemSettings; }
	function toggleRole(role: EmployeeRole) {
		if (roleIsLocked(role)) return;
		const roleId = String(role.id);
		form.roleIds = [roleId];
		clearFieldError('roleIds');
	}
	function closeImmediately() {
		confirmingDiscard = false;
		if (saving) return;
		onClose();
		void tick().then(() => returnFocus?.focus());
	}
	function requestClose() {
		if (saving) return;
		activeDateField = null;
		if (hasDraftChanges) { confirmingDiscard = true; return; }
		closeImmediately();
	}
	function focusFormField(field: string) {
		const normalizedField = field === 'primaryPositionId' ? 'positionIds' : field === 'departmentId' ? 'departmentIds' : field;
		const selector = normalizedField === 'roleIds' ? '.roles-field input:not(:disabled)' : ['positionIds', 'departmentIds', 'teamIds'].includes(normalizedField) ? `.form-multi-select-picker[data-field="${normalizedField}"] .form-multi-select-trigger` : normalizedField === 'birthDate' || normalizedField === 'hiredAt' || normalizedField === 'retiredAt' ? `.custom-date[data-field="${normalizedField}"] .date-trigger` : ['gender', 'bloodType', 'primaryDepartmentId', 'groupId', 'employmentTypeId', 'branchId'].includes(normalizedField) ? `.form-select-picker[data-field="${normalizedField}"] .form-select-trigger` : `[name="${normalizedField}"]`;
		dialogElement?.querySelector<HTMLElement>(selector)?.focus();
	}
	function adminPayload() { const { teamIds, ...fields } = form; return { ...fields, ...(teamsReady && canManageTeamMemberships ? { teamIds } : {}), primaryDepartmentId: form.primaryDepartmentId || null, primaryPositionId: form.positionIds[0] ?? null }; }
	async function save(departureConfirmation?:ReturnConfirmation) {
		if(saving || (mode!=='create'&&!canEditEmployee))return;
		formError = null; fieldErrors = {};
		const pickerFields = ['employeeCode', ...nameFields.filter(field => field !== 'middleName'), 'email', 'birthDate', 'gender', 'hiredAt', 'employmentTypeId', 'branchId'];
		missingFields = [...pickerFields.filter((field) => !form[field as keyof Form]), ...(!form.roleIds.length ? ['roleIds'] : [])];
		if (missingFields.length) return;
		if (form.postalCode.trim() && !validPostalCode(form.countryCode, form.postalCode)) { fieldErrors.postalCode = 'postal_invalid'; return; }
		if(employee && form.retiredAt && form.retiredAt!==iso(employee.retiredAt) && !departureConfirmation){departureReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;departureOpen=true;return;}
		const endpoint = mode === 'admin-edit' && employee ? `/v1/employees/${employee.id}` : '/v1/employees';
		saving = true;
		try {
			const response = await fetch(endpoint, { method: mode === 'create' ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({...adminPayload(),...(departureConfirmation?{departureConfirmation}:{})}) });
			if (!response.ok) {
				const body = await response.json().catch(() => null) as ApiErrorPayload | null;
				const details = body?.error?.details ?? [];
				fieldErrors = Object.fromEntries(details.flatMap((detail) => detail.field ? [[detail.field, detail.reason]] : []));
				formError = { code: body?.error?.code, status: response.status };

				return;
			}
			const saved = await apiData<SavedEmployee>(response);
			await onSaved(saved);
			onClose();
			void tick().then(() => { if (!document.activeElement?.closest('dialog[open]')) returnFocus?.focus(); });
		} catch { formError = 'saveConnectionFailed'; }
		finally { saving = false; }
	}
	function windowKeydown(event: KeyboardEvent) {
		if (departureOpen || workforceContext || event.defaultPrevented || confirmingDiscard || !isTopDialog(dialogElement)) return;
		containDialogTab(event, dialogElement);
		if (event.key !== 'Escape') return;
		if (activeDateField) { const field = activeDateField; activeDateField = null; void tick().then(() => focusFormField(field)); return; }
		requestClose();
	}

	onMount(() => {
		initializeForm();
		originalFields = Object.fromEntries(Object.entries(form).map(([key,value]) => [key, formSnapshot(value)]));
		initialSnapshot = formSnapshot(adminPayload());
		void tick().then(() => dialogElement?.querySelector<HTMLInputElement>('[name="employeeCode"]')?.focus());
	});
</script>

<svelte:window onkeydown={windowKeydown} />

{#snippet sectionLink(label: string, index: number)}
	<ControlButton class="section-link" onclick={(event) => jumpToSection(event.currentTarget, index)}>{label}</ControlButton>
{/snippet}

{#snippet dateInput(label: string, field: DateField, value: string, above = false, required = false)}
	<DatePicker {label} {field} {value} {above} {required} error={fieldError(field)} open={activeDateField === field} onToggle={() => activeDateField = activeDateField === field ? null : field} onSelect={(selected) => chooseDate(field, selected)} />
{/snippet}
{#snippet formSelect(label: string, field: SelectField, options: SelectOption[], required = false, disabled = false)}
	<SearchSelect {label} {field} value={form[field]} {options} {required} {disabled} error={fieldError(field)} onOpen={() => activeDateField = null} onSelect={(value) => chooseSelect(field, value)} />
{/snippet}
{#snippet textInput(label: string, field: Exclude<keyof Form, 'roleIds' | 'positionIds' | 'departmentIds' | 'teamIds' | 'countryCode'>, placeholder: string, maximum: number, required = false, type = 'text', pattern: string | undefined = undefined, minimum: number | undefined = undefined)}
	<label><span>{label}{#if required} <span class="required" aria-hidden="true">*</span>{/if}</span><input name={field} value={form[field]} {required} {type} maxlength={maximum} minlength={minimum} {pattern} class:invalid={Boolean(fieldError(field))} aria-describedby={fieldError(field) ? `${field}-error` : undefined} aria-invalid={Boolean(fieldError(field))} {placeholder} oninput={(event) => updateTextField(field, event.currentTarget.value)} />{#if fieldError(field)}<span id={`${field}-error`} class="field-error" role="alert">{fieldError(field)}</span>{/if}</label>
{/snippet}

<div hidden={Boolean(workforceContext)||departureOpen} inert={Boolean(workforceContext)||departureOpen}><ModalBackdrop>
	<dialog bind:this={dialogElement} tabindex="-1" class="employee-dialog app-modal" open aria-modal="true" aria-labelledby="employee-form-title">
		<header><h2 id="employee-form-title">{mode === 'create' ? text.add : text.edit}</h2><ModalMove/><IconActionButton class="app-modal-close" type="button" aria-label={text.closeForm} disabled={saving} onclick={requestClose} data-button-scope="button-c8a55f4239"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></IconActionButton></header>
		<form class="employee-form app-modal-form" novalidate onsubmit={(event) => { event.preventDefault(); void save(); }}>
			<div class="app-modal-form-body">{#if deleteError}<StatusNotice message={deleteError} tone="error" onDismiss={()=>deleteError=''} />{/if}<FormTabs label={text.edit} kind="employee">
				{#if formError}<StatusNotice title={text.saveHeading} message={typeof formError === 'string' ? text[formError] : employeeSaveError(formError.code, formError.status, $localization.displayLanguage)} tone="error" onDismiss={() => formError = null} />{/if}
				<div data-form-panel="basic"><fieldset class="editor-fields" disabled={mode!=='create'&&!canEditEmployee}>
<FormSection title={text.employeeInformation} framed>{#snippet action()}{@render sectionLink(text.contact, 1)}{/snippet}
					{@render textInput(text.employeeCode, 'employeeCode', text.examples.employeeCode, 64, true, 'text', '[A-Za-z0-9]{10,64}', 10)}
					{#each nameFields as field (field)}
						{@render textInput(text[field], field, text.examples[field], 128, field !== 'middleName')}
					{/each}
					{@render textInput(text.nameKana, 'nameKana', localeMessages[$localization.displayLanguage].employeeForm.nameKanaExample, 255)}{@render dateInput(text.birthDate, 'birthDate', form.birthDate, false, true)}{@render formSelect(text.gender, 'gender', [{ value: '', label: '-' }, ...genders], true)}{@render formSelect(text.bloodType, 'bloodType', [{ value: '', label: '-' }, ...bloodTypes.map((type) => ({ value: type, label: type }))])}
				</FormSection>
<FormSection title={text.contact} framed>{#snippet action()}{@render sectionLink(text.employeeInformation, 0)}{/snippet}
					<SearchSelect label={addressText.country} field="countryCode" name="countryCode" value={form.countryCode} options={[{ value: 'JP', label: $localization.displayLanguage === 'ja' ? '日本' : 'Japan' }, { value: 'US', label: $localization.displayLanguage === 'ja' ? '米国' : 'United States' }]} error={fieldError('countryCode')} onSelect={(value) => selectCountry(value as AddressCountry)} />
					{@render textInput(addressText.postal, 'postalCode', addressText.postalExample, 10, false, 'text', form.countryCode === 'JP' ? '\\d{3}-?\\d{4}' : '\\d{5}(-\\d{4})?')}
					<PostalLookup countryCode={form.countryCode} postalCode={form.postalCode} language={$localization.displayLanguage} onSelect={selectAddress} />
					{@render textInput(addressText.region, 'prefecture', addressText.regionExample, 64)}{@render textInput(text.city, 'city', text.examples.city, 128)}{@render textInput(text.streetAddress, 'streetAddress', text.examples.streetAddress, 255)}{@render textInput(text.buildingName, 'buildingName', text.examples.buildingName, 255)}{@render textInput(text.mobilePhone, 'mobilePhone', text.examples.mobilePhone, 32, false, 'tel', '[+0-9][0-9 ()-]{6,31}')}{@render textInput(text.email, 'email', text.examples.email, 254, true, 'email')}
				</FormSection>
</fieldset></div><div data-form-panel="employment"><fieldset class="editor-fields" disabled={mode!=='create'&&!canEditEmployee}>
<FormSection title={text.assignmentDetails} framed>{#snippet action()}{@render sectionLink(text.additional, 1)}{/snippet}
                        {#if employee?.deletionScheduledOn}<p class="wide">{text.departure.scheduled}: {employee.deletionScheduledOn.slice(0,10)}</p>{/if}
						{@render dateInput(text.hiredAt, 'hiredAt', form.hiredAt, false, true)}<SearchMultiSelect label={text.departments} field="departmentIds" values={form.departmentIds} options={(masters.departments ?? []).map((item) => ({ value: String(item.id), label: item.name }))} error={fieldError('departmentIds')} onOpen={() => activeDateField = null} onChange={chooseDepartments} />{@render formSelect(text.primaryDepartmentId, 'primaryDepartmentId', [{ value: '', label: '-' }, ...selectedDepartmentOptions], false, !form.departmentIds.length)}{@render formSelect(text.groupId, 'groupId', [{ value: '', label: '-' }, ...availableGroups.map((item) => ({ value: String(item.id), label: item.name }))], false, !form.primaryDepartmentId)}<SearchMultiSelect label={text.positions} field="positionIds" values={form.positionIds} options={(masters.positions ?? []).map((item) => ({ value: String(item.id), label: item.name }))} error={fieldError('positionIds') || fieldError('primaryPositionId')} onOpen={() => activeDateField = null} onChange={choosePositions} />{@render formSelect(text.employmentTypeId, 'employmentTypeId', [{ value: '', label: '-' }, ...(masters['employment-types'] ?? []).map((item) => ({ value: String(item.id), label: item.name }))], true)}{@render formSelect(text.branchId, 'branchId', [{ value: '', label: '-' }, ...(masters.branches ?? []).map((item) => ({ value: String(item.id), label: item.name }))], true)}{@render dateInput(text.retiredAt, 'retiredAt', form.retiredAt, true)}
					</FormSection>
<FormSection title={text.additional} framed>{#snippet action()}{@render sectionLink(text.assignmentDetails, 0)}{/snippet}
						{#if teamsReady}<SearchMultiSelect label={text.teams} field="teamIds" values={form.teamIds} options={teamOptions.map(team => ({ value: String(team.id), label: team.name }))} disabled={!canManageTeamMemberships} error={fieldError('teamIds')} onChange={values => { form.teamIds = values; clearFieldError('teamIds'); }} />{/if}
						<label class="wide">{text.notes}<textarea name="notes" value={form.notes} maxlength="5000" class:invalid={Boolean(fieldError('notes'))} aria-describedby={fieldError('notes') ? 'notes-error' : undefined} aria-invalid={Boolean(fieldError('notes'))} placeholder={text.examples.notes} oninput={(event) => updateTextField('notes', event.currentTarget.value)}></textarea>{#if fieldError('notes')}<span id="notes-error" class="field-error" role="alert">{fieldError('notes')}</span>{/if}</label>
					</FormSection>
</fieldset></div><div data-form-panel="participations">{#if employee}<p class="related-save-notice">{commonText.relatedSaveNotice}</p><EmployeeWorkforceSection bind:this={participationEditor} employeeId={employee.id} activeTab="participations" panelPrefix="employee-editor-participations" historyContent={emptyHistory} readOnly={false} only="participations" embedded onEdit={context => workforceContext = context} />{:else}<p>{commonText.relatedAfterCreate}</p>{/if}</div>
<div data-form-panel="skills">{#if employee}<p class="related-save-notice">{commonText.relatedSaveNotice}</p><EmployeeWorkforceSection bind:this={skillsEditor} employeeId={employee.id} activeTab="skills" panelPrefix="employee-editor-skills" historyContent={emptyHistory} readOnly={false} only="skills" embedded onEdit={context => workforceContext = context} />{:else}<p>{commonText.relatedAfterCreate}</p>{/if}</div>
<div data-form-panel="system"><fieldset class="editor-fields" disabled={mode!=='create'&&!canEditEmployee}>
<FormSection title={text.access} framed>
						{#if employee && (!canEditEmployee || !canAssignEmployeeRoles)}
							<dl class="wide app-detail-grid"><div><dt>{text.roles}</dt><dd data-current-role>{employee.roles.map(role => role.name).join(', ')}</dd></div></dl>
						{:else}
						<fieldset class="roles-field wide" aria-describedby={fieldError('roleIds') ? 'employee-roles-error' : undefined} class:invalid={Boolean(fieldError('roleIds'))}><legend>{text.roles} <span class="required" aria-hidden="true">*</span></legend><div class="role-options">{#each roles as role}<label class:locked={roleIsLocked(role)}><input type="radio" name="employee-role" aria-describedby={fieldError('roleIds') ? 'employee-roles-error' : undefined} checked={form.roleIds.includes(String(role.id))} disabled={roleIsLocked(role)} onchange={() => toggleRole(role)} /><span>{role.name}</span></label>{/each}</div>{#if fieldError('roleIds')}<span id="employee-roles-error" class="field-error" role="alert">{fieldError('roleIds')}</span>{/if}{#if !canManageSystemSettings}<small>{text.roleHelp}</small>{/if}</fieldset>
						{/if}
					</FormSection>
</fieldset></div></FormTabs></div>
			<footer class="app-modal-footer">{#if hasDraftChanges}<span class="draft-state">{changedLabel}</span>{/if}{#if onDelete}<ModalActionButton class="app-danger-action editor-delete" type="button" disabled={saving} onclick={onDelete} variant="danger" data-button-scope="button-c8a55f4239">{commonText.delete}</ModalActionButton>{/if}{#if extraActions}{@render extraActions()}{/if}<ModalActionButton class="secondary" type="button" disabled={saving} onclick={requestClose} variant="secondary" data-button-scope="button-c8a55f4239">{commonText.cancel}</ModalActionButton><ModalActionButton class="app-primary-action" type="submit" disabled={saving || (mode!=='create'&&!canEditEmployee) || (mode !== 'create' && !hasUnsavedChanges)} variant="primary" data-button-scope="button-c8a55f4239">{saving ? commonText.saving : mode === 'create' ? text.add : commonText.saveChanges}</ModalActionButton></footer>
		</form>
	</dialog>
</ModalBackdrop></div>
{#snippet emptyHistory()}{/snippet}
{#if departureOpen && employee}<EmployeeDepartureModal {employee} mode="retire" retirementOn={form.retiredAt} onClose={()=>{departureOpen=false;void tick().then(()=>departureReturnFocus?.focus());}} onRetireConfirm={save} errorMessage={typeof formError==='object'&&formError?employeeSaveError(formError.code,formError.status,$localization.displayLanguage):''}/>{/if}
{#if workforceContext && employee}<WorkforceRecordModal employeeId={employee.id} context={workforceContext} onClose={() => workforceContext = null} onSaved={async () => { await skillsEditor?.refresh(); await participationEditor?.refresh(); }} />{/if}
{#if confirmingDiscard}<DiscardChangesDialog onContinue={() => confirmingDiscard = false} onDiscard={closeImmediately} />{/if}

<style>
	.employee-form :global(.section-link){background:none;border:0;padding:0 var(--sph-space-4px);min-height:44px;color:var(--sph-color-accent);font:inherit;text-decoration:underline;cursor:pointer}
	.draft-state{font-size:var(--font-size-support);color:var(--text-secondary)}
	.employee-form :global([data-edited]){box-shadow:inset 3px 0 var(--sph-color-accent)}
	.employee-form :global([data-edited] > button){border-inline-start:3px solid var(--sph-color-accent)}

 .editor-fields{display:grid;gap:var(--sph-space-16px);min-width:0;border:0;padding:0;margin:0}
	.wide{grid-column:1/-1}
	.roles-field{display:grid;gap:var(--sph-space-8px);margin:0;padding:var(--sph-space-12px);border:1px solid var(--border);border-radius:var(--sph-radius-5px)}.roles-field.invalid{border-color:var(--danger)}.roles-field legend{padding:0 var(--sph-space-4px);color:var(--text);font-size:var(--font-size-support);font-weight:var(--sph-weight-500)}.roles-field>small{color:var(--muted);font-size:var(--font-size-support)}.role-options{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px) var(--sph-space-18px)}.role-options label{display:flex;align-items:center;gap:var(--sph-space-7px);color:var(--text-secondary);font-size:var(--font-size-support);font-weight:var(--sph-weight-400)}.role-options label.locked{color:var(--muted)}.role-options input{width:15px;height:15px;margin:0;accent-color:var(--sph-color-accent)}.role-options input:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}
	@media (max-width:380px){
		.employee-form .app-modal-footer{flex-wrap:wrap}
		.draft-state{flex-basis:100%}
		.employee-form .app-modal-footer :global(button){flex-shrink:0;padding-inline:var(--sph-space-8px)}
	}
</style>
