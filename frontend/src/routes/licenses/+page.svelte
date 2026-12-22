<script lang="ts">
 import ActionButton from '#lib/components/ActionButton.svelte';
 import IconActionButton from '#lib/components/IconActionButton.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import TextActionButton from '#lib/components/TextActionButton.svelte';
 import { displayPurchaseMoney } from "#lib/purchase-money.js";
 import FormTabs from '#lib/components/FormTabs.svelte';
 import { forgetDetailReturn } from '#lib/detail-modal-return.js';
 import { operationAccess } from '#lib/operation-access.js';
 const allowedOperation = operationAccess();
 import "#lib/styles/mobile-records.css";
	import '#lib/styles/table-scroll.css';
	import { onMount, tick } from 'svelte';
	import { apiData } from '#lib/api.js';
	import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
	import { localization, formatEmployeeName } from '#lib/localization.js';
	import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
	import MasterPageHeader from '#lib/components/MasterPageHeader.svelte';
	import PageTabs from '#lib/components/PageTabs.svelte';
	import AddButton from '#lib/components/AddButton.svelte';
	import MasterList from '#lib/components/MasterList.svelte';
	import DetailModal from '#lib/components/DetailModal.svelte';
	import DetailTabs from '#lib/components/DetailTabs.svelte';
	import DetailActionButtons from '#lib/components/DetailActionButtons.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
	import ModalBackdrop from '#lib/components/ModalBackdrop.svelte';
	import FormSection from '#lib/components/FormSection.svelte';
	import DiscardChangesDialog from '#lib/components/DiscardChangesDialog.svelte';
	import SearchSelect from '#lib/components/SearchSelect.svelte';
	import DatePicker from '#lib/components/DatePicker.svelte';
	import SearchInput from '#lib/components/SearchInput.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import ChangeHistorySection from '#lib/components/ChangeHistorySection.svelte';
	import SoftwareInstallationsSection from '#lib/components/SoftwareInstallationsSection.svelte';
	import type { ChangeHistoryEntry } from '#lib/change-history.js';
	import { formSnapshot } from '#lib/modalForm.js';
	import { currencyOptions, isFinancialCurrency } from '#lib/financial-currency.js';

	let text = $derived(localeMessages[$localization.displayLanguage].software);
	let common = $derived(localeMessages[$localization.displayLanguage].common);
	type Product = { id: number; name: string; manufacturer: string; edition: string | null; version: string | null; productCode: string | null; notes: string | null };
	type Terms = { usersPerLicense: number | null; devicesPerUser: number | null; usersPerDevice: number | null; concurrentLimit: number | null; evidenceStatus: 'confirmed' | 'unverified'; termsReference: string | null; notes: string | null };
	type Metrics = { countingUnit: string; allocated: number; capacity: number | null; remaining: number | null; overage: number | null; observedInstallations: number; observedUsers: number; unmatchedRecords: number; overLimitDevices: number; overLimitUsers: number; missingObservation: boolean; daysToRenewal: number | null; status: string };
	type Contract = { id: number; productId: number; reference: string; licenseType: 'user' | 'device' | 'concurrent'; purchasedQuantity: number; startsOn: string; endsOn: string | null; renewsOn: string | null; autoRenew: boolean; vendor: string | null; orderNumber: string | null; amount: string | null; currency: string | null; evidenceReference: string | null; notes: string | null; product: Product; terms: Terms | null; metrics: Metrics };
	type Key = { id: number; label: string | null; lastFour: string; activationLimit: number | null; expiresOn: string | null; notes: string | null };
	type Assignment = { id: number; assignmentNo: number; employeeId: number | null; assetId: number | null; keyId: number | null; assignedOn: string; plannedReleaseOn: string | null; releasedOn: string | null; releaseReason: string | null; deactivatedOn: string | null; notes: string | null; employee: { id: number; employeeCode: string; firstName: string; middleName: string | null; lastName: string } | null; asset: { id: number; assetTag: string } | null };
	type History = { id: number; action: string; changes: unknown; changedAt: string; actor: { firstName: string; middleName: string | null; lastName: string } };
	type Target = { id: number; employeeCode?: string; firstName?: string; middleName?: string | null; lastName?: string; assetTag?: string };
	const today = () => new Date().toISOString().slice(0, 10);
	const blankProduct = () => ({ name: '', manufacturer: '', edition: '', version: '', productCode: '', notes: '' });
	const blankContract = () => ({ productId: '', reference: '', licenseType: 'user' as Contract['licenseType'], purchasedQuantity: '1', startsOn: today(), endsOn: '', renewsOn: '', autoRenew: false, vendor: '', orderNumber: '', amount: '', currency: '', evidenceReference: '', notes: '', usersPerLicense: '1', devicesPerUser: '', usersPerDevice: '', concurrentLimit: '', evidenceStatus: 'unverified' as Terms['evidenceStatus'], termsReference: '', termsNotes: '' });
	const blankKey = () => ({ key: '', label: '', activationLimit: '', expiresOn: '', notes: '' });
	const blankAssignment = () => ({ targetId: '', keyId: '', assignedOn: today(), plannedReleaseOn: '', notes: '' });
	const blankRelease = () => ({ releasedOn: today(), releaseReason: '', deactivatedOn: '' });

	let productList = $state<MasterList>();
	let activeTab = $state('contracts');
	let contractList = $state<MasterList>();
	let productChoices = $state<Product[]>([]);
	let selected = $state<Contract | null>(null);
	let selectedProduct = $state<Product | null>(null);
	let activeDetail = $state<'product' | 'contract' | null>(null);
	let contractDetailTab = $state('basic');
	let detailReturnFocus = $state<HTMLElement | null>(null);
	let productHistory = $state<History[]>([]);
	let keys = $state<Key[]>([]);
	let assignments = $state<Assignment[]>([]);
	let history = $state<History[]>([]);
	let targets = $state<Target[]>([]);
	let targetSearch = $state('');
	let targetSearchTimer: ReturnType<typeof setTimeout> | null = null;
	let targetRequest = 0;
	let alerts = $state<Contract[]>([]);
	let canManage = $state(false);
	let canDeleteProducts = $state(false);
	let canDeleteContracts = $state(false);
	let canReadKeys = $state(false);
	let canWriteKeys = $state(false);
	let usageCapabilities = $state({ canCreateSoftwareInstallations: false, canEndSoftwareInstallations: false, canCreateSoftwareUsage: false, canEndSoftwareUsage: false });
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');
	let notice = $state('');
	let editor = $state<'product' | 'contract' | 'key' | 'assignment' | 'release' | null>(null);
	let editorReturnFocus = $state<HTMLElement | null>(null);
	let editorReturnDetail = $state<'product' | 'contract' | null>(null);
	let restoreDetailEditFocus = $state(false);
	let openEditorDate = $state<string | null>(null);
	let editorDialogElement = $state<HTMLDialogElement>();
	let fieldErrors = $state<Record<string, string>>({});
	let confirmingDiscard = $state(false);
	let initialEditorSnapshot = $state('');
	let editingProduct = $state<Product | null>(null);
	let editingContract = $state<Contract | null>(null);
	let editingKey = $state<Key | null>(null);
	let releasing = $state<Assignment | null>(null);
	let productForm = $state(blankProduct());
	let contractForm = $state(blankContract());
	let keyForm = $state(blankKey());
	let assignmentForm = $state(blankAssignment());
	let releaseForm = $state(blankRelease());
	let revealKeyId = $state<number | null>(null);
	let currentPassword = $state('');
	let revealedKey = $state('');
	let revealError = $state('');
	let revealTimer: ReturnType<typeof setTimeout> | null = null;
	let detailRequest = 0;
	let historyFields = $derived<Record<string, string>>({ name: text.name, manufacturer: text.manufacturer, edition: text.edition, version: text.version, productCode: text.productCode, notes: text.notes, reference: text.reference, licenseType: text.licenseType, purchasedQuantity: text.purchasedQuantity, startsOn: text.startsOn, endsOn: text.endsOn, renewsOn: text.renewsOn, usersPerLicense: text.usersPerLicense, devicesPerUser: text.devicesPerUser, usersPerDevice: text.usersPerDevice, evidenceStatus: text.evidenceStatus, termsReference: text.termsReference, assignmentNo: text.assignmentNumber, assignedOn: text.assignedOn, releasedOn: text.releasedOn, releaseReason: text.releaseReason, deactivatedOn: text.deactivatedOn, installationNo: text.installationNumber, installedOn: text.installedOn, removedOn: text.removedOn, startedOn: text.startedOn, endedOn: text.endedOn, label: text.keyLabel, lastFour: text.key, activationLimit: text.activationLimit, expiresOn: text.keyExpiresOn });
	let historyActions = $derived<Record<string, string>>({ create: common.created, update: common.updated, delete: common.deleted, assign: text.assign, release: text.release, add_key: text.keyAdded, update_key: text.keyUpdated, install: text.addInstallation, remove_installation: text.endInstallation, record_usage: text.addUsage, end_usage: text.endUsage });
	const hiddenHistoryFields = new Set(['id', 'productId', 'contractId', 'keyId', 'employeeId', 'assetId', 'catalogKey']);
	function historyObject(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
	function flattenHistory(value: unknown): Record<string, string | null> {
		const output: Record<string, string | null> = {};
		for (const [field, raw] of Object.entries(historyObject(value))) {
			if (hiddenHistoryFields.has(field)) continue;
			if (field === 'terms') Object.assign(output, flattenHistory(raw));
			else if (raw === null) output[field] = null;
			else if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') output[field] = String(raw);
		}
		return output;
	}
	function historyEntry(entry: History): ChangeHistoryEntry {
		const raw = historyObject(entry.changes);
		const before = flattenHistory(raw.before);
		const after = flattenHistory(raw.after ?? raw);
		const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(field => field in historyFields && before[field] !== after[field]);
		return { id: entry.id, changedAt: entry.changedAt, action: entry.action, actor: entry.actor, changes: fields.map(field => ({ field, before: before[field] ?? null, after: after[field] ?? null })) };
	}
	let contractHistoryEntries = $derived(history.map(historyEntry));
	let productHistoryEntries = $derived(productHistory.map(historyEntry));

	function date(value: string | null) { return value ? value.slice(0, 10) : ''; }
	function statusLabel(value: string) { return ({ compliant: text.compliant, overallocated: text.overallocated, expired: text.expired, not_started: text.notStarted, needs_review: text.needsReview, pending_measurement: text.pendingMeasurement } as Record<string, string>)[value] ?? text.needsReview; }
	function typeLabel(value: string) { return value === 'user' ? text.userLicense : value === 'device' ? text.deviceLicense : text.concurrentLicense; }
	function count(value: number | null) { return value === null ? '' : String(value); }
	function renewal({ daysToRenewal: days }: Metrics) {
		if (days === null) return '';
		if (days === -1) return text.oneDayOverdue;
		if (days === 1) return text.oneDayRemaining;
		return formatLocaleTemplate(days < 0 ? text.daysOverdue : text.daysRemaining, Math.abs(days));
	}
	function targetName(item: Assignment) { return item.employee ? `${formatEmployeeName(item.employee, $localization)} (${item.employee.employeeCode})` : item.asset?.assetTag ?? ''; }
	function targetOption(item: Target) { return item.assetTag ?? `${formatEmployeeName({ firstName: item.firstName ?? '', middleName: item.middleName ?? null, lastName: item.lastName ?? '' }, $localization)} (${item.employeeCode ?? ''})`; }
	async function loadAlerts() {
		const collected: Contract[] = [];
		for (let offset = 0; ; offset += 500) {
			const response = await fetch(`/v1/software-renewal-alerts?limit=500&offset=${offset}`);
			if (!response.ok) throw new Error(text.loadFailed);
			const page = await apiData<Contract[]>(response);
			collected.push(...page);
			if (page.length < 500) break;
		}
		alerts = collected;
	}
	async function loadProductChoices() {
		const collected: Product[] = [];
		for (let offset = 0; ; offset += 500) {
			const response = await fetch(`/v1/software-products?limit=500&offset=${offset}`);
			if (!response.ok) throw new Error(text.loadFailed);
			const page = await apiData<Product[]>(response);
			collected.push(...page);
			if (page.length < 500) break;
		}
		productChoices = collected;
	}
	async function loadDetail(id: number, open = true, focusReturn?: HTMLElement) {
		const requestId = ++detailRequest;
		if (open) { restoreDetailEditFocus = false; contractDetailTab = 'basic'; }
		if (open && !editor) { error = ''; notice = ''; }
		if (open && !editor) detailReturnFocus = focusReturn ?? document.activeElement as HTMLElement;
		clearReveal();
		const responses = await Promise.all([
			fetch(`/v1/software-contracts/${id}`),
			fetch(`/v1/software-contracts/${id}/keys?limit=500`),
			fetch(`/v1/software-contracts/${id}/assignments?limit=500&sortOrder=desc`),
			fetch(`/v1/software-history?resource=software_contract&resourceId=${id}&limit=100&sortOrder=desc`)
		]);
		if (requestId !== detailRequest) return;
		if (responses.some(response => !response.ok)) { error = text.loadFailed; return; }
		const [contract, keyItems, assignmentItems, historyItems] = await Promise.all(responses.map(response => apiData<unknown>(response)));
		if (requestId !== detailRequest) return;
		selected = contract as Contract;
		keys = keyItems as Key[];
		assignments = assignmentItems as Assignment[];
		history = historyItems as History[];
		if (open) activeDetail = 'contract';
	}
	async function loadProductDetail(product: Product, focusReturn?: HTMLElement) {
		error = ''; notice = '';
		restoreDetailEditFocus = false;
		detailReturnFocus = focusReturn ?? document.activeElement as HTMLElement;
		const response = await fetch(`/v1/software-history?resource=software_product&resourceId=${product.id}&limit=100&sortOrder=desc`);
		if (!response.ok) { error = text.loadFailed; return; }
		productHistory = await apiData<History[]>(response);
		selectedProduct = product;
		activeDetail = 'product';
	}
	function closeDetail() { activeDetail = null; error = ''; notice = ''; clearReveal(); }
	async function loadTargets() {
		if (!selected) return;
		const request = ++targetRequest;
		const kind = selected.licenseType === 'user' ? 'employee' : 'asset';
		const response = await fetch(`/v1/software-assignment-targets?kind=${kind}&limit=100&q=${encodeURIComponent(targetSearch)}`);
		if (!response.ok) throw new Error(text.loadFailed);
		const items = await apiData<Target[]>(response);
		if (request === targetRequest) targets = items;
	}
	function searchTargets(value: string) { targetSearch = value; if (targetSearchTimer) clearTimeout(targetSearchTimer); targetSearchTimer = setTimeout(() => { void loadTargets().catch(() => error = text.loadFailed); }, 350); }
	async function initialize() {
		loading = true;
		try {
			const session = await fetch('/v1/auth/session');
			if (!session.ok) { error = text.signInRequired; return; }
			const data = await apiData<{ user: { capabilities: { canReadSoftware: boolean; canManageSoftware: boolean; canDeleteSoftwareProducts: boolean; canDeleteSoftwareContracts: boolean; canReadSoftwareKeys: boolean; canWriteSoftwareKeys: boolean; canCreateSoftwareInstallations: boolean; canEndSoftwareInstallations: boolean; canCreateSoftwareUsage: boolean; canEndSoftwareUsage: boolean } } }>(session);
			if (!data.user.capabilities.canReadSoftware) { error = text.noAccess; return; }
			canManage = data.user.capabilities.canManageSoftware;
			canDeleteProducts = data.user.capabilities.canDeleteSoftwareProducts;
			canDeleteContracts = data.user.capabilities.canDeleteSoftwareContracts;
			canReadKeys = data.user.capabilities.canReadSoftwareKeys;
			canWriteKeys = data.user.capabilities.canWriteSoftwareKeys;
			usageCapabilities = { canCreateSoftwareInstallations: data.user.capabilities.canCreateSoftwareInstallations, canEndSoftwareInstallations: data.user.capabilities.canEndSoftwareInstallations, canCreateSoftwareUsage: data.user.capabilities.canCreateSoftwareUsage, canEndSoftwareUsage: data.user.capabilities.canEndSoftwareUsage };
			await Promise.all([loadAlerts(), loadProductChoices()]);
		} catch { error = text.loadFailed; }
		finally { loading = false; }
	}
	onMount(() => { void initialize(); return () => { clearReveal(); if (targetSearchTimer) clearTimeout(targetSearchTimer); }; });
 let suspendedContract = $state<{item:Contract|null;initial:string;errors:Record<string,string>;error:string;date:string|null;returnFocus:HTMLElement|null;returnDetail:typeof activeDetail;childFocus:HTMLElement|null;scrollTop:number}|null>(null);
 const softwareEditorNodes = new Map<string,HTMLDialogElement>();
 function trackSoftwareEditor(node:HTMLDialogElement, mode:string){softwareEditorNodes.set(mode,node);editorDialogElement=node;return{destroy(){softwareEditorNodes.delete(mode);if(editorDialogElement===node)editorDialogElement=softwareEditorNodes.get(editor??'');}};}
 function associateSoftwareForm(node:HTMLElement,id:string){const apply=()=>{for(const control of node.querySelectorAll<HTMLElement>('input,select,textarea'))if(!control.closest('form')&&control.getAttribute('form')!==id)control.setAttribute('form',id);};apply();const observer=new MutationObserver(apply);observer.observe(node,{childList:true,subtree:true});return{destroy(){observer.disconnect();}};}
 function beginRelatedEditor(){
  if(editor==='contract'){
   suspendedContract={item:editingContract,initial:initialEditorSnapshot,errors:fieldErrors,error,date:openEditorDate,returnFocus:editorReturnFocus,returnDetail:editorReturnDetail,childFocus:document.activeElement as HTMLElement,scrollTop:editorDialogElement?.querySelector('.app-modal-form-body')?.scrollTop??0};
   clearReveal();fieldErrors={};error='';openEditorDate=null;
  }else closeEditor(false);
 }
 function restoreContractEditor(){
  const parent=suspendedContract;if(!parent)return;
  editor='contract';editingContract=parent.item;initialEditorSnapshot=parent.initial;fieldErrors=parent.errors;error=parent.error;openEditorDate=parent.date;editorReturnFocus=parent.returnFocus;editorReturnDetail=parent.returnDetail;suspendedContract=null;editingKey=null;releasing=null;keyForm=blankKey();clearReveal();confirmingDiscard=false;
  void tick().then(()=>{editorDialogElement=softwareEditorNodes.get('contract');parent.childFocus?.focus({preventScroll:true});const body=editorDialogElement?.querySelector('.app-modal-form-body');if(body)body.scrollTop=parent.scrollTop;});
 }

	const canEditContractRelations=()=>['software.keys.create','software.keys.update','software.assignments.create','software.assignments.release','software.installations.create','software.installations.end','software.usage.create','software.usage.end'].some(code=>allowedOperation(code));

	function editorSnapshot() { return formSnapshot({editor,form:editor==='product'?productForm:editor==='contract'?contractForm:editor==='key'?keyForm:editor==='assignment'?assignmentForm:releaseForm}); }
	let hasDraftChanges = $derived(Boolean(editor) && initialEditorSnapshot !== editorSnapshot());
	function closeEditor(restoreFocus = true) { if (saving) return; if(suspendedContract && restoreFocus){restoreContractEditor();return;} if (targetSearchTimer) { clearTimeout(targetSearchTimer); targetSearchTimer = null; } ++targetRequest; const focusReturn = editorReturnFocus; const returnDetail = editorReturnDetail; editor = null; openEditorDate = null; editingProduct = null; editingContract = null; editingKey = null; releasing = null; fieldErrors = {}; confirmingDiscard = false; error = ''; editorReturnDetail = null; if (restoreFocus) { restoreDetailEditFocus = returnDetail === 'contract'; activeDetail = returnDetail; if (!returnDetail) void tick().then(() => focusReturn?.isConnected && focusReturn.focus()); } }
	function requestCloseEditor(fromEscape = false) { if (saving) return; if (hasDraftChanges && (fromEscape || Boolean(editingProduct || editingContract || editingKey))) confirmingDiscard = true; else closeEditor(); }
	function toggleEditorDate(field: string) { openEditorDate = openEditorDate === field ? null : field; }
	function focusEditor(focusReturn?: HTMLElement | null) { notice = ''; editorReturnDetail = activeDetail; editorReturnFocus = focusReturn ?? document.activeElement as HTMLElement; activeDetail = null; fieldErrors = {}; initialEditorSnapshot = editorSnapshot(); void tick().then(() => requestAnimationFrame(() => editorDialogElement?.querySelector<HTMLElement>('.form-select-trigger, input, textarea')?.focus())); }
	function clearFieldError(field: string) { if (!fieldErrors[field]) return; const next = { ...fieldErrors }; delete next[field]; fieldErrors = next; if (!Object.keys(next).length) error = ''; }
	function focusField(field: string) { const target = editorDialogElement?.querySelector<HTMLElement>(`.form-select-picker[data-field="${field}"] .form-select-trigger, .custom-date[data-field="${field}"] .date-trigger, [name="${field}"]`); target?.scrollIntoView({ block: 'nearest' }); target?.focus(); }
	function showFieldErrors(fields: Record<string, string>) { fieldErrors = fields; error = text.correctFields; void tick().then(() => focusField(Object.keys(fields)[0])); }
	function requiredError(label: string) { return formatLocaleTemplate(text.requiredField, label); }
	function validateEditor() {
		const fields: Record<string, string> = {};
		const required = (field: string, label: string, value: string) => { if (!value.trim()) fields[field] = requiredError(label); };
		const positive = (field: string, label: string, value: string, optional = false) => { const input = String(value ?? '').trim(); if (!input && optional) return; if (!/^\d+$/.test(input) || Number(input) < 1 || Number(input) > 1000000) fields[field] = formatLocaleTemplate(text.positiveNumber, label); };
		if (editor === 'product') { required('name', text.name, productForm.name); required('manufacturer', text.manufacturer, productForm.manufacturer); }
		if (editor === 'contract') {
			required('productId', text.product, contractForm.productId); required('reference', text.reference, contractForm.reference); required('licenseType', text.licenseType, contractForm.licenseType); positive('purchasedQuantity', text.purchasedQuantity, contractForm.purchasedQuantity); required('startsOn', text.startsOn, contractForm.startsOn);
			if (contractForm.licenseType === 'user') { positive('usersPerLicense', text.usersPerLicense, contractForm.usersPerLicense); positive('devicesPerUser', text.devicesPerUser, contractForm.devicesPerUser, true); }
			if (contractForm.licenseType === 'device') positive('usersPerDevice', text.usersPerDevice, contractForm.usersPerDevice, true);
			if (contractForm.licenseType === 'concurrent') positive('concurrentLimit', text.concurrentLimit, contractForm.concurrentLimit, true);
			required('amount',text.amount,contractForm.amount);required('currency',text.currency,contractForm.currency);
            if (contractForm.amount && (!/^\d{1,14}(?:\.\d{1,2})?$/.test(contractForm.amount))) fields.amount = formatLocaleTemplate(text.invalidValue, text.amount);
			if (contractForm.currency && !isFinancialCurrency(contractForm.currency)) fields.currency = formatLocaleTemplate(text.invalidValue, text.currency);
			if (contractForm.endsOn && contractForm.endsOn < contractForm.startsOn) fields.endsOn = text.endBeforeStart;
			if (contractForm.renewsOn && contractForm.renewsOn < contractForm.startsOn) fields.renewsOn = text.renewBeforeStart;
			if (Boolean(contractForm.amount) !== Boolean(contractForm.currency)) fields[contractForm.amount ? 'currency' : 'amount'] = text.amountCurrencyPair;
			if (contractForm.evidenceStatus === 'confirmed' && !contractForm.termsReference.trim() && !contractForm.evidenceReference.trim()) fields.termsReference = text.termsSourceRequired;
		}
		if (editor === 'key') { if (!editingKey) required('key', text.key, keyForm.key); if (keyForm.key && keyForm.key.length < 4) fields.key = text.keyTooShort; positive('activationLimit', text.activationLimit, keyForm.activationLimit, true); }
		if (editor === 'assignment') { required('targetId', text.target, assignmentForm.targetId); required('assignedOn', text.assignedOn, assignmentForm.assignedOn); }
		if (editor === 'release') required('releasedOn', text.releasedOn, releaseForm.releasedOn);
		return fields;
	}
	function editorKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || !editor || confirmingDiscard || !editorDialogElement) return;
		if (event.key === 'Escape') { event.preventDefault(); if (openEditorDate) { openEditorDate = null; return; } requestCloseEditor(true); return; }
		if (event.key !== 'Tab') return;
		const focusable = [...editorDialogElement.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')].filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
		const first = focusable[0], last = focusable.at(-1);
		if (!first || !last) return;
		if (!editorDialogElement.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
		else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
		else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
	}
	function clearReveal() { if (revealTimer) clearTimeout(revealTimer); revealTimer = null; revealKeyId = null; currentPassword = ''; revealedKey = ''; revealError = ''; }
	function openProduct(item: Product | null = null, focusReturn?: HTMLElement | null) { closeEditor(false); editingProduct = item; productForm = item ? { name: item.name, manufacturer: item.manufacturer, edition: item.edition ?? '', version: item.version ?? '', productCode: item.productCode ?? '', notes: item.notes ?? '' } : blankProduct(); editor = 'product'; focusEditor(focusReturn); }
	function openContract(item: Contract | null = null, focusReturn?: HTMLElement | null) {
		closeEditor(false); editingContract = item;
		contractForm = item ? { productId: String(item.productId), reference: item.reference, licenseType: item.licenseType, purchasedQuantity: String(item.purchasedQuantity), startsOn: date(item.startsOn), endsOn: date(item.endsOn), renewsOn: date(item.renewsOn), autoRenew: item.autoRenew, vendor: item.vendor ?? '', orderNumber: item.orderNumber ?? '', amount: item.amount ?? '', currency: item.currency ?? '', evidenceReference: item.evidenceReference ?? '', notes: item.notes ?? '', usersPerLicense: String(item.terms?.usersPerLicense ?? 1), devicesPerUser: String(item.terms?.devicesPerUser ?? ''), usersPerDevice: String(item.terms?.usersPerDevice ?? ''), concurrentLimit: String(item.terms?.concurrentLimit ?? ''), evidenceStatus: item.terms?.evidenceStatus ?? 'unverified', termsReference: item.terms?.termsReference ?? '', termsNotes: item.terms?.notes ?? '' } : blankContract();
		editor = 'contract'; focusEditor(focusReturn);
	}
	function openKey(item: Key | null = null) { beginRelatedEditor(); editingKey = item; keyForm = item ? { key: '', label: item.label ?? '', activationLimit: String(item.activationLimit ?? ''), expiresOn: date(item.expiresOn), notes: item.notes ?? '' } : blankKey(); editor = 'key'; focusEditor(); }
	function openAssignment() { beginRelatedEditor(); assignmentForm = blankAssignment(); targetSearch = ''; targets = []; editor = 'assignment'; void loadTargets().catch(() => error = text.loadFailed); focusEditor(); }
	function openRelease(item: Assignment) { beginRelatedEditor(); releasing = item; releaseForm = blankRelease(); editor = 'release'; focusEditor(); }
	async function send(path: string, method: string, body: unknown) {
		const response = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		if (!response.ok) {
			const payload = await response.json().catch(() => null) as { error?: { code?: string; details?: { field?: string; reason?: string }[] } } | null;
			const mapped: Record<string, string> = {};
			const labels: Record<string, string> = { name: text.name, manufacturer: text.manufacturer, productId: text.product, reference: text.reference, licenseType: text.licenseType, purchasedQuantity: text.purchasedQuantity, startsOn: text.startsOn, endsOn: text.endsOn, renewsOn: text.renewsOn, amount: text.amount, currency: text.currency, usersPerLicense: text.usersPerLicense, devicesPerUser: text.devicesPerUser, usersPerDevice: text.usersPerDevice, concurrentLimit: text.concurrentLimit, termsReference: text.termsReference, key: text.key, activationLimit: text.activationLimit, targetId: text.target, assignedOn: text.assignedOn, releasedOn: text.releasedOn };
			for (const detail of payload?.error?.details ?? []) if (detail.field && labels[detail.field]) mapped[detail.field] = formatLocaleTemplate(text.invalidValue, labels[detail.field]);
			if (response.status === 409 && editor === 'product') mapped.name = text.duplicateProduct;
			if (response.status === 409 && editor === 'contract') mapped.reference = text.duplicateContract;
			if (payload?.error?.code === 'TERMS_SOURCE_REQUIRED') mapped.termsReference = text.termsSourceRequired;
			if (payload?.error?.code === 'INVALID_DATE_RANGE') mapped[contractForm.endsOn && contractForm.endsOn < contractForm.startsOn ? 'endsOn' : 'renewsOn'] = contractForm.endsOn && contractForm.endsOn < contractForm.startsOn ? text.endBeforeStart : text.renewBeforeStart;
			if (Object.keys(mapped).length) showFieldErrors(mapped);
			else error = text.saveFailed;
			throw new Error('save_failed');
		}
		return response;
	}
	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!editor || saving || (editor==='contract'&&!allowedOperation(editingContract?'software.contracts.update':'software.contracts.create')) || (editor==='product'&&!allowedOperation(editingProduct?'software.products.update':'software.products.create'))) return;
		const validationErrors = validateEditor();
		if (Object.keys(validationErrors).length) { showFieldErrors(validationErrors); return; }
		saving = true; error = ''; notice = '';
		try {
			if (editor === 'product') {
				await send(editingProduct ? `/v1/software-products/${editingProduct.id}` : '/v1/software-products', editingProduct ? 'PATCH' : 'POST', productForm);
				await Promise.all([productList?.refresh(), loadProductChoices()]);
			} else if (editor === 'contract') {
				const body = { ...contractForm, productId: Number(contractForm.productId), purchasedQuantity: Number(contractForm.purchasedQuantity), usersPerLicense: contractForm.licenseType === 'user' ? Number(contractForm.usersPerLicense) : null, devicesPerUser: contractForm.licenseType === 'user' && contractForm.devicesPerUser ? Number(contractForm.devicesPerUser) : null, usersPerDevice: contractForm.licenseType === 'device' && contractForm.usersPerDevice ? Number(contractForm.usersPerDevice) : null, concurrentLimit: contractForm.licenseType === 'concurrent' && contractForm.concurrentLimit ? Number(contractForm.concurrentLimit) : null, amount: contractForm.amount === '' ? null : contractForm.amount, currency: contractForm.currency.toUpperCase() };
				await send(editingContract ? `/v1/software-contracts/${editingContract.id}` : '/v1/software-contracts', editingContract ? 'PATCH' : 'POST', body);
				await Promise.all([contractList?.refresh(), loadAlerts()]);
				if (editingContract && selected?.id === editingContract.id) await loadDetail(editingContract.id, false);
			} else if (editor === 'key' && selected) {
				const body = { ...keyForm, activationLimit: keyForm.activationLimit ? Number(keyForm.activationLimit) : null, ...(editingKey && !keyForm.key ? { key: undefined } : {}) };
				await send(editingKey ? `/v1/software-contracts/${selected.id}/keys/${editingKey.id}` : `/v1/software-contracts/${selected.id}/keys`, editingKey ? 'PUT' : 'POST', body);
				await loadDetail(selected.id);
			} else if (editor === 'assignment' && selected) {
				await send(`/v1/software-contracts/${selected.id}/assignments`, 'POST', { employeeId: selected.licenseType === 'user' ? Number(assignmentForm.targetId) : null, assetId: selected.licenseType === 'device' ? Number(assignmentForm.targetId) : null, keyId: assignmentForm.keyId ? Number(assignmentForm.keyId) : null, assignedOn: assignmentForm.assignedOn, plannedReleaseOn: assignmentForm.plannedReleaseOn, notes: assignmentForm.notes });
				await Promise.all([loadDetail(selected.id), contractList?.refresh()]);
			} else if (editor === 'release' && selected && releasing) {
				await send(`/v1/software-contracts/${selected.id}/assignments/${releasing.id}`, 'PATCH', releaseForm);
				await Promise.all([loadDetail(selected.id), contractList?.refresh()]);
			}
			const refreshError = error;
			saving = false; closeEditor(); notice = text.saved; error = refreshError;
		} catch { if (!error) error = text.saveFailed; }
		finally { saving = false; }
	}
	async function reveal(keyId: number) {
		if (!selected) return;
		revealError = ''; revealedKey = '';
		try {
			const response = await send(`/v1/software-contracts/${selected.id}/keys/${keyId}/revelations`, 'POST', { currentPassword });
			const payload = await apiData<{ key: string }>(response);
			revealedKey = payload.key; currentPassword = '';
			if (revealTimer) clearTimeout(revealTimer);
			revealTimer = setTimeout(clearReveal, 30000);
		} catch { revealError = text.keyNotAvailable; currentPassword = ''; }
	}
	async function removeProduct(item: Product) {
		if (!canDeleteProducts || !confirm(formatLocaleTemplate(text.deleteConfirm, item.name))) return;
		if (selectedProduct?.id === item.id) closeDetail();
		const response = await fetch(`/v1/software-products/${item.id}`, { method: 'DELETE' });
		if (!response.ok) { error = response.status === 409 ? text.deleteProductInUse : response.status === 403 ? text.deleteForbidden : text.deleteFailed; return; }
		closeEditor(false);await Promise.all([productList?.refresh(), loadProductChoices()]);
		notice = text.deleted;
	}
	async function removeContract(item: Contract) {
		if (!canDeleteContracts || !confirm(formatLocaleTemplate(text.deleteConfirm, `${item.product.name} · ${item.reference}`))) return;
		if (selected?.id === item.id) closeDetail();
		const response = await fetch(`/v1/software-contracts/${item.id}`, { method: 'DELETE' });
		if (!response.ok) { error = response.status === 409 ? text.deleteContractInUse : response.status === 403 ? text.deleteForbidden : text.deleteFailed; return; }
		suspendedContract=null;closeEditor(false);await Promise.all([contractList?.refresh(), loadAlerts()]);
		notice = text.deleted;
	}
</script>
{#snippet softwareEditor(mode:NonNullable<typeof editor>)}{@const modeTitle=mode==='contract'||mode==='product'?'editor-title':'software-child-editor-title'}{@const formId=mode==='contract'||mode==='product'?'software-editor-form':'software-child-editor-form'}
<ModalBackdrop>
				<dialog use:trackSoftwareEditor={mode} class="app-modal" class:app-modal--compact={mode !== 'contract'} open aria-modal="true" aria-labelledby={modeTitle}>
					<header><h2 id={modeTitle}>{mode === 'product' ? (editingProduct ? text.editProduct : text.addProduct) : mode === 'contract' ? (editingContract ? text.editContract : text.addContract) : mode === 'key' ? (editingKey ? text.editKey : text.addKey) : mode === 'assignment' ? text.assign : text.release}</h2><ModalMove/><IconActionButton type="button" class="app-modal-close" aria-label={text.close} disabled={saving} onclick={() => requestCloseEditor()} data-button-scope="button-fbef633d5e"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></IconActionButton></header>
					<form id={formId} hidden novalidate onsubmit={save}></form><div class="app-modal-form" use:associateSoftwareForm={formId}>
						<div class="app-modal-form-body">
							{#if error}<StatusNotice message={error} tone="error" onDismiss={() => error = ''} />{/if}
							{#if mode === 'product'}
<FormTabs label={text.products} {formId}><div data-form-panel="basic">

								<FormSection title={common.basicInformation} framed>
									<label><span>{text.name} <span class="required" aria-hidden="true">*</span></span><input name="name" bind:value={productForm.name} maxlength="255" placeholder={text.nameExample} class:invalid={Boolean(fieldErrors.name)} aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'software-name-error' : undefined} oninput={() => clearFieldError('name')} />{#if fieldErrors.name}<span id="software-name-error" class="field-error" role="alert">{fieldErrors.name}</span>{/if}</label>
									<label><span>{text.manufacturer} <span class="required" aria-hidden="true">*</span></span><input name="manufacturer" bind:value={productForm.manufacturer} maxlength="255" placeholder={text.manufacturerExample} class:invalid={Boolean(fieldErrors.manufacturer)} aria-invalid={Boolean(fieldErrors.manufacturer)} aria-describedby={fieldErrors.manufacturer ? 'software-manufacturer-error' : undefined} oninput={() => clearFieldError('manufacturer')} />{#if fieldErrors.manufacturer}<span id="software-manufacturer-error" class="field-error" role="alert">{fieldErrors.manufacturer}</span>{/if}</label>
									<label>{text.edition}<input bind:value={productForm.edition} maxlength="128" placeholder={text.editionExample} /></label><label>{text.version}<input bind:value={productForm.version} maxlength="128" placeholder={text.versionExample} /></label><label>{text.productCode}<input bind:value={productForm.productCode} maxlength="128" placeholder={text.productCodeExample} /></label>
								</FormSection>
								<FormSection title={text.notes} framed><label class="wide">{text.notes}<textarea bind:value={productForm.notes} maxlength="5000" placeholder={text.notesExample}></textarea></label></FormSection>

</div></FormTabs>{:else if mode === 'contract'}
<FormTabs label={text.contracts} kind="contract" {formId} formPanels={['basic','purchase','terms']}>
								<div data-form-panel="basic"><fieldset class="editor-fields" disabled={Boolean(editingContract)&&!allowedOperation('software.contracts.update')}>
<FormSection title={text.contractOverview} framed>
									<SearchSelect label={text.product} field="productId" value={contractForm.productId} options={[{ value: '', label: '-' }, ...productChoices.map((product) => ({ value: String(product.id), label: `${product.name} · ${product.manufacturer}` }))]} required error={fieldErrors.productId ?? ''} onOpen={() => openEditorDate = null} onSelect={(value) => { contractForm.productId = value; clearFieldError('productId'); }} />
									<label><span>{text.reference} <span class="required" aria-hidden="true">*</span></span><input name="reference" bind:value={contractForm.reference} maxlength="255" placeholder={text.contractReferenceExample} class:invalid={Boolean(fieldErrors.reference)} aria-invalid={Boolean(fieldErrors.reference)} aria-describedby={fieldErrors.reference ? 'software-reference-error' : undefined} oninput={() => clearFieldError('reference')} />{#if fieldErrors.reference}<span id="software-reference-error" class="field-error" role="alert">{fieldErrors.reference}</span>{/if}</label>
									<SearchSelect label={text.licenseType} field="licenseType" value={contractForm.licenseType} options={[{ value: 'user', label: text.userLicense }, { value: 'device', label: text.deviceLicense }, { value: 'concurrent', label: text.concurrentLicense }]} required searchable={false} error={fieldErrors.licenseType ?? ''} onOpen={() => openEditorDate = null} onSelect={(value) => { contractForm.licenseType = value as Contract['licenseType']; clearFieldError('licenseType'); }} />
									<label><span>{text.purchasedQuantity} <span class="required" aria-hidden="true">*</span></span><input name="purchasedQuantity" value={contractForm.purchasedQuantity} type="number" min="1" max="1000000" placeholder={text.quantityExample} class:invalid={Boolean(fieldErrors.purchasedQuantity)} aria-invalid={Boolean(fieldErrors.purchasedQuantity)} aria-describedby={fieldErrors.purchasedQuantity ? 'software-quantity-error' : undefined} oninput={(event) => { contractForm.purchasedQuantity = event.currentTarget.value; clearFieldError('purchasedQuantity'); }} />{#if fieldErrors.purchasedQuantity}<span id="software-quantity-error" class="field-error" role="alert">{fieldErrors.purchasedQuantity}</span>{/if}</label>
									<DatePicker label={text.startsOn} field="startsOn" value={contractForm.startsOn} required error={fieldErrors.startsOn ?? ''} open={openEditorDate === 'startsOn'} onToggle={() => toggleEditorDate('startsOn')} onSelect={(value) => { contractForm.startsOn = value; openEditorDate = null; clearFieldError('startsOn'); }} />
									<DatePicker label={text.endsOn} field="endsOn" value={contractForm.endsOn} error={fieldErrors.endsOn ?? ''} open={openEditorDate === 'endsOn'} onToggle={() => toggleEditorDate('endsOn')} onSelect={(value) => { contractForm.endsOn = value; openEditorDate = null; clearFieldError('endsOn'); }} />
									<DatePicker label={text.renewsOn} field="renewsOn" value={contractForm.renewsOn} error={fieldErrors.renewsOn ?? ''} open={openEditorDate === 'renewsOn'} onToggle={() => toggleEditorDate('renewsOn')} onSelect={(value) => { contractForm.renewsOn = value; openEditorDate = null; clearFieldError('renewsOn'); }} />
									<label class="checkbox"><input bind:checked={contractForm.autoRenew} type="checkbox" />{text.autoRenew}</label>
								</FormSection>
<FormSection title={text.additionalInfo} framed><label class="wide">{text.notes}<textarea bind:value={contractForm.notes} maxlength="5000" placeholder={text.notesExample}></textarea></label></FormSection>
</fieldset></div><div data-form-panel="purchase"><fieldset class="editor-fields" disabled={Boolean(editingContract)&&!allowedOperation('software.contracts.update')}>
<FormSection title={text.purchaseDetails} framed>
									<label>{text.vendor}<input bind:value={contractForm.vendor} maxlength="255" placeholder={text.vendorExample} /></label><label>{text.orderNumber}<input bind:value={contractForm.orderNumber} maxlength="128" placeholder={text.orderNumberExample} /></label>
									<label><span>{text.amount} <span class="required">*</span></span><input required name="amount" value={contractForm.amount} type="number" min="0" step="0.01" placeholder={text.amountExample} class:invalid={Boolean(fieldErrors.amount)} aria-invalid={Boolean(fieldErrors.amount)} aria-describedby={fieldErrors.amount ? 'software-amount-error' : undefined} oninput={(event) => { contractForm.amount = event.currentTarget.value; clearFieldError('amount'); }} />{#if fieldErrors.amount}<span id="software-amount-error" class="field-error" role="alert">{fieldErrors.amount}</span>{/if}</label>
									<div class="currency-field"><SearchSelect required label={text.currency} field="currency" value={isFinancialCurrency(contractForm.currency) ? contractForm.currency : ''} options={[{ value: '', label: '-' }, ...currencyOptions]} searchable={false} error={fieldErrors.currency ?? ''} onOpen={() => openEditorDate = null} onSelect={(value) => { contractForm.currency = value; clearFieldError('currency'); }} />{#if contractForm.currency && !isFinancialCurrency(contractForm.currency)}<small class="legacy-currency">{contractForm.currency}</small>{/if}</div>
									<label class="wide">{text.evidenceReference}<input bind:value={contractForm.evidenceReference} maxlength="2048" placeholder={text.documentReferenceExample} /></label>
								</FormSection>
</fieldset></div><div data-form-panel="terms"><fieldset class="editor-fields" disabled={Boolean(editingContract)&&!allowedOperation('software.contracts.update')}>
<FormSection title={text.usageTerms} framed>
									{#if contractForm.licenseType === 'user'}
										<label><span>{text.usersPerLicense} <span class="required" aria-hidden="true">*</span></span><input name="usersPerLicense" value={contractForm.usersPerLicense} type="number" min="1" max="1000000" placeholder={text.usersPerLicenseExample} class:invalid={Boolean(fieldErrors.usersPerLicense)} aria-invalid={Boolean(fieldErrors.usersPerLicense)} aria-describedby={fieldErrors.usersPerLicense ? 'software-users-error' : undefined} oninput={(event) => { contractForm.usersPerLicense = event.currentTarget.value; clearFieldError('usersPerLicense'); }} />{#if fieldErrors.usersPerLicense}<span id="software-users-error" class="field-error" role="alert">{fieldErrors.usersPerLicense}</span>{/if}</label>
										<label>{text.devicesPerUser}<input name="devicesPerUser" value={contractForm.devicesPerUser} type="number" min="1" max="1000000" placeholder={text.devicesPerUserExample} class:invalid={Boolean(fieldErrors.devicesPerUser)} aria-invalid={Boolean(fieldErrors.devicesPerUser)} aria-describedby={fieldErrors.devicesPerUser ? 'software-devices-error' : undefined} oninput={(event) => { contractForm.devicesPerUser = event.currentTarget.value; clearFieldError('devicesPerUser'); }} />{#if fieldErrors.devicesPerUser}<span id="software-devices-error" class="field-error" role="alert">{fieldErrors.devicesPerUser}</span>{/if}</label>
									{:else if contractForm.licenseType === 'device'}<label>{text.usersPerDevice}<input name="usersPerDevice" value={contractForm.usersPerDevice} type="number" min="1" max="1000000" placeholder={text.usersPerDeviceExample} class:invalid={Boolean(fieldErrors.usersPerDevice)} aria-invalid={Boolean(fieldErrors.usersPerDevice)} aria-describedby={fieldErrors.usersPerDevice ? 'software-per-device-error' : undefined} oninput={(event) => { contractForm.usersPerDevice = event.currentTarget.value; clearFieldError('usersPerDevice'); }} />{#if fieldErrors.usersPerDevice}<span id="software-per-device-error" class="field-error" role="alert">{fieldErrors.usersPerDevice}</span>{/if}</label>
									{:else}<label>{text.concurrentLimit}<input name="concurrentLimit" value={contractForm.concurrentLimit} type="number" min="1" max="1000000" placeholder={text.concurrentLimitExample} class:invalid={Boolean(fieldErrors.concurrentLimit)} aria-invalid={Boolean(fieldErrors.concurrentLimit)} aria-describedby={fieldErrors.concurrentLimit ? 'software-concurrent-error' : undefined} oninput={(event) => { contractForm.concurrentLimit = event.currentTarget.value; clearFieldError('concurrentLimit'); }} />{#if fieldErrors.concurrentLimit}<span id="software-concurrent-error" class="field-error" role="alert">{fieldErrors.concurrentLimit}</span>{/if}</label>{/if}
									<SearchSelect label={text.evidenceStatus} field="evidenceStatus" value={contractForm.evidenceStatus} options={[{ value: 'unverified', label: text.unverified }, { value: 'confirmed', label: text.confirmed }]} searchable={false} onOpen={() => openEditorDate = null} onSelect={(value) => contractForm.evidenceStatus = value as Terms['evidenceStatus']} />
									<label class="wide">{text.termsReference}<input name="termsReference" bind:value={contractForm.termsReference} maxlength="2048" placeholder={text.termsReferenceExample} class:invalid={Boolean(fieldErrors.termsReference)} aria-invalid={Boolean(fieldErrors.termsReference)} aria-describedby={fieldErrors.termsReference ? 'software-terms-source-error' : undefined} oninput={() => clearFieldError('termsReference')} />{#if fieldErrors.termsReference}<span id="software-terms-source-error" class="field-error" role="alert">{fieldErrors.termsReference}</span>{/if}</label><label class="wide">{text.termsNotes}<textarea bind:value={contractForm.termsNotes} maxlength="5000" placeholder={text.termsNotesExample}></textarea></label>
								</FormSection>
</fieldset></div><div data-form-panel="usage">{#if editingContract && selected}{@render contractUsage(true)}{:else}<p>{common.relatedAfterCreate}</p>{/if}</div>
<div data-form-panel="keys">{#if editingContract && selected}{@render contractKeys(true)}{:else}<p>{common.relatedAfterCreate}</p>{/if}</div></FormTabs>{:else if mode === 'key'}
								<FormSection title={text.key} framed>
									<label><span>{text.key}{#if !editingKey} <span class="required" aria-hidden="true">*</span>{/if}</span><input name="key" bind:value={keyForm.key} type="password" autocomplete="new-password" minlength="4" maxlength="2048" placeholder={text.productKeyExample} class:invalid={Boolean(fieldErrors.key)} aria-invalid={Boolean(fieldErrors.key)} aria-describedby={fieldErrors.key ? 'software-key-error' : undefined} oninput={() => clearFieldError('key')} />{#if fieldErrors.key}<span id="software-key-error" class="field-error" role="alert">{fieldErrors.key}</span>{/if}</label>
									<label>{text.keyLabel}<input bind:value={keyForm.label} maxlength="255" placeholder={text.keyLabelExample} /></label><label>{text.activationLimit}<input name="activationLimit" value={keyForm.activationLimit} type="number" min="1" max="1000000" placeholder={text.activationLimitExample} class:invalid={Boolean(fieldErrors.activationLimit)} aria-invalid={Boolean(fieldErrors.activationLimit)} aria-describedby={fieldErrors.activationLimit ? 'software-activation-error' : undefined} oninput={(event) => { keyForm.activationLimit = event.currentTarget.value; clearFieldError('activationLimit'); }} />{#if fieldErrors.activationLimit}<span id="software-activation-error" class="field-error" role="alert">{fieldErrors.activationLimit}</span>{/if}</label>
									<DatePicker label={text.keyExpiresOn} field="expiresOn" value={keyForm.expiresOn} open={openEditorDate === 'expiresOn'} onToggle={() => toggleEditorDate('expiresOn')} onSelect={(value) => { keyForm.expiresOn = value; openEditorDate = null; }} />
									<label class="wide">{text.notes}<textarea bind:value={keyForm.notes} maxlength="5000" placeholder={text.notesExample}></textarea></label>
								</FormSection>
							{:else if mode === 'assignment'}
								<FormSection title={text.target} framed>
									<SearchInput label={text.targetSearch} value={targetSearch} placeholder={text.targetSearch} onValueChange={searchTargets} />
									<SearchSelect label={text.target} field="targetId" value={assignmentForm.targetId} options={[{ value: '', label: '-' }, ...targets.map((target) => ({ value: String(target.id), label: targetOption(target) }))]} required error={fieldErrors.targetId ?? ''} onOpen={() => openEditorDate = null} onSelect={(value) => { assignmentForm.targetId = value; clearFieldError('targetId'); }} />
									<DatePicker label={text.assignedOn} field="assignedOn" value={assignmentForm.assignedOn} required error={fieldErrors.assignedOn ?? ''} open={openEditorDate === 'assignedOn'} onToggle={() => toggleEditorDate('assignedOn')} onSelect={(value) => { assignmentForm.assignedOn = value; openEditorDate = null; clearFieldError('assignedOn'); }} />
									<DatePicker label={text.plannedReleaseOn} field="plannedReleaseOn" value={assignmentForm.plannedReleaseOn} open={openEditorDate === 'plannedReleaseOn'} onToggle={() => toggleEditorDate('plannedReleaseOn')} onSelect={(value) => { assignmentForm.plannedReleaseOn = value; openEditorDate = null; }} />
									<SearchSelect label={text.keySelect} field="keyId" value={assignmentForm.keyId} options={[{ value: '', label: '-' }, ...keys.map((item) => ({ value: String(item.id), label: item.label ? `${item.label} · •••• ${item.lastFour}` : `•••• ${item.lastFour}` }))]} onOpen={() => openEditorDate = null} onSelect={(value) => assignmentForm.keyId = value} />
									<label class="wide">{text.notes}<textarea bind:value={assignmentForm.notes} maxlength="5000" placeholder={text.notesExample}></textarea></label>
								</FormSection>
							{:else}
								<FormSection title={text.release} framed>
									<p class="wide">{releasing ? targetName(releasing) : ''}</p>
									<DatePicker label={text.releasedOn} field="releasedOn" value={releaseForm.releasedOn} required error={fieldErrors.releasedOn ?? ''} open={openEditorDate === 'releasedOn'} onToggle={() => toggleEditorDate('releasedOn')} onSelect={(value) => { releaseForm.releasedOn = value; openEditorDate = null; clearFieldError('releasedOn'); }} />
									<DatePicker label={text.deactivatedOn} field="deactivatedOn" value={releaseForm.deactivatedOn} open={openEditorDate === 'deactivatedOn'} onToggle={() => toggleEditorDate('deactivatedOn')} onSelect={(value) => { releaseForm.deactivatedOn = value; openEditorDate = null; }} />
									<label class="wide">{text.releaseReason}<textarea bind:value={releaseForm.releaseReason} maxlength="1000" placeholder={text.releaseReasonExample}></textarea></label>
								</FormSection>
							{/if}
						</div>
						<footer class="app-modal-footer">{#if mode==='product' && editingProduct && canDeleteProducts && allowedOperation('software.products.delete')}<ModalActionButton class="app-danger-action editor-delete" type="button" disabled={saving} onclick={()=>void removeProduct(editingProduct!)} variant="danger" data-button-scope="button-fbef633d5e">{common.delete}</ModalActionButton>{/if}{#if mode==='contract' && editingContract && canDeleteContracts && allowedOperation('software.contracts.delete')}<ModalActionButton class="app-danger-action editor-delete" type="button" disabled={saving} onclick={()=>void removeContract(editingContract!)} variant="danger" data-button-scope="button-fbef633d5e">{common.delete}</ModalActionButton>{/if}<ModalActionButton type="button" class="secondary" disabled={saving} onclick={() => requestCloseEditor()} variant="secondary" data-button-scope="button-fbef633d5e">{text.cancel}</ModalActionButton><ModalActionButton type="submit" form={formId} class="app-primary-action" disabled={saving || (mode==='contract'&&!allowedOperation(editingContract?'software.contracts.update':'software.contracts.create')) || (mode==='product'&&!allowedOperation(editingProduct?'software.products.update':'software.products.create'))} variant="primary" data-button-scope="button-fbef633d5e">{saving ? common.saving : mode === 'release' ? text.confirmRelease : text.save}</ModalActionButton></footer>
					</div>
				</dialog>
			</ModalBackdrop>
{/snippet}

{#snippet contractKeys(editable = false)}{#if selected}
<section class="app-detail-section"><div class="section-heading"><h3>{text.key}</h3>{#if editable && canWriteKeys && allowedOperation('software.keys.create')}<AddButton label={text.addKey} onclick={() => openKey()} />{/if}</div>
                    {#if editable}<p>{common.relatedSaveNotice}</p>{/if}
					<div class="table-wrap app-table-scroll app-table-scroll--bounded mobile-record-table"><table><thead><tr><th>{text.keyLabel}</th><th>{text.key}</th><th>{text.activationLimit}</th><th>{text.keyExpiresOn}</th><th></th></tr></thead><tbody>{#each keys as item}<tr><td data-label={text.keyLabel}>{item.label ?? ''}</td><td data-label={text.key}>•••• {item.lastFour}</td><td data-label={text.activationLimit}>{count(item.activationLimit)}</td><td data-label={text.keyExpiresOn}>{date(item.expiresOn)}</td><td>{#if editable && canWriteKeys && allowedOperation('software.keys.update')}<TextActionButton type="button" class="text-button" onclick={() => openKey(item)} data-button-scope="button-fbef633d5e">{text.editKey}</TextActionButton>{/if}{#if canReadKeys && allowedOperation('software.keys.reveal')}<TextActionButton type="button" class="text-button" onclick={() => { clearReveal(); revealKeyId = item.id; }} data-button-scope="button-fbef633d5e">{text.reveal}</TextActionButton>{/if}</td></tr>{:else}<tr><td colspan="5">{text.noKeys}</td></tr>{/each}</tbody></table></div>
					{#if revealKeyId !== null}<div class="reveal-panel"><h3>{text.reveal}</h3><p>{text.keyWarning}</p><form onsubmit={(event) => { event.preventDefault(); void reveal(revealKeyId!); }}><label><span>{text.currentPassword} <span class="required" aria-hidden="true">*</span></span><input type="password" bind:value={currentPassword} autocomplete="current-password" placeholder={text.currentPasswordPlaceholder} required /></label><ModalActionButton type="submit" class="app-primary-action" variant="primary" data-button-scope="button-fbef633d5e">{text.reveal}</ModalActionButton><ModalActionButton type="button" class="secondary" onclick={clearReveal} variant="secondary" data-button-scope="button-fbef633d5e">{text.close}</ModalActionButton></form>{#if revealError}<p role="alert">{revealError}</p>{/if}{#if revealedKey}<output>{revealedKey}</output>{/if}</div>{/if}
				</section>
{/if}{/snippet}

{#snippet contractUsage(editable = false)}{#if selected}
<section class="app-detail-section"><div class="section-heading"><h3>{text.recordedUse}</h3>{#if editable && allowedOperation('software.assignments.create') && selected.licenseType !== 'concurrent'}<AddButton label={text.assign} onclick={openAssignment} />{/if}</div>
                    {#if editable}<p>{common.relatedSaveNotice}</p>{/if}
					<div class="table-wrap app-table-scroll app-table-scroll--bounded mobile-record-table"><table><thead><tr><th>{text.target}</th><th>{text.assignedOn}</th><th>{text.plannedReleaseOn}</th><th>{text.releasedOn}</th><th></th></tr></thead><tbody>{#each assignments as item}<tr><td data-label={text.target}>{targetName(item)}</td><td data-label={text.assignedOn}>{date(item.assignedOn)}</td><td data-label={text.plannedReleaseOn}>{date(item.plannedReleaseOn)}</td><td data-label={text.releasedOn}>{date(item.releasedOn)}</td><td>{#if editable && allowedOperation('software.assignments.release') && !item.releasedOn}<TextActionButton type="button" class="text-button" onclick={() => openRelease(item)} data-button-scope="button-fbef633d5e">{text.release}</TextActionButton>{/if}</td></tr>{:else}<tr><td colspan="5">{text.noAssignments}</td></tr>{/each}</tbody></table></div>
				</section>
				{#if selected.licenseType !== 'concurrent'}<div class="app-detail-section">{#key selected.id}<SoftwareInstallationsSection readOnly={!editable} contractId={selected.id} capabilities={usageCapabilities} onChanged={async () => { if (selected) await Promise.all([loadDetail(selected.id, false), contractList?.refresh()]); }} />{/key}</div>{/if}
{/if}{/snippet}


{#snippet detailMessages()}
	{#if error}<StatusNotice message={error} tone="error" onDismiss={() => error = ''} />{/if}
	{#if notice}<StatusNotice message={notice} tone="success" onDismiss={() => notice = ''} />{/if}
{/snippet}

<svelte:window onkeydown={editorKeydown} />

{#snippet mobileProduct(item: Product)}<div class="mobile-software"><strong>{item.name}</strong><span>{item.manufacturer}</span><span>{item.edition ?? ''} {item.version ?? ''}</span></div>{/snippet}
{#snippet mobileContract(item: Contract)}<div class="mobile-software"><strong>{item.product.name}</strong><span>{item.reference} · {typeLabel(item.licenseType)}</span><span>{text.allocated}: {item.metrics.allocated}{#if item.metrics.remaining !== null} · {text.remaining}: {count(item.metrics.remaining)}{/if}</span>{#if item.metrics.daysToRenewal !== null}<span class="renewal-value">{text.renewal}: {renewal(item.metrics)}</span>{/if}<span class="status" data-status={item.metrics.status}>{statusLabel(item.metrics.status)}</span></div>{/snippet}

<AssetManagementShell title={text.title}>
<div class="software-page">
	<MasterPageHeader title={text.title} />
	{#if error && !editor && !activeDetail}<StatusNotice message={error} tone="error" onDismiss={() => error = ''} />{/if}
	{#if notice && !editor && !activeDetail}<StatusNotice message={notice} tone="success" onDismiss={() => notice = ''} />{/if}
	{#if loading}<LoadingSpinner label={text.loading} />{:else}
		<PageTabs bind:active={activeTab} label={text.title} idPrefix="software" storageKey="software-tab" tabs={[{id:'alerts',label:text.renewalAlerts,count:alerts.length},{id:'contracts',label:text.contracts},{id:'products',label:text.products}]} />
		<div id="software-alerts" role="tabpanel" aria-labelledby="software-alerts-tab" hidden={activeTab !== 'alerts'} tabindex="0">
		<section class="software-card" aria-labelledby="renewal-title">
			<h2 id="renewal-title">{text.renewalAlerts} ({alerts.length})</h2><div id="renewal-content"><p class="help">{text.renewalAlertDescription}</p>
			{#if alerts.length === 0}<p class="empty">{text.noAlerts}</p>{:else}<ul class="alert-list">{#each alerts as item}<li><ActionButton type="button" onclick={(event) => void loadDetail(item.id, true, event.currentTarget)} variant="secondary" data-button-scope="button-fbef633d5e">{item.product.name} · {item.reference}</ActionButton><span class:overdue={item.metrics.daysToRenewal !== null && item.metrics.daysToRenewal < 0}>{renewal(item.metrics)}</span></li>{/each}</ul>{/if}
		</div></section></div>
		{#snippet productActions()}{#if allowedOperation('software.products.create')}<AddButton label={text.addProduct} onclick={() => openProduct()} />{/if}{/snippet}
		<div id="software-products" class="software-list-panel" role="tabpanel" aria-labelledby="software-products-tab" hidden={activeTab !== 'products'} tabindex="0"><MasterList mobileItem={mobileProduct} bind:this={productList} endpoint="/v1/software-products" searchParam="q" title={text.products} listHeading="" description="" initialSortBy="name" pageSizeStorageKey="software-products-page-size" sortStorageKey="software-products-sort" minTableWidth={650} canDetail actionLabel={(item) => (item as Product).name} toolbarFilters={productActions} loadingLabel={text.loading} emptyLabel={text.noProducts} columns={[
			{ key: 'name', label: text.name, width: 28, value: (item) => (item as Product).name },
			{ key: 'manufacturer', label: text.manufacturer, width: 27, value: (item) => (item as Product).manufacturer },
			{ key: 'edition', label: text.edition, width: 19, sortable: false, value: (item) => (item as Product).edition },
			{ key: 'version', label: text.version, width: 19, sortable: false, value: (item) => (item as Product).version }
		]} onDetail={(item, trigger) => void loadProductDetail(item as Product, trigger ?? undefined)} /></div>
		{#if selectedProduct && activeDetail === 'product' && !editor}
			<DetailModal title={selectedProduct.name} titleId="product-detail-title" closeLabel={text.close} returnFocus={detailReturnFocus} compact onClose={closeDetail}>
				{#snippet headerActions()}<DetailActionButtons editing={false} editLabel={text.editProduct} deleteLabel={common.delete} onEdit={allowedOperation('software.products.update') ? () => openProduct(selectedProduct) : undefined} onDelete={canDeleteProducts ? () => void removeProduct(selectedProduct!) : undefined} />{/snippet}
				{@render detailMessages()}
{#if selectedProduct}{#snippet tabInformation()}{#if selectedProduct}				<section class="app-detail-section"><h3>{common.basicInformation}</h3><dl class="app-detail-grid">
					<div><dt>{text.manufacturer}</dt><dd>{selectedProduct.manufacturer}</dd></div>
					<div><dt>{text.edition}</dt><dd>{selectedProduct.edition ?? ''}</dd></div>
					<div><dt>{text.version}</dt><dd>{selectedProduct.version ?? ''}</dd></div>
					<div><dt>{text.productCode}</dt><dd>{selectedProduct.productCode ?? ''}</dd></div>
					<div class="app-detail-wide"><dt>{text.notes}</dt><dd class="app-detail-notes">{selectedProduct.notes ?? ''}</dd></div>
				</dl></section>
				{/if}{/snippet}
{#snippet tabHistory()}{#if selectedProduct}<ChangeHistorySection collapsible={false} entries={productHistoryEntries} fieldLabels={historyFields} actionLabels={historyActions} />{/if}{/snippet}
<DetailTabs label={common.basicInformation} tabs={[{id:"basic",label:common.basicInformation,content:tabInformation},{id:"history",label:common.history,content:tabHistory}]} />{/if}
			</DetailModal>
		{/if}
		{#snippet contractActions()}{#if allowedOperation('software.contracts.create')}<AddButton label={text.addContract} onclick={() => openContract()} disabled={productChoices.length === 0} />{/if}{/snippet}
		{#snippet contractRenewalCell(item: Contract)}<span class="renewal-value">{renewal(item.metrics)}</span>{/snippet}
		{#snippet contractStatusCell(item: Contract)}<span class="status" data-status={item.metrics.status}>{statusLabel(item.metrics.status)}</span>{/snippet}
		<div id="software-contracts" class="software-list-panel" role="tabpanel" aria-labelledby="software-contracts-tab" hidden={activeTab !== 'contracts'} tabindex="0"><MasterList mobileItem={mobileContract} bind:this={contractList} endpoint="/v1/software-contracts" searchParam="q" title={text.contracts} listHeading="" description="" initialSortBy="reference" pageSizeStorageKey="software-contracts-page-size" sortStorageKey="software-contracts-sort" minTableWidth={900} canDetail actionLabel={(item) => `${(item as Contract).product.name} · ${(item as Contract).reference}`} toolbarFilters={contractActions} loadingLabel={text.loading} emptyLabel={text.noContracts} columns={[
			{ key: 'product', label: text.product, width: 17, sortable: false, value: (item) => (item as Contract).product.name },
			{ key: 'reference', label: text.contractColumn, width: 14, value: (item) => (item as Contract).reference },
			{ key: 'licenseType', label: text.licenseType, width: 13, sortable: false, value: (item) => typeLabel((item as Contract).licenseType) },
			{ key: 'allocated', label: text.allocated, width: 10, align: 'right', sortable: false, value: (item) => (item as Contract).metrics.allocated },
			{ key: 'remaining', label: text.remaining, width: 11, align: 'right', sortable: false, value: (item) => count((item as Contract).metrics.remaining) },
			{ key: 'renewsOn', label: text.renewal, width: 16, align: 'right', cell: contractRenewalCell },
			{ key: 'status', label: text.complianceStatus, width: 19, sortable: false, cell: contractStatusCell }
		]} onDetail={(item, trigger) => { forgetDetailReturn(trigger, 'detail-title'); void loadDetail(item.id, true, trigger ?? undefined); }} /></div>
		{#if selected && activeDetail === 'contract' && !editor}
			<DetailModal title={`${selected.product.name} · ${selected.reference}`} titleId="detail-title" closeLabel={text.close} returnFocus={detailReturnFocus} initialFocusSelector={restoreDetailEditFocus && canManage ? '.detail-header-edit' : '.app-modal-close'} onClose={closeDetail}>
				{#snippet headerActions()}<DetailActionButtons editing={false} editLabel={text.editContract} deleteLabel={common.delete} onEdit={allowedOperation('software.contracts.update') || allowedOperation('software.contracts.delete') || canEditContractRelations() ? () => openContract(selected) : undefined} onDelete={canDeleteContracts ? () => void removeContract(selected!) : undefined} />{/snippet}
				{@render detailMessages()}
				{#if selected}
{#snippet contractBasic()}{#if selected}
<section class="app-detail-section">
					<h3>{text.complianceStatus}</h3>
					<p class="status" data-status={selected.metrics.status}>{statusLabel(selected.metrics.status)}</p>
					<div class="metric-grid">
						<div><span>{text.purchasedQuantity}</span><strong>{selected.purchasedQuantity}</strong></div>
						<div><span>{text.capacity}</span><strong>{count(selected.metrics.capacity)} {selected.metrics.capacity === null ? '' : selected.metrics.countingUnit === 'employee' ? text.unitEmployee : selected.metrics.countingUnit === 'asset' ? text.unitAsset : ''}</strong></div>
						<div><span>{text.allocated}</span><strong>{selected.metrics.allocated}</strong></div>
						<div><span>{text.remaining}</span><strong>{count(selected.metrics.remaining)}</strong></div>
						<div><span>{text.overage}</span><strong>{count(selected.metrics.overage)}</strong></div>
						<div><span>{text.renewal}</span><strong class:overdue={selected.metrics.daysToRenewal !== null && selected.metrics.daysToRenewal < 0}>{renewal(selected.metrics)}</strong></div>
					</div>
					{#if selected.licenseType !== 'concurrent'}
						<div class="metric-grid observation-metrics"><div><span>{text.observedInstallations}</span><strong>{selected.metrics.observedInstallations}</strong></div><div><span>{text.observedUsers}</span><strong>{selected.metrics.observedUsers}</strong></div><div><span>{text.unmatchedRecords}</span><strong>{selected.metrics.unmatchedRecords}</strong></div><div><span>{text.overLimitDevices}</span><strong>{selected.metrics.overLimitDevices}</strong></div><div><span>{text.overLimitUsers}</span><strong>{selected.metrics.overLimitUsers}</strong></div></div>
						{#if selected.metrics.missingObservation}<p class="help">{text.missingObservation}</p>{/if}
					{/if}
				</section>
				<section class="app-detail-section"><h3>{text.contractOverview}</h3><dl class="app-detail-grid">
					<div><dt>{text.licenseType}</dt><dd>{typeLabel(selected.licenseType)}</dd></div>
					<div><dt>{text.startsOn}</dt><dd>{date(selected.startsOn)}</dd></div>
					<div><dt>{text.endsOn}</dt><dd class:overdue={selected.renewsOn === null && selected.metrics.daysToRenewal !== null && selected.metrics.daysToRenewal < 0}>{date(selected.endsOn)}</dd></div>
					<div><dt>{text.renewsOn}</dt><dd class:overdue={selected.renewsOn !== null && selected.metrics.daysToRenewal !== null && selected.metrics.daysToRenewal < 0}>{date(selected.renewsOn)}</dd></div>
					<div><dt>{text.autoRenew}</dt><dd>{selected.autoRenew ? common.yes : common.no}</dd></div>
				</dl></section>
<section class="app-detail-section"><h3>{text.additionalInfo}</h3><dl class="app-detail-grid"><div class="app-detail-wide"><dt>{text.notes}</dt><dd class="app-detail-notes">{selected.notes ?? ''}</dd></div></dl></section>

{/if}{/snippet}
{#snippet contractPurchase()}{#if selected}
<section class="app-detail-section"><h3>{text.purchaseDetails}</h3><dl class="app-detail-grid">
					<div><dt>{text.vendor}</dt><dd>{selected.vendor ?? ''}</dd></div>
					<div><dt>{text.orderNumber}</dt><dd>{selected.orderNumber ?? ''}</dd></div>
					<div><dt>{text.amount}</dt><dd>{displayPurchaseMoney(selected.amount,selected.currency,$localization.displayLanguage)}</dd></div>
					<div class="app-detail-wide"><dt>{text.evidenceReference}</dt><dd>{selected.evidenceReference ?? ''}</dd></div>
				</dl></section>
{/if}{/snippet}
{#snippet contractTerms()}{#if selected}
<section class="app-detail-section"><h3>{text.usageTerms}</h3>
					{#if selected.licenseType === 'concurrent'}<p class="help">{text.concurrentNote}</p>{:else if selected.terms?.devicesPerUser}<p class="help">{text.termsNote}</p>{/if}
					<dl class="app-detail-grid">
						<div><dt>{text.usersPerLicense}</dt><dd>{count(selected.terms?.usersPerLicense ?? null)}</dd></div>
						<div><dt>{text.devicesPerUser}</dt><dd>{count(selected.terms?.devicesPerUser ?? null)}</dd></div>
						<div><dt>{text.usersPerDevice}</dt><dd>{count(selected.terms?.usersPerDevice ?? null)}</dd></div>
						<div><dt>{text.concurrentLimit}</dt><dd>{count(selected.terms?.concurrentLimit ?? null)}</dd></div>
						<div><dt>{text.evidenceStatus}</dt><dd>{selected.terms ? selected.terms.evidenceStatus === 'confirmed' ? text.confirmed : text.unverified : ''}</dd></div>
						<div class="app-detail-wide"><dt>{text.termsReference}</dt><dd>{selected.terms?.termsReference ?? ''}</dd></div>
						<div class="app-detail-wide"><dt>{text.termsNotes}</dt><dd class="app-detail-notes">{selected.terms?.notes ?? ''}</dd></div>
					</dl>
				</section>
{/if}{/snippet}


{#snippet contractHistory()}{#if selected}
<ChangeHistorySection collapsible={false} entries={contractHistoryEntries} fieldLabels={historyFields} actionLabels={historyActions} dateFields={['startsOn', 'endsOn', 'renewsOn', 'assignedOn', 'releasedOn', 'deactivatedOn', 'expiresOn']} />
{/if}{/snippet}
<DetailTabs bind:active={contractDetailTab} kind="contract" label={common.detail} tabs={[{id:'basic',label:common.detailContractInformation,content:contractBasic},{id:'purchase',label:text.purchaseDetails,content:contractPurchase},{id:'terms',label:text.usageTerms,content:contractTerms},{id:'usage',label:common.detailUsageInformation,content:contractUsage},{id:'keys',label:text.key,content:contractKeys},{id:'history',label:common.history,content:contractHistory}]} />
{/if}

			</DetailModal>
		{/if}
		{#if editor}
			{#if editor==='contract'||suspendedContract}<div hidden={editor!=='contract'} inert={editor!=='contract'}>{@render softwareEditor('contract')}</div>{/if}{#if editor && editor!=='contract'}{@render softwareEditor(editor)}{/if}
			{#if confirmingDiscard}<DiscardChangesDialog onContinue={() => confirmingDiscard = false} onDiscard={() => closeEditor()} />{/if}
		{/if}
	{/if}
</div>
</AssetManagementShell>

<style>
 .editor-fields{display:grid;gap:var(--sph-space-16px);min-width:0;margin:0;padding:0;border:0}
 .software-list-panel{--search-placeholder:var(--text-secondary)}
 .software-list-panel :global(.master-toolbar-filters),.software-list-panel :global(.mobile-search-filters){width:100%;flex-direction:row;align-items:center;justify-content:space-between}
 .software-list-panel,#renewal-title{scroll-margin-top:72px}.mobile-software{display:flex;min-width:0;flex-direction:column;gap:var(--sph-space-3px);overflow-wrap:anywhere}.mobile-software>span{color:var(--text-secondary);font-size:var(--font-size-support)}.mobile-software .status{align-self:flex-start}

	.reveal-panel input::placeholder{color:var(--sph-color-placeholder-light)}:global(html[data-theme='dark']) .reveal-panel input::placeholder{color:var(--sph-color-placeholder-dark)}
	.software-page{min-width:0;color:var(--text)}.software-page :global(.master-list){margin-bottom:var(--sph-space-20px)}.software-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px);padding:var(--sph-space-20px);margin-bottom:var(--sph-space-20px)}.software-card h2{font-size:var(--font-size-section);margin:0}.section-heading h3{font-size:var(--font-size-subsection);margin:0}.section-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px);margin-bottom:var(--sph-space-16px)}.reveal-panel input{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-4px);padding:var(--sph-space-7px) var(--sph-space-9px);min-height:38px}.reveal-panel input:focus{outline:2px solid var(--action-primary)}.table-wrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--sph-radius-6px)}table{border-collapse:collapse;width:100%;min-width:650px}th,td{text-align:left;padding:var(--sph-space-10px) var(--sph-space-12px);border-bottom:1px solid var(--border);font-size:var(--font-size-body);vertical-align:top}th{font-size:var(--font-size-support);color:var(--muted);background:var(--surface-secondary)}td{overflow-wrap:anywhere}:global(.text-button[data-button-scope="button-fbef633d5e"]){border:0;background:none;color:var(--action-primary);text-decoration:underline;cursor:pointer;margin-right:var(--sph-space-10px);font:inherit}:global(button:disabled[data-button-scope="button-fbef633d5e"]){opacity:.5;cursor:not-allowed}.help,.empty{color:var(--muted);font-size:var(--font-size-support)}.alert-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--sph-space-8px) var(--sph-space-16px);list-style:none;padding:0;margin:var(--sph-space-14px) 0 0}.alert-list li{display:flex;min-width:0;align-items:baseline;justify-content:space-between;gap:var(--sph-space-10px);padding:var(--sph-space-9px) var(--sph-space-12px);border:1px solid var(--border-light);border-radius:var(--sph-radius-4px);background:var(--surface-secondary)}.alert-list :global(button[data-button-scope="button-fbef633d5e"]){min-width:0;padding:0;border:0;background:transparent;color:var(--action-primary);font:inherit;text-align:left;overflow-wrap:anywhere;cursor:pointer}.alert-list :global(button:hover[data-button-scope="button-fbef633d5e"]){text-decoration:underline}.alert-list :global(button:focus-visible[data-button-scope="button-fbef633d5e"]){outline:2px solid var(--action-primary);outline-offset:2px}.alert-list li>span{flex:none;font-size:var(--font-size-support)}.metric-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--sph-space-10px)}.metric-grid>div{background:var(--surface-secondary);border:1px solid var(--border);border-radius:var(--sph-radius-6px);padding:var(--sph-space-12px)}.observation-metrics{margin-top:var(--sph-space-10px)}.app-detail-section .section-heading{margin-bottom:var(--sph-space-14px)}.app-detail-section .status{margin:0 0 var(--sph-space-14px)}.metric-grid span{display:block;color:var(--muted);font-size:var(--font-size-support)}.metric-grid strong{display:block;margin-top:var(--sph-space-4px);font-size:var(--font-size-body)}.status{display:inline-block;padding:var(--sph-space-4px) var(--sph-space-10px);border-radius:var(--sph-radius-99px);background:var(--surface-secondary);border:1px solid var(--border);font-size:var(--font-size-support)}.status[data-status="overallocated"],.status[data-status="expired"]{color:var(--danger)}.reveal-panel{border:1px solid var(--border);border-radius:var(--sph-radius-6px);padding:var(--sph-space-16px);margin-top:var(--sph-space-16px)}.reveal-panel form{display:flex;gap:var(--sph-space-10px);align-items:end;flex-wrap:wrap}.reveal-panel label{display:flex;flex-direction:column;gap:var(--sph-space-5px)}.app-modal-form .checkbox{display:flex;align-items:center;flex-direction:row;gap:var(--sph-space-8px)}.app-modal-form .checkbox input{width:auto;height:auto}.app-modal-form .wide{grid-column:1/-1}.reveal-panel output{display:block;padding:var(--sph-space-12px);margin-top:var(--sph-space-12px);overflow-wrap:anywhere;background:var(--surface-secondary);border:1px solid var(--border)}@media(max-width:900px){.metric-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:1000px){.alert-list{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:700px){.software-card{padding:var(--sph-space-16px)}.alert-list{grid-template-columns:1fr}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.section-heading{align-items:flex-start;flex-wrap:wrap}}
	.renewal-value{font-variant-numeric:tabular-nums;text-wrap:balance}
	.overdue{color:var(--danger)!important}
	.app-modal-form .required,.reveal-panel .required{color:var(--danger)}
	.currency-field{min-width:0}.legacy-currency{display:block;margin-top:var(--sph-space-6px);color:var(--danger);font-size:var(--font-size-support)}
@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.software-card{padding:var(--sph-space-12px)}.alert-list{grid-template-columns:1fr}.alert-list :global(button[data-button-scope="button-fbef633d5e"]){min-height:44px}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}

[role='tabpanel']:focus-visible{outline:2px solid var(--primary);outline-offset:-2px}
</style>
