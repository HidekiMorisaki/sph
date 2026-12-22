<script lang="ts">
 import ReorderActions from "./ReorderActions.svelte";
 let reorderActions: ReorderActions;
	import ActionButton from './ActionButton.svelte';
	import ListCardTitle from './ListCardTitle.svelte';
	import DragHandleIcon from './DragHandleIcon.svelte';
	import { COMPACT_CONTENT_QUERY } from '#lib/responsive-layout.js';
	import type { SearchState } from '#lib/search.js';
	import PaginationIcon from '#lib/components/PaginationIcon.svelte';
	import '#lib/styles/table-scroll.css';
	import { localization } from '#lib/localization.js';
	import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
	import { onMount, tick, untrack, type Snippet } from 'svelte';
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
	type Column = { key: string; label: string; value?: (item: any) => string | number | null | undefined; cell?: Snippet<[any]>; width?: number | string; align?: 'left' | 'center' | 'right'; headerNoWrap?: boolean; sortable?: boolean; searchKeys?: string[] };
	type TreeParent = { id: number; label: string; order?: number; ancestor?: { id: number; label: string; order?: number } };
	type TreeGroup = { id: number; label: string; order?: number; children: Row[]; groups: TreeGroup[] };
	let { mobileItem, searchState = $bindable<SearchState | undefined>(), endpoint, columns, title, listHeading, description, initialSortBy = 'code', pageSizeStorageKey, sortStorageKey, minTableWidth = 720, searchParam = 'search', queryParams = {}, hideEmptyPagination = false, edgePagination = true, unpaged = false, hideColumnHeaders = false, showNameIcon = false, treeParent, canManage = false, canDetail, actionLabel, usageLabel, headerActions, footerLeading, toolbarFilters, loadingLabel, emptyLabel, reorderEndpoint, reorderHint, reorderSavingLabel, onReorderError, onReordered, onDetail, onLoaded }: {
		mobileItem?: Snippet<[any]>; searchState?: SearchState; endpoint: string; columns: Column[]; title: string; listHeading?: string; description?: string; initialSortBy?: string; pageSizeStorageKey?: string; sortStorageKey?: string; minTableWidth?: number; searchParam?: string; queryParams?: Record<string, string | number | boolean>; hideEmptyPagination?: boolean; edgePagination?: boolean; unpaged?: boolean; hideColumnHeaders?: boolean; showNameIcon?: boolean; treeParent?: (item: Row) => TreeParent | null; canManage?: boolean; canDetail?: Permission; actionLabel?: (item: Row) => string; usageLabel?: (count: number) => string; headerActions?: Snippet; footerLeading?: Snippet; toolbarFilters?: Snippet; loadingLabel?: string; emptyLabel?: string; reorderEndpoint?: string; reorderHint?: string; reorderSavingLabel?: string; onReorderError?: (reason: 'conflict' | 'forbidden' | 'failed') => void; onReordered?: (orderedIds: number[]) => void;
		onLoaded?: (items: Row[], meta: Record<string, any>) => void;
		onDetail?: (item: Row, trigger: HTMLElement | null) => void;
	} = $props();
	let visibleSearchKeys = $derived([...new Set(columns.flatMap((column) => column.searchKeys ?? []))].join(','));
	let visibleSearchSignature = $derived(`${visibleSearchKeys}|${$localization.displayLanguage}`);
	let searchSignatureReady = false;
	let storageKey = $derived(pageSizeStorageKey ?? `master-size:${endpoint}`);
	let persistedSortKey = $derived(sortStorageKey ?? '');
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
 let effectivePageSize=$derived(mobileItem && compactMode ? 20 : pageSize);
 let responsiveSizeReady=false;
 $effect(()=>{const mobile=Boolean(mobileItem)&&compactMode;if(responsiveSizeReady)untrack(()=>{page=1;void refresh();});else responsiveSizeReady=true;});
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
	let queryParamsReady = false;
	let queryParamsKey = $derived(JSON.stringify(queryParams));
 let externalSearchVersion=$derived(searchState?.initializing ? undefined : searchState?.version);
	const sizes = [10, 20, 30, 40, 50];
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
	const detailAllowed = (item: Row) => Boolean(onDetail) && permitted(canDetail, Boolean(onDetail), item);
	const itemLabel = (item: Row) => String(actionLabel?.(item) ?? item.name ?? item.displayName ?? item.code ?? item.id);
	const usageLabelFor = (count: number) => usageLabel?.(count) ?? formatLocaleTemplate(count === 1 ? commonText.usedOne : commonText.usedMany, count);
	function rowClick(event: MouseEvent, item: Row) {
		if (!detailAllowed(item)) return;
		const target = event.target;
		const control = target instanceof Element ? target.closest('button,a,input,select,textarea,label,[role="button"],[role="menuitem"],[contenteditable="true"]') : null;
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
		if (disposed) return;
		controller?.abort();
		if (searchState?.initializing) { controller = null; loading = true; return; }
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
				if (!response.ok) throw new Error(response.status===401?'signInRequired':'loadFailed');
				const payload = await response.json() as { data: Row[]; meta: { total: number; [key:string]: any } };
				if (current.signal.aborted) throw new DOMException('Aborted', 'AbortError');
				if (unpaged && !payload.data.length && collected.length < payload.meta.total) throw new Error('loadFailed');
				collected.push(...payload.data);
				nextTotal = payload.meta.total; resultMeta = payload.meta;
			} while (unpaged && collected.length < nextTotal);
			items = collected; total = nextTotal; loadedEndpoint = endpoint; onLoaded?.(collected,resultMeta);
			if(searchState) searchState={...searchState,total:nextTotal,success:true,error:false,visibleSearch:visibleSearchKeys,searchLocale:$localization.displayLanguage};
			if (!unpaged && page > Math.max(1, Math.ceil(total / effectivePageSize))) { page = Math.max(1, Math.ceil(total / effectivePageSize)); void refresh(); }
		} catch (cause) {
			if (controller === current && !(cause instanceof DOMException && cause.name === 'AbortError')) error = cause instanceof Error && cause.message === 'signInRequired' ? 'signInRequired' : 'loadFailed';
		} finally { if (controller === current) {loading = false;if(searchState)searchState={...searchState,loading:false,error:Boolean(error),success:!error&&searchState.success};} }
	}
	function searchChanged(value: string) {
		search = value;
		clearTimeout(timer);
		timer = window.setTimeout(() => { appliedSearch = search.trim(); page = 1; void refresh(); }, 350);
	}
	function changeSort(key: string) { if(searchState){const order=activeSortBy===key&&sortOrder==='asc'?'desc':'asc';sortBy=key;sortOrder=order;page=1;searchState={...searchState,definition:{...searchState.definition,sortBy:key,sortOrder:order}};void refresh();return;} const nextOrder = activeSortBy === key && sortOrder === 'asc' ? 'desc' : 'asc'; sortOrder = nextOrder; sortBy = key; if (persistedSortKey) localStorage.setItem(persistedSortKey, JSON.stringify({ field: key, order: nextOrder })); page = 1; void refresh(); }
	async function changePage(next: number) {
		if (next < 1 || next > pageCount || next === page) return;
		page = next;
		await refresh();
		await tick();
		if (page === next && mobileItem && matchMedia(COMPACT_CONTENT_QUERY).matches) {
			listElement?.scrollIntoView({block:'start'});
		}
	}
	function changeSize(next: number) { if(searchState)searchState={...searchState,definition:{...searchState.definition,limit:next}};pageSize = next; page = 1; localStorage.setItem(storageKey, String(next)); void refresh(); }
	$effect(() => { if(untrack(()=>Boolean(searchState)))return; endpoint; initialSortBy; storageKey; persistedSortKey; searchParam; unpaged; if (typeof window !== 'undefined') { page = 1; search = ''; appliedSearch = ''; let nextSortBy = initialSortBy; let nextSortOrder: 'asc' | 'desc' = 'asc'; if (persistedSortKey) { try { const storedSort = JSON.parse(localStorage.getItem(persistedSortKey) ?? 'null') as { field?: unknown; order?: unknown } | null; const allowed = untrack(() => columns.some((column) => column.key === storedSort?.field && column.sortable !== false)); if (storedSort && typeof storedSort.field === 'string' && allowed && (storedSort.order === 'asc' || storedSort.order === 'desc')) { nextSortBy = storedSort.field; nextSortOrder = storedSort.order; } else if (localStorage.getItem(persistedSortKey) !== null) localStorage.removeItem(persistedSortKey); } catch { localStorage.removeItem(persistedSortKey); } } sortBy = nextSortBy; sortOrder = nextSortOrder; if (!unpaged) { const stored = Number(localStorage.getItem(storageKey)); pageSize = sizes.includes(stored) ? stored : 10; } untrack(() => void refresh()); } });
	$effect(() => { if(untrack(()=>Boolean(searchState)))return; queryParamsKey; if (typeof window !== 'undefined') { if (queryParamsReady) { page = 1; untrack(() => void refresh()); } else queryParamsReady = true; } });
	$effect(() => { visibleSearchSignature; if (untrack(()=>Boolean(searchState))) { if(searchSignatureReady)untrack(()=>void refresh());else searchSignatureReady=true;return; } if (typeof window !== 'undefined') { if (searchSignatureReady && untrack(() => appliedSearch)) { page = 1; untrack(() => void refresh()); } else searchSignatureReady = true; } });
 $effect(()=>{const version=externalSearchVersion;if(version===undefined||typeof window==='undefined')return;untrack(()=>{if(!searchState)return;sortBy=searchState.definition.sortBy;sortOrder=searchState.definition.sortOrder;pageSize=sizes.includes(searchState.definition.limit)?searchState.definition.limit:10;if(pageSize!==searchState.definition.limit)searchState={...searchState,definition:{...searchState.definition,limit:pageSize}};page=1;void refresh();});});

	onMount(() => () => { disposed = true; clearTimeout(timer); controller?.abort(); controller = null; });
</script>
<ReorderActions bind:this={reorderActions} />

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

{#snippet itemRow(item: Row, treeDepth: 0 | 1 | 2)}
			{@const canOpenDetail = detailAllowed(item)}
			<tr data-row-id={item.id} class:detail-row={canOpenDetail} class:tree-child={treeDepth > 0} class:tree-grandchild={treeDepth === 2} class:drag-source={draggedId === item.id} class:drop-before={dropTargetId === item.id && !dropAfter} class:drop-after={dropTargetId === item.id && dropAfter} tabindex={canOpenDetail ? 0 : undefined} aria-label={canOpenDetail ? formatLocaleTemplate(commonText.viewDetails, itemLabel(item)) : undefined} onclick={(event) => rowClick(event, item)} onkeydown={(event) => rowKeydown(event, item)}>
				{#each columns as column, index}<td data-label={index > 0 ? column.label : undefined} style:padding-left={index === 0 && treeDepth > 0 ? treeDepth === 2 ? '58px' : '38px' : undefined} style:text-align={column.align}>{#if column.cell}{@render column.cell(item)}{:else}{@const value = column.value?.(item) ?? ''}{#if showNameIcon && column.key === 'name'}<span class="name-with-icon">{#if reorderEndpoint && canManage && items.length > 1}<button class="name-reorder-handle" class:dragging={draggedId === item.id} type="button" disabled={reorderSaving} aria-label={`${reorderHint}: ${itemLabel(item)}`} title={reorderHint} aria-haspopup="dialog" onclick={event=>reorderActions.open(event,{up:neighbor(item,-1)?()=>moveNeighbor(item,-1):undefined,down:neighbor(item,1)?()=>moveNeighbor(item,1):undefined})} onpointerdown={(event) => pointerDown(event, item)} onpointermove={pointerMove} onpointerup={pointerUp} onpointercancel={pointerCancel} onkeydown={(event) => reorderKeydown(event, item)}><DragHandleIcon size={16} class="name-reorder-icon" /></button>{:else}<DragHandleIcon size={16} class="name-reorder-icon" />{/if}<span class="name-icon-label">{value}</span>{#if unpaged && reorderEndpoint && canManage && items.length > 1}<span class="mobile-order-actions"><button type="button" disabled={reorderSaving || !neighbor(item,-1)} aria-label={`${commonText.moveUp}: ${itemLabel(item)}`} onclick={()=>moveNeighbor(item,-1)}>↑</button><button type="button" disabled={reorderSaving || !neighbor(item,1)} aria-label={`${commonText.moveDown}: ${itemLabel(item)}`} onclick={()=>moveNeighbor(item,1)}>↓</button></span>{/if}{#if typeof item.usageCount === 'number'}<span class="usage-badge" aria-label={usageLabelFor(item.usageCount)} title={usageLabelFor(item.usageCount)}>{item.usageCount}</span>{/if}</span>{:else if ['name', 'displayName'].includes(column.key) && typeof item.usageCount === 'number'}<span class="name-with-usage"><span>{value}</span><span class="usage-badge" aria-label={usageLabelFor(item.usageCount)} title={usageLabelFor(item.usageCount)}>{item.usageCount}</span></span>{:else}{value}{/if}{/if}</td>{/each}
			</tr>
{/snippet}

{#snippet searchFilters()}
	<SearchInput label={formatLocaleTemplate(commonText.searchLabel, title)} value={search} onValueChange={searchChanged} />
	{#if toolbarFilters}{@render toolbarFilters()}{/if}
{/snippet}

<div bind:this={listElement} class="master-list" class:unpaged class:mobile-layout={Boolean(mobileItem)} class:mobile-settings-open={mobileSettingsOpen} class:external-search={Boolean(searchState)}>
<div class="master-controls">
{#if listHeading !== '' || description !== '' || headerActions}<header class="master-header"><div>{#if listHeading !== ''}<ListCardTitle title={listHeading ?? formatLocaleTemplate(commonText.allItems, title.toLowerCase())} responsive={Boolean(mobileItem)}/>{/if}{#if description !== ''}<p>{description ?? commonText.description}</p>{/if}</div>{#if headerActions}<div class="master-header-actions">{@render headerActions()}</div>{/if}</header>{/if}
{#if !unpaged}
{#if !searchState && mobileItem && compactMode}<div class="mobile-search-filters">{@render searchFilters()}</div>{/if}
{#if mobileItem}<button class="mobile-settings-toggle" type="button" aria-expanded={mobileSettingsOpen} onclick={() => mobileSettingsOpen = !mobileSettingsOpen}>{commonText.displaySettings} <span aria-hidden="true">{mobileSettingsOpen ? '−' : '+'}</span></button>{/if}
<div class="master-toolbar">
	{#if !searchState || (mobileItem && compactMode)}
	<div class="master-toolbar-main">
	{#if !searchState && (!mobileItem || !compactMode)}<div class="master-toolbar-filters">{@render searchFilters()}</div>{/if}
	{#if mobileItem}<div class="mobile-sort"><select aria-label={commonText.sortBy} value={activeSortBy} onchange={event => { if(event.currentTarget.value !== activeSortBy) changeSort(event.currentTarget.value); }}>{#each columns.filter(column => column.sortable !== false) as column}<option value={column.key}>{column.label}</option>{/each}</select><select class="mobile-sort-direction" aria-label={commonText.sortDirection} value={sortOrder} onchange={event => { if(event.currentTarget.value !== sortOrder) changeSort(activeSortBy); }}><option value="asc">{commonText.ascending}</option><option value="desc">{commonText.descending}</option></select></div>{/if}
	</div>
	{/if}
	<div class="master-toolbar-pagination"><p>{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>{#if showPagination}<div class="master-pagination-actions"><div class="page-size">{commonText.showPrefix} <PageSizePicker value={pageSize} options={sizes} label={commonText.entriesPerPage} onChange={changeSize} /> {commonText.showSuffix}</div><nav aria-label={formatLocaleTemplate(commonText.pages, title)}>{@render paginationControls()}</nav></div>{/if}</div>
</div>
{/if}
</div>
{#if mobileItem && compactMode}
<div class="mobile-results" aria-busy={loading}>
 <p class="mobile-result-count" role="status">{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>
 {#if loading || searchState?.initializing}<div class="mobile-state"><LoadingSpinner label={loadingLabel ?? commonText.loading} /></div>
 {:else if error}<div class="mobile-state">{@render listFailure()}</div>
 {:else if !items.length}<p class="mobile-state">{emptyLabel ?? commonText.noItems}</p>
 {:else}<ul class="mobile-items">{#each items as item (item.id)}{@const canOpenDetail = detailAllowed(item)}<li class="mobile-row" class:mobile-detail-row={canOpenDetail} data-row-id={item.id}>{#if canOpenDetail}<button type="button" class="mobile-detail-button" aria-label={formatLocaleTemplate(commonText.viewDetails, itemLabel(item))} onclick={event => onDetail?.(item, event.currentTarget)}></button>{/if}<div class="mobile-item-content">{@render mobileItem(item)}</div>{#if canOpenDetail}<span class="mobile-chevron" aria-hidden="true">›</span>{/if}</li>{/each}</ul>{/if}
</div>
{/if}
<div class="master-scroll app-table-scroll">
	<table style={`min-width:${minTableWidth}px`}>
		<colgroup>{#each columns as column}<col style:width={typeof column.width === 'string' ? column.width : `${column.width ?? 100 / columns.length}%`} />{/each}</colgroup>
		<thead class:sr-only={hideColumnHeaders}><tr>{#each columns as column}<th style:white-space={column.headerNoWrap ? 'nowrap' : undefined} style:text-align={column.align} aria-sort={hideColumnHeaders || column.sortable === false ? undefined : activeSortBy === column.key ? sortOrder === 'asc' ? 'ascending' : 'descending' : 'none'}>{#if hideColumnHeaders || column.sortable === false}<span class="column-label">{column.label}</span>{:else}<button type="button" class="sort-button" onclick={() => changeSort(column.key)}><span class="sort-label">{column.label}</span><span class="sort-indicator" class:ascending={activeSortBy === column.key && sortOrder === 'asc'} class:descending={activeSortBy === column.key && sortOrder === 'desc'} aria-hidden="true"></span></button>{/if}</th>{/each}</tr></thead>
		<tbody>
			{#if loading || searchState?.initializing}<tr><td class="empty" colspan={columns.length}><div class="list-state"><LoadingSpinner label={loadingLabel ?? commonText.loading} /></div></td></tr>
			{:else if error}<tr><td class="empty" colspan={columns.length}><div class="list-state">{@render listFailure()}</div></td></tr>
			{:else if !items.length}<tr><td class="empty" colspan={columns.length}><div class="list-state">{emptyLabel ?? commonText.noItems}</div></td></tr>
			{:else if treeParent}
				{#each treeGroups as group (group.id)}
					{@const rootKey = `root:${group.id}`}
					<tr class="tree-parent-row"><td colspan={columns.length}><button type="button" class="tree-toggle" aria-expanded={expandedParents.includes(rootKey)} onclick={() => toggleParent(rootKey)}><span class="tree-chevron" aria-hidden="true"></span><span>{group.label}</span></button></td></tr>
					{#if expandedParents.includes(rootKey)}
						{#each group.children as item (item.id)}{@render itemRow(item, 1)}{/each}
						{#each group.groups as subgroup (subgroup.id)}
							{@const childKey = `child:${group.id}:${subgroup.id}`}
							<tr class="tree-parent-row tree-subparent-row"><td colspan={columns.length}><button type="button" class="tree-toggle" aria-expanded={expandedParents.includes(childKey)} onclick={() => toggleParent(childKey)}><span class="tree-chevron" aria-hidden="true"></span><span>{subgroup.label}</span></button></td></tr>
							{#if expandedParents.includes(childKey)}{#each subgroup.children as item (item.id)}{@render itemRow(item, 2)}{/each}{/if}
						{/each}
					{/if}
				{/each}
			{:else}{#each items as item (item.id)}{@render itemRow(item, 0)}{/each}{/if}
		</tbody>
	</table>
</div>
{#if !unpaged && showPagination}<footer class="master-footer" class:has-leading={Boolean(footerLeading)}>{#if footerLeading}<div class="master-footer-leading">{@render footerLeading()}</div>{:else}<p>{#if !error && !loading && !searchState?.initializing}{formatLocaleTemplate(commonText.showing, first, last, total)}{/if}</p>{/if}<nav aria-label={formatLocaleTemplate(commonText.pages, title)}>{@render paginationControls()}</nav></footer>{/if}
</div>
{#if reorderSaving}<span class="sr-only" role="status">{reorderSavingLabel}</span>{/if}

<style>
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
	th:has(.sort-button){padding-inline:var(--sph-space-8px)}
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
  .mobile-row{position:relative;display:flex;align-items:center;gap:var(--sph-space-8px);min-height:72px;padding:var(--sph-space-12px)}.mobile-detail-button:focus-visible{outline:2px solid var(--action-primary);outline-offset:-2px}.mobile-detail-row:hover{background:var(--surface-hover,var(--surface-secondary))}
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
