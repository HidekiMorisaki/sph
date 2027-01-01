import { onNavigate, snapshot } from '$app/navigation';
import { page } from '$app/state';
import { getContext, setContext, untrack } from 'svelte';
import type { SessionUser } from '#lib/auth.js';
import { readSessionUser } from '#lib/client-session.js';
import { viewerSignature } from '#lib/list-preferences.svelte.js';

// Kit serializes snapshots. Give it only a disposable handle, never the query,
// row identifier or viewport. The data lives in this layout in this tab.
const historyContext = Symbol('list history');
type RecordForReturn = { scope: string; value: unknown };
type ListHistory = { entries: Map<string, RecordForReturn>; viewer: () => SessionUser | null };

export function provideListHistory(viewer: ListHistory['viewer']) {
	const entries = new Map<string, RecordForReturn>();
	setContext<ListHistory>(historyContext, { entries, viewer });
	onNavigate(async navigation => {
		if (navigation.type !== 'popstate' || navigation.shallow || !entries.size) return;
		// A different tab may have signed in as someone else while we were away.
		const previous = viewer();
		const current = await readSessionUser().catch(() => null);
		if (!previous || !current || viewerSignature(previous) !== viewerSignature(current)) entries.clear();
	});
	return () => entries.clear();
}

export function listSnapshot<T>(key: () => string, capture: () => T | undefined, restore: (value: T) => void) {
	const history = getContext<ListHistory | undefined>(historyContext);
	if (!history) return;
	const {entries, viewer} = history;
	const scope = () => {
		const user = viewer();
		return user && JSON.stringify([viewerSignature(user), page.url.pathname, key()]);
	};
	snapshot<string | null>({
		id: untrack(key),
		capture() {
			const owner = scope();
			if (!owner) return null;
			const value = capture();
			if (value === undefined) return null;
			const handle = crypto.getRandomValues(new Uint32Array(4)).join('-');
			entries.set(handle, {scope: owner, value});
			if (entries.size > 128) entries.delete(entries.keys().next().value!);
			return handle;
		},
		restore(handle) {
			if (!handle) return;
			const record = entries.get(handle);
			entries.delete(handle);
			if (record && record.scope === scope()) restore(record.value as T);
		}
	});
}

export type ListPosition = {
	x: number; y: number; top: number; left: number;
	dialogTop?: number;
	row?: { id: string; index: number };
};

function rows(list: HTMLElement) {
	const selector = list.querySelector('.mobile-results')?.getClientRects().length
		? '.mobile-items > [data-row-id]' : '.master-scroll > table > tbody > [data-row-id]';
	return [...list.querySelectorAll<HTMLElement>(selector)];
}

export function listPosition(list: HTMLElement, source: Element | null): ListPosition {
	const table = list.querySelector('.master-scroll');
	const row = source?.closest<HTMLElement>('[data-row-id]');
	const index = row && list.contains(row) ? rows(list).indexOf(row) : -1;
	return {
		x: window.scrollX, y: window.scrollY, top: table?.scrollTop ?? 0, left: table?.scrollLeft ?? 0,
		dialogTop: list.closest('.app-detail-body')?.scrollTop,
		row: row && index >= 0 ? {id: row.dataset.rowId!, index} : undefined
	};
}

function rowControl(row: HTMLElement) {
	return row.matches('[tabindex="0"]') ? row :
		row.querySelector<HTMLElement>('.mobile-detail-button, button:not(:disabled), a[href], [tabindex="0"]');
}

export function restoreListPosition(list: HTMLElement, position: ListPosition, offset: number) {
	if (!list.isConnected || !list.getClientRects().length) return;
	const table = list.querySelector('.master-scroll');
	if (table) {
		table.scrollTop = position.top;
		table.scrollLeft = position.left;
	}
	const body = list.closest('.app-detail-body');
	if (body && position.dialogTop !== undefined) body.scrollTop = position.dialogTop;
	else window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
	const anchor = position.row;
	if (!anchor) return;
	const visible = rows(list);
	const original = visible.find(row => row.dataset.rowId === anchor.id);
	const index = Math.min(visible.length - 1, Math.max(0, anchor.index + offset));
	let target = original && rowControl(original);
	for (let distance = 0; !target && distance < visible.length; distance++) {
		for (const row of [visible[index + distance], visible[index - distance]]) {
			if (row && (target = rowControl(row))) break;
		}
	}
	target ??= list;
	target.focus({preventScroll: true});
	const box = target.getBoundingClientRect();
	const top = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
	if (box.bottom > window.innerHeight || box.top < top) {
		target.scrollIntoView({behavior: 'instant', block: 'center', inline: 'nearest'});
	}
}
