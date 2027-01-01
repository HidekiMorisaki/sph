<script lang="ts">
	import { containDialogTab, isTopDialog } from '#lib/dialog-focus.js';
 import CopyIconButton from '#lib/components/CopyIconButton.svelte';
 import ActionButton from '#lib/components/ActionButton.svelte';
 import IconActionButton from '#lib/components/IconActionButton.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import EmployeeDepartureModal from '#lib/components/EmployeeDepartureModal.svelte';
 import { operationAccess } from '#lib/operation-access.js';
 const allowedOperation = operationAccess();
 import SearchOptionalSelection from '#lib/components/SearchOptionalSelection.svelte';
 import SearchSkillSelection from '#lib/components/SearchSkillSelection.svelte';
 import { initialSearch } from '#lib/search.js';
 import SearchPanel from '#lib/components/SearchPanel.svelte';
 import CsvExportButton from '#lib/components/CsvExportButton.svelte';
 import { searchCsv, downloadCsv, csvFilename } from '#lib/csv-export.js';
 let searchState=$state(initialSearch('employees'));
	import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { workforceOptions, type WorkforceMaster } from '#lib/workforce.js';
	import { loadTeamOptions, type Team } from '#lib/teams.js';
	import { apiData } from '#lib/api.js';
	import type { SessionUser } from '#lib/auth.js';
	import AddButton from '#lib/components/AddButton.svelte';
	import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
	import EmailAddressActions from '#lib/components/EmailAddressActions.svelte';
	import EmployeeDetailModal from '#lib/components/EmployeeDetailModal.svelte';
	import EmployeeFormModal from '#lib/components/EmployeeFormModal.svelte';
	import MasterList from '#lib/components/MasterList.svelte';
	import ViewportListPage from '#lib/components/ViewportListPage.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import MasterPageHeader from '#lib/components/MasterPageHeader.svelte';
	import ModalBackdrop from '#lib/components/ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
	import SearchMultiSelect from '#lib/components/SearchMultiSelect.svelte';
	import SearchSelect from '#lib/components/SearchSelect.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import { ListDetail } from '#lib/list-detail.svelte.js';
	import GlobalSearchDetail from '#lib/components/GlobalSearchDetail.svelte';
	import { allBranchesValue, nextBranchSelection, restoreBranchSelection } from '#lib/employee-branch-filter.js';
	import type { Employee, EmployeeMaster, EmployeeRole } from '#lib/employees.js';
	import { formatEmployeeName, formatLengthOfService, formatTimestamp, invitationEmailSubject, localization } from '#lib/localization.js';
	import { inferPersonNameLocale } from '#lib/person-name.js';

	let commonText = $derived(localeMessages[$localization.displayLanguage].common);
	let text = $derived(localeMessages[$localization.displayLanguage].employees);

	type InvitationPayload = { invitationUrl: string; invitationExpiresAt: string; invitationValidityMinutes: number };

	const resources = ['departments', 'employee-groups', 'positions', 'employment-types'];

	let employeeList = $state<MasterList>();
	let editing = $state<Employee | null>(null);
	let formMode = $state<'create' | 'admin-edit'>('create');
	let formReturnFocus = $state<HTMLElement | null>(null);
	const detailView = new ListDetail();
	let globalSearch = $state<{cancelPending: () => void}>();
	let fromRow = $state(false);
	let detailEmployee = $state<Employee | null>(null);
	let employeeDetailTab = $state('basic');
	let employeeHistoryTab = $state('employee');
	let detailBeforeEdit = $state<Employee | null>(null);
	let detailReturnFocus = $state<HTMLElement | null>(null);
	let invitationReturnToDetail = $state(false);
	let invitationReturnFocus = $state<HTMLElement | null>(null);
	let formOpen = $state(false);
	let detailOpen = $state(false);
	let invitation = $state<{ url: string; email: string; expiresAt: string; validityMinutes: number } | null>(null);
	let invitationDialogElement = $state<HTMLDialogElement>();
	let invitationError = $state<'invitationRateLimited' | 'invitationFailed' | ''>('');
	let issuingInvitation = $state(false);
	let copyMessage = $state<'linkCopied' | 'linkCopyFailed' | ''>('');
	let invitationWarningDismissed = $state(false);
	let message = $state<'created' | 'updated' | 'removed' | 'deleteFailed' | 'exportFailed' | ''>('');
 let deletingEmployee=$state<Employee|null>(null);
 let deletionReturnFocus: HTMLElement | null = null;
	let masters = $state<Record<string, EmployeeMaster[]>>({});
	let roles = $state<EmployeeRole[]>([]);
	let canManageAdministration = $state(false);
	let canManageSystemSettings = $state(false);
	let canInviteEmployees = $state(false);
	let canAssignEmployeeRoles = $state(false);
	let workforceText = $derived(localeMessages[$localization.displayLanguage].workforce);
	let skillOptions = $state<WorkforceMaster[]>([]);
	let canReadSkills = $state(false);
	let skillSelection = $state<string[]>([]);
	let skillMode = $state('all');
	let minProficiency = $state('1');
	let participationStatus = $state('');
	let endingWithinDays = $state('');
	let workforceQuery = $derived({...(skillMode!=='all'?{skillMode}:{}),...(skillSelection.length?{skillIds:skillSelection.join(','),skillMode,minProficiency}:{}),...(participationStatus?{participationStatus}:{}),...(endingWithinDays?{endingWithinDays}: {})});
	let teamOptions = $state<Team[]>([]);
	let teamSelection = $state<string[]>([]);
	let canManageTeamMemberships = $state(false);
	let teamsReady = $state(false);
	let currentUserId = $state<number | null>(null);
	const fromAnalysis = $derived(page.state.employeeSearchOwner === currentUserId && page.state.employeeSearch);
	let canManageEmployees = $derived(canManageAdministration);
	let exporting = $state(false);
	let includeRetired = $state(false);
	let includeDeleted = $state(false);
	let branchOptions = $state<EmployeeMaster[]>([]);
	let branchSelection = $state<string[]>([allBranchesValue]);
	let branchFilterReady = $state(false);
	let branchFilterError = $state(false);
	let employeeQueryParams = $derived({ ...workforceQuery, includeRetired, includeDeleted, includeAvatar: true, ...(teamSelection.length ? { teamIds: teamSelection.join(',') } : {}), ...(branchSelection.includes(allBranchesValue) ? {} : { branchIds: branchSelection.join(',') }) });

 function restoreSearchOptions(options:Record<string,string|boolean>){includeRetired=options.includeRetired===true;includeDeleted=options.includeDeleted===true;branchSelection=typeof options.branchIds==='string'?options.branchIds.split(','):[allBranchesValue];teamSelection=typeof options.teamIds==='string'?options.teamIds.split(','):[];skillSelection=typeof options.skillIds==='string'?options.skillIds.split(','):[];skillMode=String(options.skillMode??'all');minProficiency=String(options.minProficiency??'1');participationStatus=String(options.participationStatus??'');endingWithinDays=String(options.endingWithinDays??'');}
 let searchDraftOptions=$derived(Object.fromEntries(Object.entries(employeeQueryParams).filter(([key,value])=>key!=='includeAvatar'&&value!==false&&value!=='')) as Record<string,string|boolean>);

	const fullName = (employee: Employee) => formatEmployeeName(employee, $localization);
	const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
	function monogram(item: Employee): string {
		// CLDR short, formal monogram: Japanese uses given; other supported names use surname.
		const nameLocale = item.nameKana?.trim() ? 'ja' : inferPersonNameLocale(item);
		const name = nameLocale === 'ja' ? item.firstName : item.lastName;
		const first = graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment ?? '';
		const upper = first.toLocaleUpperCase(nameLocale === 'ja' ? 'ja' : 'en');
		return [...graphemes.segment(upper)].length === 1 ? upper : first;
	}
	async function loadMasters() {
		const entries = await Promise.all(resources.map(async (resource) => {
			const response = await fetch(`/v1/${resource}?limit=500`);
			return [resource, response.ok ? await apiData<EmployeeMaster[]>(response) : []] as const;
		}));
		return Object.fromEntries(entries);
	}
	async function loadBranchOptions() {
		const collected: EmployeeMaster[] = [];
		let total = 0;
		do {
			const response = await fetch(`/v1/employees/branch-options?limit=500&offset=${collected.length}&sortBy=sortOrder&sortOrder=asc`);
			if (!response.ok) throw new Error('Unable to load branches.');
			const payload = await response.json() as { data: EmployeeMaster[]; meta: { total: number } };
			if (!payload.data.length && collected.length < payload.meta.total) throw new Error('Incomplete branch list.');
			collected.push(...payload.data);
			total = payload.meta.total;
		} while (collected.length < total);
		return collected;
	}
	async function loadRoleOptions() {
		const [roleResponse, sessionResponse] = await Promise.all([fetch('/v1/employees/assignable-roles'), fetch('/v1/auth/session')]);
		if (roleResponse.ok) roles = await apiData<EmployeeRole[]>(roleResponse);
		if (sessionResponse.ok) {
			const current = (await apiData<{ user: { id: number; capabilities: { canReadSkills: boolean; canManageEmployees: boolean; canManageSystemSettings: boolean; canAssignEmployeeRoles: boolean; canInviteEmployees: boolean; canReadTeams: boolean; canAddTeamMembers: boolean; canRemoveTeamMembers: boolean } } }>(sessionResponse)).user;
			canReadSkills = current.capabilities.canReadSkills;
			canManageAdministration = current.capabilities.canManageEmployees;
			canManageSystemSettings = current.capabilities.canManageSystemSettings;
			canInviteEmployees = current.capabilities.canInviteEmployees;
			canAssignEmployeeRoles = current.capabilities.canAssignEmployeeRoles;
			canManageTeamMemberships = current.capabilities.canAddTeamMembers && current.capabilities.canRemoveTeamMembers;
			if (current.capabilities.canReadTeams) { teamOptions = await loadTeamOptions(); teamsReady = true; }
			currentUserId = current.id;
		} else throw new Error('Unable to load current user.');
	}
	async function initialize() {
		branchFilterError = false;
		try {
			const [loadedMasters, branches] = await Promise.all([loadMasters(), loadBranchOptions(), loadRoleOptions()]);
			branchOptions = branches;
			masters = { ...loadedMasters, branches };
			if (currentUserId === null) throw new Error('Current user unavailable.');
			if (canReadSkills) skillOptions = await workforceOptions('skills');
			const storageKey = `employees-branch-filter:${currentUserId}`;
			let saved: string | null = null;
			try { saved = localStorage.getItem(storageKey); } catch { /* Browsing without storage uses all branches. */ }
			branchSelection = branchOptions.length === 1 ? [String(branchOptions[0].id)] : restoreBranchSelection(saved, branchOptions.map((branch) => String(branch.id)));
			if (fromAnalysis) { searchState={...searchState,definition:structuredClone(fromAnalysis)};restoreSearchOptions(searchState.definition.options); }
			branchFilterReady = true;
			try { localStorage.setItem(storageKey, JSON.stringify(branchSelection.filter((value) => value !== allBranchesValue))); } catch { /* The filter still works for this visit. */ }
		} catch { branchFilterError = true; }
	}
	function chooseBranches(values: string[]) {
		if (branchOptions.length === 1) return;
		branchSelection = nextBranchSelection(branchSelection, values);
		if (currentUserId !== null) {
			try { localStorage.setItem(`employees-branch-filter:${currentUserId}`, JSON.stringify(branchSelection.filter((value) => value !== allBranchesValue))); } catch { /* The filter still works for this visit. */ }
		}
	}
	let addTrigger = $state<HTMLButtonElement>();
	$effect(() => {
		if (page.state.command !== 'addEmployee' || !branchFilterReady || !addTrigger) return;
		void goto(page.url.href, {shallow:true, replace:true, reset:false, state:{...page.state, command:undefined}});
		if (allowedOperation('employees.create')) addTrigger.click();
	});
	function create(event: MouseEvent) { if (!canManageEmployees) return; closeDetail(); detailBeforeEdit = null; editing = null; formMode = 'create'; formReturnFocus = event.currentTarget as HTMLElement; formOpen = true; }
	function showEmployeeAction(item: Employee, action: 'update' | 'delete') {
		return item.allowedOperations?.[action] ?? (
			allowedOperation(action === 'update' ? 'employees.update' : 'employees.delete', item.branchId) &&
			(canManageSystemSettings || !item.roles.some(role => role.isSystemManagement))
		);
	}
	const canEditEmployeeRelations=(item:Employee)=>['employees.skills.create','employees.skills.update','employees.skills.delete','employees.participations.create','employees.participations.update','employees.participations.delete'].some(code=>allowedOperation(code,item.branchId));

	function edit(item: Employee, trigger: HTMLElement | null) {
		if (item.employmentStatus === 'deleted') return;
		if (!canManageEmployees && !canEditEmployeeRelations(item) && !allowedOperation('employees.delete',item.branchId) && item.id !== currentUserId) return;
		if (!canManageEmployees && !canEditEmployeeRelations(item) && !allowedOperation('employees.delete',item.branchId)) { window.location.assign('/personal-settings#profile'); return; }
		formReturnFocus = trigger;
		editing = item;
		formMode = 'admin-edit';
		formOpen = true;
	}
	async function formSaved(saved: Employee) {
		detailBeforeEdit = null;
		message = formMode === 'create' ? 'created' : 'updated';
		if (saved.id === currentUserId) {
			try {
				const response = await fetch('/v1/auth/session', { cache: 'no-store' });
				if (!response.ok) throw new Error('Session refresh failed.');
				const current = (await apiData<{ user: SessionUser }>(response)).user;
				canManageAdministration = current.capabilities.canManageEmployees;
				canManageSystemSettings = current.capabilities.canManageSystemSettings;
				canInviteEmployees = current.capabilities.canInviteEmployees;
				canAssignEmployeeRoles = current.capabilities.canAssignEmployeeRoles;
				currentUserId = current.id;
				window.dispatchEvent(new CustomEvent<SessionUser>('session-user-updated', { detail: current }));
			} catch {
				// The edit succeeded; reload to recover the current session without reporting a failed save.
				window.location.reload();
				return;
			}
		}
		if (formMode === 'create' && 'invitationUrl' in saved && typeof saved.invitationUrl === 'string' && 'invitationExpiresAt' in saved && typeof saved.invitationExpiresAt === 'string' && 'invitationValidityMinutes' in saved && typeof saved.invitationValidityMinutes === 'number') {
			showInvitation({ invitationUrl: saved.invitationUrl, invitationExpiresAt: saved.invitationExpiresAt, invitationValidityMinutes: saved.invitationValidityMinutes }, saved.email);
		}
		await employeeList?.refresh();
	}
	function showDetail(item: Employee, trigger: HTMLElement | null) {
		globalSearch?.cancelPending();
		fromRow = Boolean(trigger?.closest('[data-row-id]'));
		invitationError = '';
		employeeDetailTab = 'basic'; employeeHistoryTab = 'employee'; detailEmployee = item; detailReturnFocus = trigger; detailOpen = true; }
	function closeDetail() { if (issuingInvitation) return; detailOpen = false; detailEmployee = null; invitationError = ''; }
	function closeForm() { formOpen = false; if (detailBeforeEdit) { detailEmployee = detailBeforeEdit; detailOpen = true; detailBeforeEdit = null; } }
	function showInvitation(payload: InvitationPayload, email: string, trigger: HTMLElement | null = null) {
		const url = new URL(payload.invitationUrl, window.location.origin);
		if (url.origin !== window.location.origin || url.pathname !== '/account-setup') throw new Error('Invalid invitation URL.');
		invitation = { url: url.href, email, expiresAt: payload.invitationExpiresAt, validityMinutes: payload.invitationValidityMinutes };
		copyMessage = '';
		invitationWarningDismissed = false;
		invitationReturnToDetail = detailOpen && detailEmployee !== null;
		invitationReturnFocus = trigger;
		void tick().then(() => invitationDialogElement?.querySelector<HTMLInputElement>('input')?.focus());
	}
	function closeInvitation() {
		invitation = null;
		const target = invitationReturnToDetail ? invitationReturnFocus : document.querySelector<HTMLButtonElement>('.master-header-actions .app-add-icon');
		invitationReturnToDetail = false; invitationReturnFocus = null;
		void tick().then(() => target?.focus({ preventScroll: true }));
	}
	async function issueInvitation(item: Employee) {
		if (issuingInvitation) return;
		const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		issuingInvitation = true;
		invitationError = '';
		try {
			const response = await fetch(`/v1/employees/${item.id}/invitations`, { method: 'POST' });
			if (!response.ok) {
				invitationError = response.status === 429 ? 'invitationRateLimited' : 'invitationFailed';
				return;
			}
			showInvitation(await apiData<InvitationPayload>(response), item.email, trigger);
		} catch { invitationError = 'invitationFailed'; }
		finally { issuingInvitation = false; }
	}
	async function copyInvitation() {
		if (!invitation) return;
		try { await navigator.clipboard.writeText(invitation.url); copyMessage = 'linkCopied'; }
		catch { copyMessage = 'linkCopyFailed'; }
	}
	async function remove(item: Employee) {
		if (!canManageEmployees || item.employmentStatus === 'deleted') return;
  deletionReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  deletingEmployee=item;
	}
	function closeDeletion() {
		deletingEmployee = null;
		const opener = deletionReturnFocus;
		deletionReturnFocus = null;
		void tick().then(() => (opener?.isConnected ? opener : detailReturnFocus?.isConnected ? detailReturnFocus : document.querySelector<HTMLButtonElement>('.master-header-actions .app-add-icon'))?.focus({ preventScroll: true }));
	}
	function windowKeydown(event: KeyboardEvent) {
		if (deletingEmployee || event.defaultPrevented || !isTopDialog(invitationDialogElement)) return;
		containDialogTab(event, invitationDialogElement);
		if (event.key !== 'Escape') return;
		if (invitation) { event.preventDefault(); closeInvitation(); }
	}
	async function exportCsv() {
		if (!canManageEmployees || exporting || !searchState.success || searchState.loading || searchState.error) return;
		exporting = true; message = '';
		try {
			const filename = csvFilename('employees');
			const content = await searchCsv<Employee>({ endpoint: '/v1/employee-searches', searchState, serverColumns: true });
			downloadCsv(content, filename);
		} catch { message = 'exportFailed'; } finally { exporting = false; }
	}
	onMount(() => {
		void initialize();
	});
</script>

<svelte:window onkeydown={windowKeydown} />
{#if deletingEmployee}<EmployeeDepartureModal employee={deletingEmployee} mode="delete" onClose={closeDeletion} onComplete={async()=>{formOpen=false;detailBeforeEdit=null;closeDetail();message='updated';await employeeList?.refresh();}}/>{/if}
{#snippet employeeCell(item: Employee)}<div class="employee-cell"><span class="avatar" aria-hidden="true">{#if item.avatar}<img src={item.avatar} alt="" />{:else}{monogram(item)}{/if}</span><div><div class="employee-name"><strong>{fullName(item)}</strong>{#if item.employmentStatus === 'retired'}<span class="employee-status retired">{text.retired}</span>{:else if item.employmentStatus === 'deleted'}<span class="employee-status deleted">{text.deleted}</span>{/if}</div><small>{item.employeeCode}</small></div></div>{/snippet}
{#snippet rolesCell(item: Employee)}{item.roles.map(role => role.name).join(' / ') || '—'}{/snippet}
{#snippet assignments(entries: {name:string;isPrimary:boolean}[], primary:string)}
 <div class="assignments">
  {#each entries as entry}
   <span>{#if entries.length > 1}<small>{entry.isPrimary ? primary : text.additionalAssignment}</small>{/if}{entry.name}</span>
  {:else}—{/each}
 </div>
{/snippet}
{#snippet positionsCell(item: Employee)}{@render assignments(item.positions,text.primaryPositionId)}{/snippet}
{#snippet departmentsCell(item: Employee)}{@render assignments(item.departments,text.mainAssignment)}{/snippet}
{#snippet pageActions()}<AddButton bind:element={addTrigger} label={text.add} disabled={!allowedOperation('employees.create')} onclick={create} />{/snippet}
{#snippet branchFilter(conditions:import('#lib/search.js').SearchGroup,onConditionsChange:(value:import('#lib/search.js').SearchGroup)=>void)}<div class="employee-workforce-filters">
 {#if canReadSkills}<SearchSkillSelection {conditions} {onConditionsChange} fallback={{values:skillSelection,mode:skillMode,proficiency:minProficiency}} options={skillOptions.map(skill=>({value:String(skill.id),label:skill.name}))} onLegacyClear={selection=>{skillSelection=[];skillMode=selection.mode;minProficiency='1';}}/>{/if}
 <div class="employee-branch-filter"><SearchSelect label={workforceText.participationStatus} field="employeeParticipationStatus" value={participationStatus} searchable={false} options={[{value:'',label:workforceText.allStatuses},{value:'planned',label:workforceText.planned},{value:'active',label:workforceText.active},{value:'ended',label:workforceText.ended},{value:'none',label:workforceText.none}]} onSelect={value=>{participationStatus=value;if(value!=='active'&&value!=='')endingWithinDays='';}}/></div>
 <div class="employee-branch-filter"><SearchSelect label={workforceText.endingWithinDays} field="employeeEndingWithinDays" value={endingWithinDays} searchable={false} options={[{value:'',label:workforceText.anyEnd},{value:'30',label:workforceText.days30},{value:'60',label:workforceText.days60},{value:'90',label:workforceText.days90}]} onSelect={value=>{endingWithinDays=value;if(value)participationStatus='active';}}/></div>
<div class="employee-branch-filter"><span>{text.teamFilter}</span><SearchOptionalSelection label={text.teamFilter} field="employeeTeamFilter" item={{context:"teams",field:{code:"selection",label:{ja:text.teamFilter,en:text.teamFilter},type:"choice",maxLength:500,operators:["eq","in"],unsetMode:"relation"}}} {conditions} {onConditionsChange} values={teamSelection} options={teamOptions.map(team => ({ value: String(team.id), label: team.name }))} onChange={values => teamSelection = values} /></div><div class="employee-branch-filter"><span>{text.branchFilter}</span>{#if branchOptions.length === 1}<SearchSelect label={text.branchFilter} field="employeeBranchFilter" value={String(branchOptions[0].id)} options={[{ value: String(branchOptions[0].id), label: branchOptions[0].name }]} searchable={false} onSelect={() => undefined} />{:else}<SearchMultiSelect label={text.branchFilter} field="employeeBranchFilter" values={branchSelection} placeholderValues={[allBranchesValue]} options={[{ value: allBranchesValue, label: text.allBranches }, ...branchOptions.map((branch) => ({ value: String(branch.id), label: branch.name }))]} onChange={chooseBranches} />{/if}</div><div class="employee-visibility" aria-label={text.visibility}><label><input type="checkbox" bind:checked={includeRetired} /><span>{text.showRetired}</span></label><label><input type="checkbox" bind:checked={includeDeleted} /><span>{text.showDeleted}</span></label></div></div>{/snippet}
{#snippet exportAction()}<div class="employee-list-actions"><CsvExportButton {exporting} disabled={!canManageEmployees || !searchState.success || searchState.loading || searchState.error} onExport={() => void exportCsv()} /></div>{/snippet}
{#snippet listActions()}{@render exportAction()}{@render pageActions()}{/snippet}
{#snippet invitationAction()}<div class="invite-footer">{#if invitationError}<StatusNotice message={text[invitationError]} tone="error" onDismiss={() => invitationError = ''} />{/if}<ModalActionButton class="app-primary-action" type="button" disabled={issuingInvitation} onclick={() => void issueInvitation(detailEmployee!)} variant="primary" data-button-scope="button-0800aa9666">{issuingInvitation ? text.generating : text.generateInvitation}</ModalActionButton></div>{/snippet}

<AssetManagementShell title={text.title} active="Employees">
	<ViewportListPage>
	<MasterPageHeader title={text.title} />
	<GlobalSearchDetail bind:this={globalSearch} target="employees" userId={branchFilterReady ? currentUserId : null} {showDetail}/>
	{#if message}<StatusNotice message={text[message]} tone={message === 'created' || message === 'updated' || message === 'removed' ? 'success' : 'error'} onDismiss={() => message = ''} />{/if}
		{#if branchFilterError}<StatusNotice message={text.branchFilterLoadFailed} tone="error" onDismiss={() => branchFilterError = false} /><ActionButton type="button" class="branch-retry" onclick={() => void initialize()} variant="secondary" data-button-scope="button-0800aa9666">{text.retryBranchFilter}</ActionButton>{/if}
		{#if branchFilterReady}<SearchPanel restoreSelectedFilter={!fromAnalysis} target="employees" userId={currentUserId} bind:searchState draftOptions={searchDraftOptions} onRestoreOptions={restoreSearchOptions} filters={branchFilter}/><MasterList screen="employees" {detailView} activeDetailId={fromRow ? detailEmployee?.id : null} onDetailLost={closeDetail} selectionExport={canManageEmployees ? {prefix: "employees", serverColumns: true, exporting} : undefined} bind:searchState bind:this={employeeList} endpoint="/v1/employee-searches" title={text.title} listHeading={text.title} description="" initialSortBy="employee" pageSizeStorageKey="employees-page-size" minTableWidth={1120} edgePagination canManage={canManageEmployees} canDetail={true} actionLabel={(item) => fullName(item as Employee)} headerActions={listActions} loadingLabel={text.loading} emptyLabel={commonText.noMatches} columns={[
		{ key: 'employee', label: text.employee, width: 18, cell: employeeCell, searchKeys: ['name', 'employeeCode', 'employmentStatus'] },
		{ key: 'teams', label: text.teams, width: 10, value: item => (item as Employee).teamNames, searchKeys: teamsReady ? ['teams'] : [], sortable: teamsReady },
		{ key: 'lengthOfService', label: text.lengthOfService, width: 11, value: (item) => formatLengthOfService((item as Employee).lengthOfService, $localization), searchKeys: ['lengthOfService'] },
		{ key: 'department', label: text.departments, width: 14, cell: departmentsCell, searchKeys: ['department'] },
		{ key: 'group', label: text.groupId, width: 8, value: (item) => (item as Employee).group?.name, searchKeys: ['group'] },
		{ key: 'position', label: text.positions, width: 11, cell: positionsCell, searchKeys: ['position'] },
		{ key: 'employmentType', label: text.employmentTypeId, width: 11, value: (item) => (item as Employee).employmentType?.name, searchKeys: ['employmentType'] },
		{ key: 'branch', label: text.branchId, width: 8, value: (item) => (item as Employee).branch?.name },
		{ key: 'roles', label: text.roles, width: 9, cell: rolesCell, searchKeys: ['roles'] }
		]} onDetail={(item, trigger) => showDetail(item as Employee, trigger)} />{:else if !branchFilterError}<div class="page-state"><LoadingSpinner label={text.loading} /></div>{/if}
	</ViewportListPage>

	{#if formOpen}<div hidden={Boolean(invitation)||Boolean(deletingEmployee)} inert={Boolean(invitation)||Boolean(deletingEmployee)}><EmployeeFormModal canEditEmployee={!editing || showEmployeeAction(editing, 'update')} deleteError={message==='deleteFailed'?text.deleteFailed:''} onDelete={editing && showEmployeeAction(editing, 'delete') && editing.employmentStatus!=='deleted' ? () => void remove(editing!) : undefined} mode={formMode} employee={editing} {masters} {roles} {canManageSystemSettings} {canAssignEmployeeRoles} {canManageTeamMemberships} {teamOptions} {teamsReady} returnFocus={formReturnFocus} onClose={closeForm} onSaved={formSaved} /></div>{/if}

	{#if detailOpen && detailEmployee}{#key detailEmployee.id}<div hidden={Boolean(invitation)||Boolean(deletingEmployee)} inert={Boolean(invitation)||Boolean(deletingEmployee)}><EmployeeDetailModal detailView={fromRow && !issuingInvitation ? detailView : undefined} footer={detailEmployee && (detailEmployee.allowedOperations?.invite ?? (allowedOperation('employees.invite', detailEmployee.branchId) && (canManageSystemSettings || !detailEmployee.roles.some(role => role.isSystemManagement)))) && canInviteEmployees && (canManageSystemSettings || detailEmployee.roles.some((role) => role.isGeneralUser)) && detailEmployee.canIssueInvitation ? invitationAction : undefined} employee={detailEmployee} bind:activeTab={employeeDetailTab} bind:activeHistoryTab={employeeHistoryTab} onUpdated={updated => { if (updated.id !== detailEmployee?.id) return; detailEmployee = updated; void employeeList?.refresh(); }} returnFocus={detailReturnFocus} onEdit={!issuingInvitation && detailEmployee.employmentStatus !== 'deleted' && (showEmployeeAction(detailEmployee, 'update') || detailEmployee.id === currentUserId || canEditEmployeeRelations(detailEmployee) || showEmployeeAction(detailEmployee, 'delete')) ? () => { const item = detailEmployee!; const row = detailReturnFocus; detailBeforeEdit = item; closeDetail(); edit(item, row); } : undefined} onDelete={!issuingInvitation && showEmployeeAction(detailEmployee, 'delete') && detailEmployee.employmentStatus !== 'deleted' ? () => void remove(detailEmployee!) : undefined} onClose={closeDetail} /></div>{/key}{/if}
	{#if invitation}<ModalBackdrop><dialog bind:this={invitationDialogElement} tabindex="-1" class="employee-dialog invitation-dialog app-modal app-modal--invitation" open aria-modal="true" aria-labelledby="invitation-title"><header><h2 id="invitation-title">{text.invitationTitle}</h2><ModalMove/><IconActionButton class="modal-close app-modal-close" type="button" aria-label={text.closeInvitation} onclick={closeInvitation} data-button-scope="button-0800aa9666"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></IconActionButton></header><div class="invitation-body"><p>{formatLocaleTemplate(text.invitationDescription, formatTimestamp(invitation.expiresAt, $localization))}</p><p>{formatLocaleTemplate(text.invitationValidity, invitation.validityMinutes)}</p><p>{formatLocaleTemplate(text.invitationExpiry, formatTimestamp(invitation.expiresAt, $localization))}</p><EmailAddressActions email={invitation.email} subject={invitationEmailSubject($localization)} /><div class="invitation-link-field"><label for="employee-invitation-url">{text.invitationUrl}</label><div class="invitation-link-actions"><input id="employee-invitation-url" aria-label={text.invitationUrl} readonly value={invitation.url} onclick={(event) => event.currentTarget.select()} /><CopyIconButton label={text.copyLink} onclick={() => void copyInvitation()}/></div></div>{#if !invitationWarningDismissed}<StatusNotice message={text.invitationWarning} tone="warning" onDismiss={() => invitationWarningDismissed = true} />{/if}{#if copyMessage}<StatusNotice message={text[copyMessage]} tone={copyMessage === 'linkCopyFailed' ? 'error' : 'success'} onDismiss={() => copyMessage = ''} />{/if}</div></dialog></ModalBackdrop>{/if}
</AssetManagementShell>

<style>
 .employee-workforce-filters{display:flex;flex:1;flex-wrap:wrap;align-items:flex-start;gap:var(--sph-space-12px);min-width:0}
 :global(.master-toolbar-filters:has(.employee-workforce-filters)){flex:1;align-items:flex-start}
 .employee-workforce-filters .employee-branch-filter{display:grid;align-content:start;gap:var(--sph-space-6px);flex:0 1 200px;width:200px;max-width:100%;white-space:normal}
 .employee-workforce-filters .employee-branch-filter :global(.form-multi-select-field){width:100%}
 .employee-workforce-filters .employee-branch-filter :global(.form-select-field){width:100%;min-width:0}
 .employee-workforce-filters .employee-branch-filter :global(.form-select-trigger){height:32px}
 @media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.employee-workforce-filters{width:100%}}

	.employee-cell>div{min-width:0}
	.employee-branch-filter{display:flex;min-width:0;align-items:center;gap:var(--sph-space-8px);color:var(--text-secondary);font-size:var(--font-size-support);white-space:nowrap}.employee-branch-filter :global(.form-multi-select-field){width:220px}.employee-branch-filter :global(.form-multi-select-field>span){position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.employee-branch-filter :global(.form-multi-select-trigger){height:32px}:global(.branch-retry[data-button-scope="button-0800aa9666"]){align-self:flex-start;border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--surface);color:var(--text);padding:var(--sph-space-7px) var(--sph-space-12px)}
	.employee-name{display:flex;min-width:0;align-items:center;gap:var(--sph-space-6px)}.employee-status{display:inline-flex;flex:none;align-items:center;min-height:18px;padding:var(--sph-space-1px) var(--sph-space-6px);border:1px solid;border-radius:var(--sph-radius-999px);font-size:var(--font-size-support);font-weight:var(--sph-weight-700);line-height:var(--sph-leading-1-2);text-transform:uppercase}.employee-status.retired{background:var(--sph-color-warning-overlay-12);color:var(--sph-color-schedule-warning);border-color:var(--sph-color-warning-overlay-30)}.employee-status.deleted{background:var(--sph-color-error-overlay-12);color:var(--sph-color-schedule-danger);border-color:var(--sph-color-error-overlay-30)}
	.assignments{display:grid;gap:var(--sph-space-4px);white-space:normal;overflow-wrap:anywhere}
 .assignments small{display:block;font-size:var(--font-size-support);color:var(--muted)}
	.employee-list-actions{display:flex;align-items:center;justify-content:flex-end;gap:var(--sph-space-14px)}.employee-visibility{flex:0 1 auto;align-self:flex-end;min-height:32px;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-start;gap:var(--sph-space-6px) var(--sph-space-12px);min-width:0;max-width:100%}.employee-visibility label{display:inline-flex;flex:0 1 auto;max-width:100%;min-width:0;align-items:center;gap:var(--sph-space-6px);color:var(--text-secondary);font-size:var(--font-size-support);white-space:normal;cursor:pointer}.employee-visibility input{flex:none;width:14px;height:14px;margin:0;accent-color:var(--sph-color-accent)}.employee-visibility input:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}.employee-cell{display:flex;align-items:center;gap:var(--sph-space-8px)}.avatar{display:grid;flex:0 0 24px;height:24px;place-items:center;background:var(--sph-color-accent);color:var(--sph-color-on-emphasis);border-radius:50%;font-size:var(--font-size-support);font-weight:var(--sph-weight-600)}.avatar img{width:100%;height:100%;border-radius:50%;object-fit:cover}.employee-cell strong{display:block;min-width:0;overflow:hidden;color:var(--text);font-weight:var(--sph-weight-500);text-overflow:ellipsis;white-space:nowrap}.employee-cell small{display:block;color:var(--muted);font-size:var(--font-size-support)}@media(max-width:900px){.employee-list-actions{align-items:stretch;flex-direction:column;gap:var(--sph-space-8px)}.employee-visibility{justify-content:flex-start}}@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.employee-list-actions{width:100%}.employee-visibility{align-items:center;flex-direction:row}}
	/* Keep the actions visible while the fields scroll. */
	.invitation-body{display:grid;gap:var(--sph-space-14px);padding:var(--sph-space-24px);overflow-y:auto;font-size:var(--font-size-body)}.invitation-body p{margin:0;color:var(--text-secondary)}.invitation-link-field{display:grid;gap:var(--sph-space-6px);min-width:0}.invitation-link-field label{font-weight:var(--sph-weight-600)}.invitation-link-actions{display:flex;align-items:center;gap:var(--sph-space-8px);min-width:0}.invitation-link-actions input{flex:1}.invitation-body input{width:100%;min-width:0;padding:var(--sph-space-9px);border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--bg);color:var(--text);font-size:var(--font-size-body)}.invite-footer{display:flex;align-items:center;justify-content:flex-end;gap:var(--sph-space-12px);width:100%}.invite-footer span{color:var(--danger);font-size:var(--font-size-support)}
	@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.employee-branch-filter :global(.form-multi-select-field){width:100%}}

 @media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.employee-cell strong{white-space:normal;overflow-wrap:anywhere}.employee-cell>div{min-width:0}}

</style>
