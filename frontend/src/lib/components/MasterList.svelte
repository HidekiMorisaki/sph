<script lang="ts">
 import ReorderActions from "./ReorderActions.svelte";
 let reorderActions: ReorderActions;
	import { ListPreferences, editable, viewerSignature, type Screen } from '#lib/list-preferences.svelte.js';
	import type { SessionUser } from '#lib/auth.js';
	import { defaultTicketColumns } from '#lib/project-ticket-columns.js';
	import type { ListDetail } from '#lib/list-detail.svelte.js';
	import DetailViewToggle from './DetailViewToggle.svelte';
	import ListColumnSettings from './ListColumnSettings.svelte';
	import ListColumnResizer from './ListColumnResizer.svelte';
	import CopyIconButton from './CopyIconButton.svelte';
	import CsvExportButton from './CsvExportButton.svelte';
	import {csvFilename, downloadCsv, searchCsv, type CsvColumn} from '#lib/csv-export.js';
	import ActionButton from './ActionButton.svelte';
	import ListCardTitle from './ListCardTitle.svelte';
	import DragHandleIcon from './DragHandleIcon.svelte';
	import { COMPACT_CONTENT_QUERY } from '#lib/responsive-layout.js';
	import type { SearchState } from '#lib/search.js';
	import { listPosition, listSnapshot, restoreListPosition, type ListPosition } from '#lib/list-return.js';
	import PaginationIcon from '#lib/components/PaginationIcon.svelte';
	import '#lib/styles/table-scroll.css';
	import { localization } from '#lib/localization.js';
	import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
	import { getContext, onMount, tick, untrack, type Snippet } from 'svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import SearchInput from '#lib/components/SearchInput.svelte';
	import PageSizePicker from '#lib/components/PageSizePicker.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import '#lib/styles/page-size-picker.css';

	let commonText = $derived(localeMessages[$localization.displayLanguage].common);
	let mobileSettingsOpen = $state(false);
 let compactMode=$state(false);
 onMount(()=>{const query=matchMedia(COMPACT_CONTENT_QUERY);compactMode=query.matches;const update=()=>compactMode=query.matches;query.addEventListener('change',update);return()=>query.removeEventListener('change',update);});
	let listElement = $state<HTMLDivElement>();

	type Row = { id: number; [key: string]: any };
	type Permission = boolean | ((item: Row) => boolean);
	type Column = { key: string; id?: string; preferredWidth?: number; label: string; value?: (item: any) => string | number | null | undefined; cell?: Snippet<[any]>; width?: number | string; align?: 'left' | 'center' | 'right'; headerNoWrap?: boolean; sortable?: boolean; searchKeys?: string[] };
	type TreeParent = { id: number; label: string; order?: number; ancestor?: { id: number; label: string; order?: number } };
	type TreeGroup = { id: number; label: string; order?: number; children: Row[]; groups: TreeGroup[] };
	let { detailView, activeDetailId, onDetailLost, selectionExport, screen, targetId, customColumn, mobileItem, searchState = $bindable<SearchState | undefined>(), endpoint, columns: definitions, title, listHeading, description, initialSortBy = 'code', pageSizeStorageKey, sortStorageKey, minTableWidth = 720, searchParam = 'search', queryParams = {}, hideEmptyPagination = false, edgePagination = true, unpaged = false, hideColumnHeaders = false, showNameIcon = false, treeParent, canManage = false, canDetail, actionLabel, usageLabel, headerActions, footerLeading, toolbarFilters, loadingLabel, emptyLabel, reorderEndpoint, reorderHint, reorderSavingLabel, onReorderError, onReordered, onDetail, onLoaded }: {
		detailView?: ListDetail;
		activeDetailId?: number | null;
		onDetailLost?: () => void;
		screen?: Screen;
		targetId?: number;
		customColumn?: (key: string, label: string) => Column;
		selectionExport?: {prefix: string; exporting: boolean; serverColumns?: boolean; columns?: CsvColumn<any>[]};
		mobileItem?: Snippet<[any, string[], Map<string, string>]>; searchState?: SearchState; endpoint: string; columns: Column[]; title: string; listHeading?: string; description?: string; initialSortBy?: string; pageSizeStorageKey?: string; sortStorageKey?: string; minTableWidth?: number; searchParam?: string; queryParams?: Record<string, string | number | boolean>; hideEmptyPagination?: boolean; edgePagination?: boolean; unpaged?: boolean; hideColumnHeaders?: boolean; showNameIcon?: boolean; treeParent?: (item: Row) => TreeParent | null; canManage?: boolean; canDetail?: Permission; actionLabel?: (item: Row) => string; usageLabel?: (count: number) => string; headerActions?: Snippet; footerLeading?: Snippet; toolbarFilters?: Snippet; loadingLabel?: string; emptyLabel?: string; reorderEndpoint?: string; reorderHint?: string; reorderSavingLabel?: string; onReorderError?: (reason: 'conflict' | 'forbidden' | 'failed') => void; onReordered?: (orderedIds: number[]) => void;
		onLoaded?: (items: Row[], meta: Record<string, any>) => void;
		onDetail?: (item: Row, trigger: HTMLElement | null) => void;
	} = $props();
	const viewer = getContext<() => SessionUser | null>('list-viewer');
	let user = $derived(viewer?.());
	let signature = $derived(user ? viewerSignature(user) : '');
	let settings = $state.raw<ListPreferences | null>(null);
	let preferences = $derived(settings?.data);
	let ready = $derived(!screen || Boolean(preferences));
	let ja = $derived($localization.displayLanguage === 'ja');
	const tr = (j: string, e: string) => ja ? j : e;
	const columnId = (column: Column) => column.id ?? column.key;

	let rowsGeneration = $state(0);
	function clearRows() {
		clearSelection();
		cancelReturn();
		rowsGeneration++;
		controller?.abort();
		controller = null;
		loadedEndpoint = '';
		items = [];
		total = 0;
		loading = false;
		onLoaded?.([], {});
		if (searchState) searchState = {...searchState, total: 0, loading: false, success: false, error: true};
	}

	$effect(() => {
		const current = screen;
		const target = targetId;
		const owner = signature;
		if (!current) return;
		if (untrack(() => settings)) {
			settings = null;
			untrack(clearRows);
		}
		if (!owner) return;
		const instance = new ListPreferences(current, untrack(() => user!), target, clearRows);
		settings = instance;
		untrack(() => void instance.loadOrSave());
		return () => instance.cancel();
	});

	function recheck() {
		if (!document.hidden && settings?.data) void settings.loadOrSave(undefined, true);
	}

	let catalogue = $derived.by(() => {
		const byId = new Map(definitions.map(column => [columnId(column), column]));
		if (customColumn) for (const field of preferences?.customColumns ?? []) {
			byId.set(field.key, customColumn(field.key, field.label[ja ? 'ja' : 'en']));
		}
		return byId;
	});
	let available = $derived(new Set(preferences?.availableColumns));
	let options = $derived([...catalogue].filter(([id]) => !screen || available.has(id)));
	let labels = $derived(new Map(options.map(([id, column]) => [id, column.label])));
	let columns = $derived.by(() => {
		if (!screen) return definitions;
		if (!preferences) {
			// Use only static, unrestricted headings while the request is pending.
			// No personal layout, custom-field metadata or list data is loaded by SSR.
			if (settings?.issue) return [];
			return definitions.filter(column => {
				const id = columnId(column);
				if (screen === 'employees') return id !== 'teams';
				if (screen === 'teams') return id !== 'memberCount';
				if (screen === 'projectTickets') return defaultTicketColumns.includes(id) && !(targetId && id === 'projectName');
				return true;
			});
		}
		const keys = preferences.columns;
		const omitProject = screen === 'projectTickets' && targetId && keys.join() === defaultTicketColumns.join();
		const shown = keys.flatMap(key => {
			const column = catalogue.get(key);
			return column && available.has(key) && !(omitProject && key === 'projectName') ? [column] : [];
		});
		// These controls follow the page's own permissions and are never user-selectable.
		return [...shown, ...definitions.filter(column => ['role', 'actions', 'remove'].includes(column.key))];
	});
	let canAdjust = $derived(Boolean(screen && user && settings?.data && editable(screen, user) && labels.size === available.size));
	let scrollWidth = $state(0);
	let firstWidth = $state(0);
	function measureFirst(node: HTMLElement, first: boolean) {
		if (!first) return;
		const observer = new ResizeObserver(() => firstWidth = node.offsetWidth);
		observer.observe(node);
		return {destroy: () => observer.disconnect()};
	}
	// Single-project views can omit the leading project name. Pin the first
	// rendered column, leaving room to reach the rest at high zoom.
	let pinFirst = $derived(Boolean(preferences?.pinned && firstWidth && firstWidth + 160 <= scrollWidth));
	let widths = $derived(settings?.widthDraft ?? preferences?.widths ?? {});
	let selectionWidth = $derived(selectionExport ? 44 : 0);

	async function finishWidths(save: boolean) {
		const current = settings;
		if (!current?.data || !current.widthDraft || current.busy) return;
		const {columns, order, pinned} = current.data;
		if (save) await current.loadOrSave({columns, order, pinned, widths: current.widthDraft});
		else if (current.issue) await current.loadOrSave();
		else current.widthDraft = null;
		await tick();
		if (current === settings && !current.widthDraft) listElement?.querySelector<HTMLButtonElement>('.master-header-actions button')?.focus({preventScroll:true});
	}
	// Saved widths are pixels. Distribute only the remaining space among
	// flexible columns, using the original proportions of each list.
	let sizing = $derived.by(() => {
		const weight = (column: Column) => column.preferredWidth ?? (typeof column.width === 'number' ? column.width : 100 / columns.length);
		const fixed = (column: Column) => widths[columnId(column)] ?? 0;
		const total = columns.reduce((sum, column) => sum + fixed(column), 0);
		const tickets = screen === 'projectTickets';
		const flexible = columns.filter(column => !fixed(column));
		const units = flexible.reduce((sum, column) => sum + weight(column), 0);
		const natural = tickets ? units : flexible.length * 100;
		const minimum = !units && total ? total : Math.max(minTableWidth, total + natural);
		const custom = total || tickets || (screen && columns.length !== definitions.length);
		return {
			minimum: (custom ? minimum : minTableWidth) + selectionWidth,
			width: total && !units ? (total + selectionWidth) + 'px' : undefined,
			columns: columns.map(column => {
				const px = fixed(column);
				if (px) return px + 'px';
				if (!custom && typeof column.width === 'string') return column.width;
				const percentage = custom ? weight(column) / units * 100 : weight(column);
				const reserved = total + selectionWidth;
				return reserved ? `calc(${percentage}% - ${reserved * percentage / 100}px)` : percentage + '%';
			})
		};
	});
	let mobileKeys = $derived(columns.map(columnId));
	let mobile = $derived(Boolean(mobileItem || screen));
	let visibleSearchKeys = $derived(!ready ? '' : [...new Set(columns.flatMap((column) => column.searchKeys ?? []))].join(','));
	let visibleSearchSignature = $derived(`${ready}|${rowsGeneration}|${visibleSearchKeys}|${$localization.displayLanguage}`);
	let searchSignatureReady = false;
	let storageKey = $derived(user ? (pageSizeStorageKey ?? `master-size:${endpoint}`) + ':' + user.id : '');
	let persistedSortKey = $derived(user && sortStorageKey ? sortStorageKey + ':' + user.id : '');
	let items = $state<Row[]>([]);
	let loadedEndpoint = '';
	let expandedParents = $state<string[]>([]);
	let treeGroups = $derived.by(() => {
		const groups = new Map<number, TreeGroup>();
		if (treeParent) for (const item of items) {
			const parent = treeParent(item);
			if (!parent) continue;
			const root = parent.ancestor ?? parent;
			if (!groups.has(root.id)) groups.set(root.id, { ...root, children: [], groups: [] });
			const group = groups.get(root.id)!;
			if (parent.ancestor) {
				let subgroup = group.groups.find((candidate) => candidate.id === parent.id);
				if (!subgroup) { subgroup = { ...parent, children: [], groups: [] }; group.groups.push(subgroup); }
				subgroup.children.push(item);
			} else group.children.push(item);
		}
		const byOrder = (left: TreeGroup, right: TreeGroup) => (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER) || left.id - right.id;
		return [...groups.values()].sort(byOrder).map((group) => ({ ...group, groups: group.groups.sort(byOrder) }));
	});
	function toggleParent(key: string) { expandedParents = expandedParents.includes(key) ? expandedParents.filter((item) => item !== key) : [...expandedParents, key]; }
	let total = $state(0);
	let search = $state('');
	let appliedSearch = $state('');
	let page = $state(1);
	let pageSize = $state(10);
 let effectivePageSize=$derived(mobile && compactMode ? 20 : pageSize);
 let loadedOffset = 0;
 let responsiveSizeReady=false;
 $effect(() => {
  mobile && compactMode;
  if (!responsiveSizeReady) { responsiveSizeReady = true; return; }
  untrack(() => {
   // Keep the originating row on screen while its detail or editor changes layout.
   const selected = activeDetailId == null ? -1 : items.findIndex(item => item.id === activeDetailId);
   const origin = selected >= 0 ? loadedOffset + selected
    : detailView && anchor?.position.row ? anchor.offset + anchor.position.row.index : 0;
   page = Math.floor(origin / effectivePageSize) + 1;
   void refresh();
  });
 });
	let sortBy = $state('');
	let activeSortBy = $derived(sortBy || initialSortBy);
	let sortOrder = $state<'asc' | 'desc'>('asc');
	let loading = $state(false);
	let error = $state<'signInRequired' | 'loadFailed' | ''>('');
	let errorDismissed = $state(false);
	let draggedId = $state<number | null>(null);
	let dropTargetId = $state<number | null>(null);
	let dropAfter = $state(false);
	let reorderSaving = $state(false);
	let pointerStart: { id: number; pointerId: number; x: number; y: number } | null = null;
	let timer: number;
	let controller: AbortController | null = null;
	let disposed = false;
	let selectedIds = $state<number[]>([]);
	let output = $state<AbortController | null>(null);
	let notice = $state<'selectedFailed' | 'selectedCopied' | 'selectedCopyFailed' | ''>('');
	let selectable = $derived(Boolean(selectionExport && ready && searchState?.success && !searchState.loading &&
		!searchState.error && !searchState.initializing && !loading && !error && items.length));
	let busy = $derived(Boolean(output || selectionExport?.exporting));
	function clearSelection() {
		output?.abort();
		output = null;
		selectedIds = [];
		notice = '';
	}
	$effect(() => { if (!selectable) untrack(clearSelection); });
	function select(ids: number[]) {
		if (!selectable || busy) return;
		selectedIds = ids;
		notice = '';
	}
	async function exportSelection(format: 'copy' | 'csv') {
		const list = settings;
		if (!list || !selectable || !selectionExport || !searchState || busy || !selectedIds.length) return;
		const current = new AbortController();
		const trigger = document.activeElement;
		output = current;
		notice = '';
		const filename = csvFilename(selectionExport.prefix + '-selected');
		const owner = signature;
		const version = searchState.version;
		let writing = false;
		try {
			const content = await searchCsv({
				...selectionExport, endpoint, searchState,
				selection: { format, signal: current.signal, offset: (page - 1) * effectivePageSize,
					limit: effectivePageSize, pageIds: items.map(item => item.id), selectedIds: [...selectedIds] }
			}, async (url, options) => {
				// Another tab may have switched accounts since this page was loaded.
				if (!await list.confirmViewer(current.signal)) throw new Error('List viewer changed');
				return fetch(url, options);
			});
			if (output !== current || !await list.confirmViewer(current.signal)) return;
			if (output !== current || owner !== signature || version !== searchState?.version || !selectable) return;
			if (format === 'csv') downloadCsv(content, filename);
			else {
				writing = true;
				await navigator.clipboard.writeText(content);
				if (output === current) notice = 'selectedCopied';
			}
		} catch {
			if (output === current) notice = writing ? 'selectedCopyFailed' : 'selectedFailed';
		} finally {
			if (output === current) {
				output = null;
				await tick();
				if (trigger instanceof HTMLButtonElement && document.activeElement === document.body) trigger.focus({preventScroll:true});
			}
		}
	}
	let queryParamsReady = false;
	let queryParamsKey = $derived(JSON.stringify(queryParams));
 let externalSearchVersion=$derived(searchState?.initializing ? undefined : searchState?.version);
	const sizes = [10, 20, 30, 40, 50];

	type PreviousList = {
		offset: number; size: number; sort: string; order: 'asc' | 'desc';
		query: string; expanded: string[]; position: ListPosition;
	};
	let pending: PreviousList | undefined;
	let anchor: {offset: number; position: ListPosition} | undefined;
	let waiting: MutationObserver | undefined;
	function cancelReturn() {
		waiting?.disconnect();
		waiting = undefined;
		anchor = undefined;
		pending = undefined;
	}
	function rememberRow(event: Event) {
		if (!listElement || !(event.target instanceof Element)) return;
		if (event instanceof KeyboardEvent && !['Enter', ' '].includes(event.key)) return;
		cancelReturn();
		const position = listPosition(listElement, event.target);
		if (position.row) anchor = { offset: (page - 1) * effectivePageSize, position };
	}
	function restoreAfterLoad(current: AbortController) {
		waiting?.disconnect();
		if (!anchor) return;
		const location = anchor;
		function finish() {
			const list = listElement;
			if (!list || location !== anchor || current !== controller || disposed) return;
			const parent = list.closest('dialog');
			const modal = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
			if (modal && modal !== parent) {
				// An edit may refresh rows while its detail dialog is still open.
				// Wait for the whole dialog stack to close before restoring focus.
				waiting ??= new MutationObserver(finish);
				waiting.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['open']});
				return;
			}
			cancelReturn();
			restoreListPosition(list, location.position, location.offset - (page - 1) * effectivePageSize);
		}
		void tick().then(finish);
	}
	listSnapshot<PreviousList>(() => 'list:' + endpoint + ':' + queryParamsKey, () => {
		if (!listElement || !ready || error || loading || !loadedEndpoint) return;
		const position = listPosition(listElement, document.activeElement);
		position.row ??= anchor?.position.row;
		return {
			offset: (page - 1) * effectivePageSize, size: pageSize, sort: activeSortBy, order: sortOrder,
			query: searchState ? JSON.stringify(searchState.definition) : appliedSearch, expanded: [...expandedParents], position
		};
	}, value => {
		cancelReturn();
		pending = value;
		if (!searchState && ready) void refresh();
	});
	function resumeList(previous: PreviousList) {
		if (searchState && JSON.stringify(searchState.definition) !== previous.query) return;
		if (!searchState) {
			search = appliedSearch = previous.query;
			sortBy = previous.sort;
			sortOrder = previous.order;
			pageSize = previous.size;
		}
		expandedParents = previous.expanded;
		page = Math.floor((previous.offset + (previous.position.row?.index ?? 0)) / effectivePageSize) + 1;
		if (unpaged) page = 1;
		anchor = {offset: previous.offset, position: previous.position};
	}
	let showPagination = $derived(!hideEmptyPagination || total > 0);
	let pageCount = $derived(Math.max(1, Math.ceil(total / effectivePageSize)));
	let first = $derived(total ? (page - 1) * effectivePageSize + 1 : 0);
	let last = $derived(Math.min(page * effectivePageSize, total));
	let pageNumbers = $derived.by((): Array<number | 'ellipsis'> => {
		if (!edgePagination) return Array.from({ length: Math.min(5, pageCount) }, (_, i) => Math.max(1, Math.min(page - 2, pageCount - 4)) + i);
		if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
		const values: Array<number | 'ellipsis'> = [1];
		if (page > 4) values.push('ellipsis');
		for (let value = Math.max(2, page - 1); value <= Math.min(pageCount - 1, page + 1); value += 1) values.push(value);
		if (page < pageCount - 3) values.push('ellipsis');
		values.push(pageCount);
		return values;
	});
	const permitted = (permission: Permission | undefined, fallback: boolean, item: Row) => typeof permission === 'function' ? permission(item) : permission ?? fallback;
	$effect(() => {
		if (activeDetailId != null && onDetailLost && !loading && (error || !items.some(row => row.id === activeDetailId))) {
			untrack(onDetailLost);
		}
	});
	const detailAllowed = (item: Row) => Boolean(onDetail) && permitted(canDetail, Boolean(onDetail), item);
	const itemLabel = (item: Row) => String(actionLabel?.(item) ?? item.name ?? item.displayName ?? item.code ?? item.id);
	const usageLabelFor = (count: number) => usageLabel?.(count) ?? formatLocaleTemplate(count === 1 ? commonText.usedOne : commonText.usedMany, count);
	function rowClick(event: MouseEvent, item: Row) {
		if (!detailAllowed(item)) return;
		const target = event.target;
		const control = target instanceof Element ? target.closest('.selection-cell,button,a,input,select,textarea,label,[role="button"],[role="menuitem"],[contenteditable="true"]') : null;
		if (control && control !== event.currentTarget) return;
		const row = event.currentTarget as HTMLTableRowElement;
		const selection = window.getSelection();
		if (selection && !selection.isCollapsed && selection.toString() && (row.contains(selection.anchorNode) || row.contains(selection.focusNode))) return;
		onDetail?.(item, row);
	}
	function rowKeydown(event: KeyboardEvent, item: Row) {
		if (!detailAllowed(item) || event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
		event.preventDefault();
		onDetail?.(item, event.currentTarget as HTMLTableRowElement);
	}
	function pointerDown(event: PointerEvent, item: Row) {
		if (!reorderEndpoint || !canManage || reorderSaving || items.length < 2 || !event.isPrimary || event.button !== 0) return;
		reorderActions.press(event);
		pointerStart = { id: item.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
		(event.currentTarget as HTMLButtonElement).setPointerCapture(event.pointerId);
	}
	function pointerMove(event: PointerEvent) {
		if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
		if (draggedId === null) {
			if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) < 5) return;
			draggedId = pointerStart.id;
		}
		const button = event.currentTarget as HTMLButtonElement;
		const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLTableRowElement>('tr[data-row-id]');
		const source = items.find((item) => item.id === draggedId);
		const target = items.find((item) => item.id === Number(row?.dataset.rowId));
		if (!row || row.closest('.master-list') !== button.closest('.master-list') || !source || !target || target.id === draggedId || (treeParent && treeParent(source)?.id !== treeParent(target)?.id)) { dropTargetId = null; return; }
		dropTargetId = Number(row.dataset.rowId);
		const rect = row.getBoundingClientRect();
		dropAfter = event.clientY >= rect.top + rect.height / 2;
	}
	function pointerCancel() {
		pointerStart = null;
		draggedId = null; dropTargetId = null;
	}
	function pointerUp(event: PointerEvent) {
		if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
		const sourceId = draggedId;
		const targetId = dropTargetId;
		const after = dropAfter;
		pointerCancel();
		if (sourceId === null) return;
		if (targetId !== null) void moveItem(sourceId, targetId, after);
	}
	function reorderKeydown(event: KeyboardEvent, item: Row) {
		if (!reorderEndpoint || !canManage || reorderSaving || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
		event.preventDefault();
		const siblings = treeParent ? items.filter((row) => treeParent(row)?.id === treeParent(item)?.id) : items;
		const index = siblings.findIndex((row) => row.id === item.id);
		const target = siblings[index + (event.key === 'ArrowUp' ? -1 : 1)];
		if (target) void moveItem(item.id, target.id, event.key === 'ArrowDown');
	}
 function neighbor(item: Row, direction: number) {
  const siblings = treeParent ? items.filter(row => treeParent(row)?.id === treeParent(item)?.id) : items;
  return siblings[siblings.findIndex(row => row.id === item.id) + direction];
 }
 function moveNeighbor(item: Row, direction: number) {
  const target = neighbor(item,direction);
  if(target) void moveItem(item.id,target.id,direction>0);
 }
	async function moveItem(sourceId: number, targetId: number, after: boolean) {
		if (!reorderEndpoint || reorderSaving) return;
		const previous = items;
		const source = previous.find((row) => row.id === sourceId);
		const target = previous.find((row) => row.id === targetId);
		if (!source || !target || (treeParent && treeParent(source)?.id !== treeParent(target)?.id)) return;
		const siblings = treeParent ? previous.filter((row) => treeParent(row)?.id === treeParent(source)?.id) : previous;
		const reordered = siblings.filter((row) => row.id !== sourceId);
		const targetIndex = reordered.findIndex((row) => row.id === targetId);
		if (targetIndex < 0) return;
		reordered.splice(targetIndex + (after ? 1 : 0), 0, source);
		let siblingIndex = 0;
		const next = treeParent ? previous.map((row) => treeParent(row)?.id === treeParent(source)?.id ? reordered[siblingIndex++] : row) : reordered;
		if (next.every((row, index) => row.id === previous[index].id)) return;
		items = next;
		reorderSaving = true;
		try {
			const response = await fetch(reorderEndpoint, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedIds: previous.map((row) => row.id), orderedIds: next.map((row) => row.id) }) });
			if (!response.ok) { onReorderError?.(response.status === 409 ? 'conflict' : response.status === 403 ? 'forbidden' : 'failed'); items = previous; }
			else onReordered?.(next.map((row) => row.id));
			await refresh();
		} catch { items = previous; onReorderError?.('failed'); await refresh(); }
		finally { reorderSaving = false; }
	}
	export async function refresh() {
		if (disposed || !ready) return;
		clearSelection();
		waiting?.disconnect();
		waiting = undefined;
		controller?.abort();
		if (searchState?.initializing) { controller = null; loading = true; return; }
		if (pending) { resumeList(pending); pending = undefined; }
		const current = new AbortController(); controller = current;
		loading = !unpaged || !items.length || loadedEndpoint !== endpoint; error = ''; errorDismissed = false;
		if(searchState) searchState = {...searchState,loading:true,success:false,error:false};
		try {
			const collected: Row[] = [];
			let nextTotal = 0;
			let resultMeta:Record<string,any>={};
			do {
				const params = new URLSearchParams({ offset: String(unpaged ? collected.length : (page - 1) * effectivePageSize), limit: String(unpaged ? 500 : effectivePageSize), sortBy: activeSortBy, sortOrder });
				if (!unpaged && appliedSearch) params.set(searchParam, appliedSearch);
				if (!unpaged && appliedSearch && visibleSearchKeys) { params.set('visibleSearch', visibleSearchKeys); params.set('searchLocale', $localization.displayLanguage); }
				if(!searchState) for (const [key, value] of Object.entries(queryParams)) params.set(key, String(value));
				const response = searchState ? await fetch(endpoint,{method:'POST',signal:current.signal,headers:{'content-type':'application/json'},body:JSON.stringify({definition:{...searchState.definition,limit:effectivePageSize},offset:(page-1)*effectivePageSize,...(visibleSearchKeys?{visibleSearch:visibleSearchKeys,searchLocale:$localization.displayLanguage}:{})})}) : await fetch(`${endpoint}?${params}`, { signal: current.signal });
				if (current.signal.aborted) return;
				if (settings && [401, 403, 404].includes(response.status)) { settings.revoke(); return; }
				if (!response.ok) throw new Error(response.status===401?'signInRequired':'loadFailed');
				const payload = await response.json() as { data: Row[]; meta: { total: number; [key:string]: any } };
				if (current.signal.aborted) throw new DOMException('Aborted', 'AbortError');
				if (unpaged && !payload.data.length && collected.length < payload.meta.total) throw new Error('loadFailed');
				collected.push(...payload.data);
				nextTotal = payload.meta.total; resultMeta = payload.meta;
			} while (unpaged && collected.length < nextTotal);
			const lastPage = Math.max(1, Math.ceil(nextTotal / effectivePageSize));
			if (!unpaged && page > lastPage) {
				page = lastPage;
				await refresh();
				return;
			}
			loadedOffset = (page - 1) * effectivePageSize;
			items = collected; total = nextTotal; loadedEndpoint = endpoint; onLoaded?.(collected,resultMeta);
			if(searchState) searchState={...searchState,total:nextTotal,success:true,error:false,visibleSearch:visibleSearchKeys,searchLocale:$localization.displayLanguage};
			restoreAfterLoad(current);
		} catch (cause) {
			if (controller === current && !(cause instanceof DOMException && cause.name === 'AbortError')) error = cause instanceof Error && cause.message === 'signInRequired' ? 'signInRequired' : 'loadFailed';
		} finally { if (controller === current) {loading = false;if(searchState)searchState={...searchState,loading:false,error:Boolean(error),success:!error&&searchState.success};} }
	}
	function searchChanged(value: string) {
		cancelReturn();
		search = value;
		clearTimeout(timer);
		timer = window.setTimeout(() => { appliedSearch = search.trim(); page = 1; void refresh(); }, 350);
	}
	function storePreference(key: string, value: string) {
		if (!key) return;
		try { localStorage.setItem(key, value); } catch { /* Preferences are optional. */ }
	}
	function changeSort(key: string) {
		cancelReturn();
		sortOrder = activeSortBy === key && sortOrder === 'asc' ? 'desc' : 'asc';
		sortBy = key;
		page = 1;
		if (searchState) searchState = {...searchState, definition: {...searchState.definition, sortBy, sortOrder}};
		else storePreference(persistedSortKey, JSON.stringify({field:key, order:sortOrder}));
		void refresh();
	}
	async function changePage(next: number) {
		if (next < 1 || next > pageCount || next === page) return;
		cancelReturn();
		page = next;
		await refresh();
		await tick();
		if (page === next && mobile && matchMedia(COMPACT_CONTENT_QUERY).matches) {
			listElement?.scrollIntoView({block:'start'});
		}
	}
	function changeSize(next: number) {
		cancelReturn();
		if (searchState) searchState = {...searchState, definition: {...searchState.definition, limit:next}};
		pageSize = next;
		page = 1;
		storePreference(storageKey, String(next));
		void refresh();
	}
	$effect(() => {
		if (untrack(() => Boolean(searchState))) return;
		endpoint; searchParam; unpaged; initialSortBy; persistedSortKey;
		if (!storageKey) return;
		page = 1;
		search = appliedSearch = '';
		sortBy = initialSortBy;
		sortOrder = 'asc';
		pageSize = 10;
		try {
			const stored = !unpaged && Number(localStorage.getItem(storageKey));
			if (stored && sizes.includes(stored)) pageSize = stored;
			const saved = persistedSortKey && JSON.parse(localStorage.getItem(persistedSortKey) ?? 'null');
			if (saved && (saved.order === 'asc' || saved.order === 'desc') &&
				untrack(() => definitions.some(column => column.key === saved.field && column.sortable !== false))) {
				sortBy = saved.field;
				sortOrder = saved.order;
			}
		} catch { /* Fall back to defaults for missing or unreadable storage. */ }
		untrack(() => void refresh());
	});
	$effect(() => { if(untrack(()=>Boolean(searchState)))return; queryParamsKey; if (typeof window !== 'undefined') { if (queryParamsReady) { page = 1; untrack(() => void refresh()); } else queryParamsReady = true; } });
	$effect(() => { visibleSearchSignature;
		if (screen && !ready) { searchSignatureReady = false; return; }
		if (screen && (!searchSignatureReady || untrack(() => !loadedEndpoint))) {
			searchSignatureReady = true;
			untrack(() => void refresh());
			return;
		}
		if (untrack(()=>Boolean(searchState))) { if(searchSignatureReady)untrack(()=>void refresh());else searchSignatureReady=true;return; } if (typeof window !== 'undefined') { if (searchSignatureReady && untrack(() => appliedSearch)) { page = 1; untrack(() => void refresh()); } else searchSignatureReady = true; } });
	$effect(() => {
		if (externalSearchVersion === undefined) return;
		untrack(() => {
			if (!searchState) return;
			if (!pending) cancelReturn();
			sortBy = searchState.definition.sortBy;
			sortOrder = searchState.definition.sortOrder;
			pageSize = sizes.includes(searchState.definition.limit) ? searchState.definition.limit : 10;
			if (pageSize !== searchState.definition.limit) searchState = {...searchState, definition:{...searchState.definition, limit:pageSize}};
			page = 1;
			void refresh();
		});
	});

	onMount(() => () => { disposed = true; clearSelection(); cancelReturn(); clearTimeout(timer); controller?.abort(); controller = null; });
</script>
<ReorderActions bind:this={reorderActions} />
<svelte:document onvisibilitychange={recheck} />

{#snippet listFailure()}
 <div class="list-failure">
  {#if !errorDismissed}<StatusNotice message={error === 'loadFailed' ? formatLocaleTemplate(commonText.listLoadFailed, title) : commonText.signInRequired} tone="error" onDismiss={() => errorDismissed = true} />{/if}
  {#if error === 'loadFailed'}<ActionButton onclick={() => void refresh()}>{commonText.retryList}</ActionButton>{/if}
 </div>
{/snippet}

{#snippet paginationControls()}
	<button type="button" class="pagination-edge" aria-label={commonText.firstPage} disabled={page === 1} onclick={() => changePage(1)}><PaginationIcon direction="first" /></button>
	<button type="button" aria-label={commonText.previousPage} disabled={page === 1} onclick={() => changePage(page - 1)}><PaginationIcon direction="previous" /></button>
	<span class="mobile-page-number">{page} / {pageCount}</span><span class="pagination-numbers">{#each pageNumbers as number}{#if number === 'ellipsis'}<span class="pagination-ellipsis" aria-hidden="true">…</span>{:else}<button type="button" aria-current={number === page ? 'page' : undefined} onclick={() => changePage(number)}>{number}</button>{/if}{/each}</span>
	<button type="button" aria-label={commonText.nextPage} disabled={page === pageCount} onclick={() => changePage(page + 1)}><PaginationIcon direction="next" /></button>
	<button type="button" class="pagination-edge" aria-label={commonText.lastPage} disabled={page === pageCount} onclick={() => changePage(pageCount)}><PaginationIcon direction="last" /></button>
{/snippet}

{#snippet rowCheck(item: Row)}
	<label class="row-check">
		<input type="checkbox" aria-label={formatLocaleTemplate(commonText.selectRow, itemLabel(item))}
			disabled={!selectable || busy} checked={selectedIds.includes(item.id)}
			onchange={event => select(event.currentTarget.checked ? [...selectedIds, item.id] : selectedIds.filter(id => id !== item.id))}/>
	</label>
{/snippet}

{#snippet pageCheck()}
	<label class="row-check" title={commonText.selectPage}>
		<input type="checkbox" aria-label={commonText.selectPage} disabled={!selectable || busy}
			checked={Boolean(items.length && selectedIds.length === items.length)}
			indeterminate={selectedIds.length > 0 && selectedIds.length < items.length}
			onchange={event => select(event.currentTarget.checked ? items.map(item => item.id) : [])}/>
	</label>
{/snippet}

{#snippet itemRow(item: Row, treeDepth: 0 | 1 | 2)}
			{@const canOpenDetail = detailAllowed(item)}
			<tr data-row-id={item.id} aria-current={activeDetailId === item.id ? "true" : undefined} class:detail-row={canOpenDetail} class:tree-child={treeDepth > 0} class:tree-grandchild={treeDepth === 2} class:drag-source={draggedId === item.id} class:drop-before={dropTargetId === item.id && !dropAfter} class:drop-after={dropTargetId === item.id && dropAfter} tabindex={canOpenDetail ? 0 : undefined} aria-label={canOpenDetail ? formatLocaleTemplate(commonText.viewDetails, itemLabel(item)) : undefined} onclick={(event) => rowClick(event, item)} onkeydown={(event) => rowKeydown(event, item)}>
				{#if selectionExport}<td class="selection-cell">{@render rowCheck(item)}</td>{/if}
				{#each columns as column, index}<td data-column={columnId(column)} class:pinned={pinFirst && index === 0} class:sized={Boolean(widths[columnId(column)])} data-label={index > 0 ? column.label : undefined} style:padding-left={index === 0 && treeDepth > 0 ? treeDepth === 2 ? '58px' : '38px' : undefined} style:text-align={column.align}>{#if column.cell}{@render column.cell(item)}{:else}{@const value = column.value?.(item) ?? ''}{#if showNameIcon && column.key === 'name'}<span class="name-with-icon">{#if reorderEndpoint && canManage && items.length > 1}<button class="name-reorder-handle" class:dragging={draggedId === item.id} type="button" disabled={reorderSaving} aria-label={`${reorderHint}: ${itemLabel(item)}`} title={reorderHint} aria-haspopup="dialog" onclick={event=>reorderActions.open(event,{up:neighbor(item,-1)?()=>moveNeighbor(item,-1):undefined,down:neighbor(item,1)?()=>moveNeighbor(item,1):undefined})} onpointerdown={(event) => pointerDown(event, item)} onpointermove={pointerMove} onpointerup={pointerUp} onpointercancel={pointerCancel} onkeydown={(event) => reorderKeydown(event, item)}><DragHandleIcon size={16} class="name-reorder-icon" /></button>{:else}<DragHandleIcon size={16} class="name-reorder-icon" />{/if}<span class="name-icon-label">{value}</span>{#if unpaged && reorderEndpoint && canManage && items.length > 1}<span class="mobile-order-actions"><button type="button" disabled={reorderSaving || !neighbor(item,-1)} aria-label={`${commonText.moveUp}: ${itemLabel(item)}`} onclick={()=>moveNeighbor(item,-1)}>↑</button><button type="button" disabled={reorderSaving || !neighbor(item,1)} aria-label={`${commonText.moveDown}: ${itemLabel(item)}`} onclick={()=>moveNeighbor(item,1)}>↓</button></span>{/if}{#if typeof item.usageCount === 'number'}<span class="usage-badge" aria-label={usageLabelFor(item.usageCount)} title={usageLabelFor(item.usageCount)}>{item.usageCount}</span>{/if}</span>{:else if ['name', 'displayName'].includes(column.key) && typeof item.usageCount === 'number'}<span class="name-with-usage"><span>{value}</span><span class="usage-badge" aria-label={usageLabelFor(item.usageCount)} title={usageLabelFor(item.usageCount)}>{item.usageCount}</span></span>{:else}{value}{/if}{/if}</td>{/each}
			</tr>
{/snippet}

{#snippet mobileFields(item: Row)}
	<div class="mobile-fields">
		{#each columns as column}
			<div data-column={columnId(column)}>
				{#if column.label}<span>{column.label}</span>{/if}
				<div>{#if column.cell}{@render column.cell(item)}{:else}{column.value?.(item) ?? ''}{/if}</div>
			</div>
		{/each}
	</div>
{/snippet}

{#snippet searchFilters()}
	<SearchInput label={formatLocaleTemplate(commonText.searchLabel, title)} value={search} onValueChange={searchChanged} />
	{#if toolbarFilters}{@render toolbarFilters()}{/if}
{/snippet}

<div bind:this={listElement} class="master-list" data-screen={screen} tabindex="-1" onclickcapture={rememberRow} onkeydowncapture={rememberRow} class:unpaged class:mobile-layout={mobile} class:mobile-settings-open={mobileSettingsOpen} class:external-search={Boolean(searchState)}>
<div class="master-controls">
{#if listHeading !== '' || description !== '' || headerActions || screen}
	<header class="master-header">
		<div>{#if listHeading !== ''}<ListCardTitle title={listHeading ?? formatLocaleTemplate(commonText.allItems, title.toLowerCase())} responsive={mobile}/>{/if}{#if description !== ''}<p>{description ?? commonText.description}</p>{/if}</div>
		{#if headerActions || screen}
			<div class="master-header-actions">
				{#if detailView}<DetailViewToggle view={detailView}/>{/if}
				{#if settings?.widthDraft}
					<div class="width-actions">
						{#if settings.issue}
							<span role="alert">{settings.issue === 'conflict'
								? tr('別の画面で設定が変更されました。','Settings changed elsewhere.')
								: tr('保存を確認できません。','Could not confirm the save.')}</span>
							<ActionButton label={tr('最新の設定を読み込む','Load latest settings')} disabled={settings.busy} onclick={() => finishWidths(false)}/>
						{:else}
							<ActionButton label={tr('キャンセル','Cancel')} disabled={settings.busy} onclick={() => finishWidths(false)}/>
							<ActionButton label={tr('保存','Save')} variant="primary" disabled={settings.busy} onclick={() => finishWidths(true)}/>
						{/if}
					</div>
				{:else if screen}
					<ActionButton label={tr('表示項目','Display columns')} aria-haspopup="dialog"
						disabled={!user || !editable(screen, user) || !settings?.data || settings.busy || labels.size !== available.size}
						onclick={event => { if (settings) { settings.issue = ''; settings.trigger = event.currentTarget; } }}/>
				{/if}
				{#if headerActions}{@render headerActions()}{/if}
			</div>
		{/if}
	</header>
{/if}
{#if settings && !settings.data && settings.issue}
	<div class="preference-error">
		<span role="alert">{settings.issue === 'access' ? tr('一覧を表示できません。ログイン状態と権限を確認してください。','Unable to display this list. Check your sign-in and permissions.') : tr('表示項目設定を取得できませんでした。','Unable to load column preferences.')}</span>
		<ActionButton label={tr('表示項目設定を再取得','Retry column preferences')} disabled={settings.busy} onclick={() => void settings?.loadOrSave()}/>
	</div>
{:else if settings?.issue === 'changed'}
	<StatusNotice tone="warning" message={tr('選択できる項目が変わったため、最新の設定を読み込みました。','Available columns changed. The latest settings have been loaded.')} onDismiss={() => { if (settings) settings.issue = ''; }}/>
{/if}
{#if ready}
{#if !unpaged}
{#if !searchState && mobile && compactMode}<div class="mobile-search-filters">{@render searchFilters()}</div>{/if}
{#if mobile}<button class="mobile-settings-toggle" type="button" aria-expanded={mobileSettingsOpen} onclick={() => mobileSettingsOpen = !mobileSettingsOpen}>{commonText.displaySettings} <span aria-hidden="true">{mobileSettingsOpen ? '−' : '+'}</span></button>{/if}
<div class="master-toolbar">
	{#if !searchState || (mobile && compactMode)}
	<div class="master-toolbar-main">
	{#if !searchState && (!mobile || !compactMode)}<div class="master-toolbar-filters">{@render searchFilters()}</div>{/if}
	{#if mobile}<div class="mobile-sort"><select aria-label={commonText.sortBy} value={activeSortBy} onchange={event => { if(event.currentTarget.value !== activeSortBy) changeSort(event.currentTarget.value); }}>{#each options.map(([,column]) => column).filter(column => column.sortable !== false) as column}<option value={column.key}>{column.label}</option>{/each}</select><select class="mobile-sort-direction" aria-label={commonText.sortDirection} value={sortOrder} onchange={event => { if(event.currentTarget.value !== sortOrder) changeSort(activeSortBy); }}><option value="asc">{commonText.ascending}</option><option value="desc">{commonText.descending}</option></select></div>{/if}
	</div>
	{/if}
	<div class="master-toolbar-pagination"><p>{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>{#if showPagination}<div class="master-pagination-actions"><div class="page-size">{commonText.showPrefix} <PageSizePicker value={pageSize} options={sizes} label={commonText.entriesPerPage} onChange={changeSize} /> {commonText.showSuffix}</div><nav aria-label={formatLocaleTemplate(commonText.pages, title)}>{@render paginationControls()}</nav></div>{/if}</div>
</div>
{#if selectionExport}
	<div class="selection-actions" aria-busy={!!output}>
		{#if compactMode}{@render pageCheck()}{/if}
		<span role="status">{formatLocaleTemplate(commonText.selectedRows, selectedIds.length)}</span>
		<CopyIconButton label={commonText.selectedCopy} disabled={busy || !selectedIds.length} onclick={() => exportSelection('copy')}/>
		{#if !compactMode}
			<CsvExportButton label={commonText.selectedCsv} disabled={busy || !selectedIds.length} onExport={() => void exportSelection('csv')}/>
		{/if}
	</div>
	{#if notice}
		<StatusNotice tone={notice === 'selectedCopied' ? 'success' : 'error'} message={commonText[notice]} onDismiss={() => notice = ''}/>
	{/if}
{/if}
{/if}
{/if}
</div>
{#if ready || !settings?.issue}
{#if ready && mobile && compactMode}
<div class="mobile-results" aria-busy={loading}>
 <p class="mobile-result-count" role="status">{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>
 {#if loading || searchState?.initializing}<div class="mobile-state"><LoadingSpinner label={loadingLabel ?? commonText.loading} /></div>
 {:else if error}<div class="mobile-state">{@render listFailure()}</div>
 {:else if !items.length}<p class="mobile-state">{emptyLabel ?? commonText.noItems}</p>
 {:else}<ul class="mobile-items">{#each items as item (item.id)}{@const canOpenDetail = detailAllowed(item)}<li class="mobile-row" class:mobile-detail-row={canOpenDetail} data-row-id={item.id}>{#if selectionExport}{@render rowCheck(item)}{/if}{#if canOpenDetail}<button type="button" class="mobile-detail-button" aria-label={formatLocaleTemplate(commonText.viewDetails, itemLabel(item))} onclick={event => onDetail?.(item, event.currentTarget)}></button>{/if}<div class="mobile-item-content">{#if mobileItem}{@render mobileItem(item, mobileKeys, labels)}{:else}{@render mobileFields(item)}{/if}</div>{#if canOpenDetail}<span class="mobile-chevron" aria-hidden="true">›</span>{/if}</li>{/each}</ul>{/if}
</div>
{/if}
<div class="master-scroll app-table-scroll" inert={!ready} bind:clientWidth={scrollWidth} style:scroll-padding-left={pinFirst ? firstWidth + 'px' : undefined}>
	<table style:min-width={sizing.minimum + 'px'} style:width={sizing.width}>
		<colgroup>{#if selectionExport}<col class="selection-cell" style:width={selectionWidth + 'px'} />{/if}{#each sizing.columns as width}<col style:width={width} />{/each}</colgroup>
		<thead class:sr-only={hideColumnHeaders}><tr>
			{#if selectionExport}<th class="selection-cell">{@render pageCheck()}</th>{/if}
			{#each columns as column, index}
				{@const id = columnId(column)}
				{@const adjustable = canAdjust && !hideColumnHeaders && available.has(id)}
				<th data-column={id} use:measureFirst={index === 0} class:pinned={pinFirst && index === 0} class:adjustable
					style:white-space={column.headerNoWrap && !widths[id] ? 'nowrap' : undefined} style:text-align={column.align}
					aria-sort={hideColumnHeaders || column.sortable === false ? undefined : activeSortBy === column.key ? sortOrder === 'asc' ? 'ascending' : 'descending' : 'none'}>
					{#snippet heading()}
						{#if hideColumnHeaders || column.sortable === false}
							<span class="column-label">{column.label}</span>
						{:else}
							<button type="button" class="sort-button" disabled={!ready} onclick={() => changeSort(column.key)}>
								<span class="sort-label">{column.label}</span>
								<span class="sort-indicator" class:ascending={activeSortBy === column.key && sortOrder === 'asc'} class:descending={activeSortBy === column.key && sortOrder === 'desc'} aria-hidden="true"></span>
							</button>
						{/if}
					{/snippet}
					{#if adjustable && settings}
						<ListColumnResizer {settings} {id} label={column.label} {heading}/>
					{:else}
						{@render heading()}
					{/if}
				</th>
			{/each}
		</tr></thead>
		<tbody>
			{#if (!ready && !items.length) || loading || searchState?.initializing}<tr><td class="empty" colspan={columns.length + (selectionExport ? 1 : 0)}><div class="list-state"><LoadingSpinner label={loadingLabel ?? commonText.loading} /></div></td></tr>
			{:else if error}<tr><td class="empty" colspan={columns.length + (selectionExport ? 1 : 0)}><div class="list-state">{@render listFailure()}</div></td></tr>
			{:else if !items.length}<tr><td class="empty" colspan={columns.length + (selectionExport ? 1 : 0)}><div class="list-state">{emptyLabel ?? commonText.noItems}</div></td></tr>
			{:else if treeParent}
				{#each treeGroups as group (group.id)}
					{@const rootKey = `root:${group.id}`}
					<tr class="tree-parent-row"><td colspan={columns.length + (selectionExport ? 1 : 0)}><button type="button" class="tree-toggle" aria-expanded={expandedParents.includes(rootKey)} onclick={() => toggleParent(rootKey)}><span class="tree-chevron" aria-hidden="true"></span><span>{group.label}</span></button></td></tr>
					{#if expandedParents.includes(rootKey)}
						{#each group.children as item (item.id)}{@render itemRow(item, 1)}{/each}
						{#each group.groups as subgroup (subgroup.id)}
							{@const childKey = `child:${group.id}:${subgroup.id}`}
							<tr class="tree-parent-row tree-subparent-row"><td colspan={columns.length + (selectionExport ? 1 : 0)}><button type="button" class="tree-toggle" aria-expanded={expandedParents.includes(childKey)} onclick={() => toggleParent(childKey)}><span class="tree-chevron" aria-hidden="true"></span><span>{subgroup.label}</span></button></td></tr>
							{#if expandedParents.includes(childKey)}{#each subgroup.children as item (item.id)}{@render itemRow(item, 2)}{/each}{/if}
						{/each}
					{/if}
				{/each}
			{:else}{#each items as item (item.id)}{@render itemRow(item, 0)}{/each}{/if}
		</tbody>
	</table>
</div>
{#if ready && !unpaged && showPagination}<footer class="master-footer" class:has-leading={Boolean(footerLeading)}>{#if footerLeading}<div class="master-footer-leading">{@render footerLeading()}</div>{:else}<p>{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>{/if}<nav aria-label={formatLocaleTemplate(commonText.pages, title)}>{@render paginationControls()}</nav></footer>{/if}
{/if}
</div>
{#if settings?.trigger && settings.data}
	<ListColumnSettings {settings} {labels}/>
{/if}
{#if reorderSaving}<span class="sr-only" role="status">{reorderSavingLabel}</span>{/if}

<style>
	.preference-error{display:flex;align-items:center;flex-wrap:wrap;gap:var(--sph-space-12px);padding:var(--sph-space-12px);color:var(--sph-color-danger-hover)}
	:global([data-theme='dark']) .preference-error{color:var(--sph-color-danger-text-dark)}
	.width-actions{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px);align-items:center;justify-content:flex-end;max-width:100%}
	.width-actions span{overflow-wrap:anywhere}
	th.adjustable{padding:0}
	th.adjustable .sort-button{min-height:24px}
	@media(any-pointer:coarse){th.adjustable .sort-button{min-height:44px}}
	td.sized{padding-inline:var(--sph-space-8px);overflow:hidden}
	td.sized :global(.employee-cell){container:employee-cell / inline-size}
	@container employee-cell (width < 128px) {
		td.sized :global(.employee-cell>.avatar){display:none}
		td.sized :global(.employee-name){flex-wrap:wrap}
		td.sized :global(.employee-status){max-width:100%}
		td.sized :global(.employee-cell strong){white-space:normal;overflow-wrap:anywhere}
	}
	.selection-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sph-space-8px);padding:var(--sph-space-4px) var(--sph-space-12px);color:var(--text);font-size:var(--font-size-body);border-bottom:1px solid var(--border-light)}
	.row-check{position:relative;display:flex;flex:none;align-items:center;justify-content:center;width:44px;min-height:32px;cursor:pointer}
	.row-check input{width:18px;height:18px;margin:0;cursor:pointer;accent-color:var(--action-primary)}
	/* Use the native light dash on the blue accent, including in dark themes. */
	@media(forced-colors:none){.row-check input:indeterminate{color-scheme:light}}
	.row-check input:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}
	.mobile-row .row-check,.selection-actions .row-check{z-index:1;min-height:44px}
	@media(any-pointer:coarse){.row-check{min-height:44px}}
	th.selection-cell,td.selection-cell{padding:0;cursor:default}
	td.pinned,th.pinned{position:sticky;left:0;box-shadow:inset -1px 0 var(--border)}
	td.pinned{z-index:1;background:var(--surface)}
	th.pinned{z-index:3}
	tbody tr:hover td.pinned{background:var(--surface-hover,var(--surface-secondary))}
	.mobile-fields{display:grid;gap:var(--sph-space-6px);min-width:0;overflow-wrap:anywhere}
	.mobile-fields>div{display:grid;grid-template-columns:minmax(0, 34%) minmax(0, 1fr);gap:var(--sph-space-8px)}
	.mobile-fields>div>span{font-size:var(--font-size-support);color:var(--muted)}
	.mobile-fields>div>div{min-width:0}
	.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
	.master-list{display:flex;min-width:0;flex:none;flex-direction:column;overflow:hidden;background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--shadow)}
	.master-header{display:flex;flex:none;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--sph-space-12px);padding:var(--sph-space-14px) var(--sph-space-16px);border-bottom:1px solid var(--border-light)}
	.master-header p{margin:var(--sph-space-1px) 0 0;color:var(--muted);font-size:var(--font-size-support)}
	.master-header-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;max-width:100%;gap:var(--sph-space-8px)}
	.master-list .master-header:has(:global(.app-add-icon)){flex-direction:row;flex-wrap:wrap;align-items:flex-start}
	.master-header:has(:global(.app-add-icon))>div:first-child{min-width:0;flex:1 1 180px}
	.master-header:has(:global(.app-add-icon)) .master-header-actions{width:auto;flex:none;margin-left:auto}
	.master-toolbar{display:flex;flex:none;flex-direction:column;gap:var(--sph-space-12px);padding:var(--sph-space-12px) var(--sph-space-16px);border-bottom:1px solid var(--border-light)}
	.master-toolbar-main,.master-toolbar-pagination{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px)}
	.master-toolbar-filters{display:flex;min-width:0;align-items:center;gap:var(--sph-space-12px)}
	.master-toolbar-pagination{flex-wrap:wrap}
	.master-toolbar-main + .master-toolbar-pagination{padding-top:var(--sph-space-12px);border-top:1px solid var(--border-light)}
	.master-toolbar-pagination p{min-width:0;margin:0;color:var(--muted);font-size:var(--font-size-support);overflow-wrap:anywhere}
	.master-pagination-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:var(--sph-space-12px);min-width:0;max-width:100%;margin-left:auto}
	.master-toolbar-pagination nav{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sph-space-4px);margin-left:auto}
	.master-toolbar-pagination .pagination-numbers{display:contents}
	.master-scroll{flex:none;overflow-x:auto;container-type:inline-size}
	.list-state{position:sticky;left:var(--sph-space-16px);width:min(100%,calc(100cqi - 32px));white-space:normal}
	.list-failure{display:flex;flex-direction:column;align-items:center;gap:var(--sph-space-8px)}
	table{width:100%;min-width:720px;table-layout:fixed;border-collapse:collapse;font-size:var(--font-size-body)}
	th{position:sticky;top:0;z-index:2;padding:var(--sph-space-8px) var(--sph-space-16px);background:var(--surface-secondary);color:var(--muted);font-size:var(--font-size-support);font-weight:var(--sph-weight-700);letter-spacing:.3px;text-align:left;text-transform:uppercase}
	td{padding:var(--sph-space-8px) var(--sph-space-16px);color:var(--text-secondary);font-size:var(--font-size-body);vertical-align:middle;border-bottom:1px solid var(--border-light);overflow-wrap:anywhere}
	.empty{height:96px;color:var(--muted);text-align:center}
	@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.empty{text-align:left;padding-left:var(--sph-space-16px)}}
	.column-label{text-transform:uppercase}
	tbody tr[data-row-id]{height:var(--list-row-height,48px)}
	:global(html[data-list-density="compact"]) tbody tr[data-row-id] td{padding-block:var(--sph-space-4px)}
	:global(html[data-list-density="comfortable"]) tbody tr[data-row-id] td{padding-block:var(--sph-space-12px)}
	tbody tr:hover{background:var(--surface-hover,var(--surface-secondary))}
	tbody tr.detail-row{cursor:pointer}
	tbody tr[aria-current=true] td{background:color-mix(in srgb,var(--action-primary) 9%,var(--surface));box-shadow:inset 0 1px var(--action-primary),inset 0 -1px var(--action-primary)}
	tbody tr[aria-current=true] td:first-child{border-inline-start:3px solid var(--action-primary)}
	.tree-parent-row{background:color-mix(in srgb,var(--surface-secondary) 30%,var(--surface))}
	.tree-parent-row td{padding:0 var(--sph-space-12px)!important}
	.tree-subparent-row td{padding-left:var(--sph-space-32px)!important}
	.tree-subparent-row{background:color-mix(in srgb,var(--surface-secondary) 18%,var(--surface))}
	.tree-toggle{display:flex;width:100%;align-items:center;gap:var(--sph-space-9px);padding:var(--sph-space-10px) var(--sph-space-4px);background:transparent;border:0;color:var(--text-secondary);font:inherit;font-weight:var(--sph-weight-400);text-align:left;cursor:pointer}
	.tree-toggle:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:-2px}
	.tree-chevron{width:8px;height:8px;flex:none;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(-45deg)}
	.tree-toggle[aria-expanded='true'] .tree-chevron{transform:rotate(45deg)}
	.tree-child td:first-child{position:relative;padding-left:var(--sph-space-38px)}
	.tree-child td:first-child::before{position:absolute;top:0;left:20px;width:10px;height:50%;border-left:1px solid var(--border);border-bottom:1px solid var(--border);content:''}
	.tree-grandchild td:first-child{padding-left:var(--sph-space-58px)}
	.tree-grandchild td:first-child::before{left:40px}
	tbody tr.drag-source{opacity:.45}
	tbody tr.drop-before td{box-shadow:var(--sph-shadow-top-indicator)}
	tbody tr.drop-after td{box-shadow:var(--sph-shadow-bottom-indicator)}
	tbody tr.detail-row:focus-visible{position:relative;z-index:1;outline:2px solid var(--sph-color-accent);outline-offset:-2px}
	tbody tr:last-child td{border-bottom:0}
	.name-with-usage{display:flex;min-width:0;align-items:center;gap:var(--sph-space-7px)}.name-with-usage>span:first-child{min-width:0;overflow-wrap:anywhere}.usage-badge{display:inline-flex;flex:none;align-items:center;justify-content:center;min-width:24px;min-height:24px;padding:var(--sph-space-2px) var(--sph-space-6px);background:var(--sph-color-action-overlay-12);color:var(--sph-color-action);border:1px solid var(--sph-color-action-overlay-28);border-radius:var(--sph-radius-999px);font-size:var(--font-size-support);font-weight:var(--sph-weight-700);line-height:var(--sph-leading-1)}
	.name-with-icon{display:flex;min-width:0;align-items:center;gap:var(--sph-space-9px)}.name-with-icon :global(.name-reorder-icon){color:var(--muted)}.name-icon-label{min-width:0;flex:0 1 auto;overflow-wrap:anywhere}
	.name-reorder-handle{display:inline-flex;width:28px;height:28px;flex:none;align-items:center;justify-content:center;margin:-4px;padding:0;background:transparent!important;border:0;border-radius:var(--sph-radius-4px);color:var(--muted)!important;touch-action:none;user-select:none}
	.name-reorder-handle:hover{background:var(--surface-hover,var(--surface-secondary))!important;cursor:grab}
	.name-reorder-handle.dragging{cursor:grabbing}
	.name-reorder-handle:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}
	th:not(.adjustable):has(.sort-button){padding-inline:var(--sph-space-8px)}
	.sort-label{min-width:0;overflow-wrap:anywhere;text-transform:none}.sort-button{max-width:100%;display:inline-flex;align-items:center;gap:var(--sph-space-6px);margin:0;padding:0;background:transparent!important;color:var(--muted)!important;border:0;border-radius:var(--sph-radius-2px);text-align:left;font:inherit;letter-spacing:inherit;text-transform:uppercase;cursor:pointer}
	.sort-button:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:3px}
	.sort-indicator{position:relative;flex:none;width:10px;height:14px;opacity:.75}
	.sort-indicator::before,.sort-indicator::after{position:absolute;left:1px;width:0;height:0;content:'';border-right:4px solid transparent;border-left:4px solid transparent}
	.sort-indicator::before{top:1px;border-bottom:4px solid var(--muted)}
	.sort-indicator::after{bottom:1px;border-top:4px solid var(--muted)}
	.sort-indicator.ascending::before{border-bottom-color:var(--sph-color-accent)}
	.sort-indicator.ascending::after{opacity:.3}
	.sort-indicator.descending::before{opacity:.3}
	.sort-indicator.descending::after{border-top-color:var(--sph-color-accent)}
	.master-footer{display:flex;flex:none;align-items:center;justify-content:space-between;gap:var(--sph-space-12px);padding:var(--sph-space-12px) var(--sph-space-16px);border-top:1px solid var(--border-light)}
	.master-footer p{margin:0;color:var(--muted);font-size:var(--font-size-support)}
	.master-footer nav{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sph-space-4px)}
	.master-footer .pagination-numbers{display:contents}
	.master-footer.has-leading{flex-direction:row;align-items:center;flex-wrap:wrap}
	.master-footer-leading{min-width:0;flex:1 1 260px}
	.master-footer.has-leading nav{margin-left:auto}
	.pagination-ellipsis{padding:0 var(--sph-space-4px);color:var(--muted)}
	.master-footer button,.master-toolbar-pagination button{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;margin:0;padding:0 var(--sph-space-8px);background:var(--surface)!important;color:var(--text-secondary)!important;border:1px solid var(--border);border-radius:var(--sph-radius-4px);font-size:var(--font-size-body);font-weight:var(--sph-weight-500)}
	.master-footer button:hover:not(:disabled):not([aria-current='page']),.master-toolbar-pagination button:hover:not(:disabled):not([aria-current='page']){background:var(--surface-hover,var(--surface-secondary))!important;color:var(--text)!important}
	.master-footer button[aria-current='page'],.master-toolbar-pagination button[aria-current='page']{background:var(--sph-color-accent)!important;color:var(--sph-color-on-emphasis)!important;border-color:var(--sph-color-accent-hover)}
	.master-footer button:disabled,.master-toolbar-pagination button:disabled{cursor:not-allowed;opacity:.5}
	.master-footer button:focus-visible,.master-toolbar-pagination button:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}
	@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.master-header,.master-toolbar-main,.master-toolbar-pagination,.master-footer,.master-toolbar-filters{align-items:stretch;flex-direction:column}.master-toolbar-pagination nav{margin-left:0}.master-header-actions{width:100%}}
	.master-controls{display:contents}

 .mobile-results,.mobile-settings-toggle,.mobile-sort,.mobile-page-number{display:none}
 @media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){
  .mobile-layout{scroll-margin-top:calc(56px + var(--sph-space-8px))}
  .mobile-layout .master-controls{overflow:visible;max-height:none}
  .mobile-search-filters{display:flex;flex-direction:column;gap:var(--sph-space-12px);padding:var(--sph-space-12px);border-bottom:1px solid var(--border-light)}
  .mobile-search-filters :global(.search-box){width:100%;min-width:0}
  .mobile-search-filters :global(input[type='search']){min-height:44px}
  .mobile-layout .master-scroll,.mobile-layout .master-toolbar-pagination{display:none}
  .mobile-layout .mobile-results{display:block}
  .mobile-layout .mobile-settings-toggle{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:var(--sph-space-8px) var(--sph-space-12px);background:var(--surface);color:var(--text);border:0;border-bottom:1px solid var(--border);font:inherit;text-align:left}
  .mobile-layout .master-toolbar{display:none;padding:var(--sph-space-12px)}
  .mobile-layout.mobile-settings-open .master-toolbar{display:flex}
  .mobile-layout .master-toolbar-main{gap:var(--sph-space-12px)}
  .mobile-layout .mobile-sort{display:flex;align-items:center;gap:var(--sph-space-8px);max-width:100%}
  .mobile-sort select{flex:0 1 auto;width:auto;max-width:100%;min-width:0;min-height:44px;padding:var(--sph-space-8px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-4px);font:inherit}
  .mobile-layout .page-size{display:none}
  .mobile-result-count{margin:0;padding:var(--sph-space-8px) var(--sph-space-12px);color:var(--muted);font-size:var(--font-size-support)}
  .mobile-items{margin:0;padding:0;list-style:none}.mobile-items li+li{border-top:1px solid var(--border-light)}
  .mobile-row{position:relative;display:flex;align-items:center;gap:var(--sph-space-8px);min-height:72px;padding:var(--sph-space-12px)}.mobile-detail-button:focus-visible{outline:2px solid var(--action-primary);outline-offset:-2px}
  @media (hover:hover){.mobile-detail-row:hover:not(:focus-within){background:var(--surface-hover,var(--surface-secondary))}}
  .mobile-detail-button{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;border-radius:0;background:transparent;cursor:pointer}
  .mobile-detail-row .mobile-item-content,.mobile-detail-row .mobile-chevron{position:relative;pointer-events:none}
  .mobile-detail-row .mobile-item-content :global(:is(button,a,input,select,textarea,label,[role="button"])) {pointer-events:auto}
  .mobile-item-content{flex:1;min-width:0}.mobile-chevron{flex:none;color:var(--muted);font-size:var(--sph-type-24px)}.mobile-state{margin:0;padding:var(--sph-space-20px) var(--sph-space-12px)}
  .mobile-layout .master-header{gap:var(--sph-space-8px);padding:var(--sph-space-12px)}
  .mobile-layout .master-header p{display:none}
  .mobile-layout .master-header-actions :global(.export-button){width:auto;min-height:44px}
  .mobile-layout .master-header-actions :global(.employee-list-actions){display:contents}
  .mobile-layout .master-header-actions :global(.app-add-icon){width:44px;height:44px}
  .mobile-layout .mobile-results :global(.book-purchase-badge){min-height:44px;min-width:44px}
  .mobile-layout .master-header:has(:global(.app-add-icon))>div:first-child{flex:1 1 100px}
  .mobile-layout .master-footer{gap:var(--sph-space-8px);padding:var(--sph-space-12px)}.mobile-layout .master-footer>p{display:none}.mobile-layout .master-footer nav{width:100%;justify-content:space-between;margin:0}
  .mobile-layout .master-footer .pagination-edge,.mobile-layout .master-footer .pagination-numbers{display:none}.mobile-layout .mobile-page-number{display:inline;font-size:var(--font-size-support)}
  .mobile-layout .master-footer button{min-width:44px;min-height:44px}
 }


.mobile-order-actions{display:none}
@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){
 .master-list.unpaged{max-height:none;overflow:visible}
 .unpaged .master-scroll{overflow:visible;max-height:none}
 .unpaged table{display:block;min-width:0!important;width:100%}
 .unpaged colgroup{display:none}.unpaged tbody{display:block}
 .unpaged thead:not(.sr-only),.unpaged thead:not(.sr-only) tr{display:flex;flex-wrap:wrap}.unpaged thead:not(.sr-only){border-bottom:1px solid var(--border)}
 .unpaged thead th{display:block;position:static;box-shadow:none;padding:var(--sph-space-4px) var(--sph-space-8px)}.unpaged .sort-button{min-height:44px}
 .unpaged tbody tr[data-row-id]{height:auto;min-height:44px}
 .unpaged tbody tr{display:block;padding:var(--sph-space-8px) var(--sph-space-12px);border-bottom:1px solid var(--border-light)}
 .unpaged tbody td{display:block;padding:var(--sph-space-3px) 0!important;border:0;text-align:left!important;overflow-wrap:anywhere}
 .unpaged tbody td[data-label]:not([data-label=''])::before{content:attr(data-label) ': ';color:var(--muted);font-size:var(--font-size-support)}
 .unpaged tbody tr.tree-child{padding-left:var(--sph-space-24px)}.unpaged tbody tr.tree-grandchild{padding-left:var(--sph-space-36px)}
 .unpaged .tree-parent-row{padding:0}.unpaged .tree-toggle{min-height:44px}
 .unpaged .name-with-icon{display:flex;gap:var(--sph-space-8px);width:100%;min-height:44px}.unpaged .name-icon-label{flex:1;min-width:0;white-space:normal;overflow-wrap:anywhere}
 .unpaged .name-reorder-handle{display:none}
 .unpaged .mobile-order-actions{display:flex;flex:none;gap:var(--sph-space-4px);margin-left:auto}
 .mobile-order-actions button{width:44px;min-height:44px;border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--surface);color:var(--action-primary-text);font:inherit}.mobile-order-actions button:disabled{opacity:.4}
 .unpaged .master-header{flex-direction:row;align-items:center;gap:var(--sph-space-8px);padding:var(--sph-space-12px)}.unpaged .master-header>div:first-child{flex:1;min-width:0}.unpaged .master-header-actions{width:auto}
 .unpaged .master-header-actions :global(.app-add-icon){width:44px;height:44px}
}
</style>
