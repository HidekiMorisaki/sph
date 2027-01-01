import { goto } from '$app/navigation';
import { tick } from 'svelte';
import { apiData } from '#lib/api.js';
import type { SessionUser } from '#lib/auth.js';
import { readSessionUser } from '#lib/client-session.js';

export const detailRoutes = {
	employees: { page: '/employees', endpoint: '/v1/employees/' },
	assets: { page: '/it-assets', endpoint: '/v1/it-assets/' },
	books: { page: '/books', endpoint: '/v1/book-titles/' }
};
export type DetailTarget = keyof typeof detailRoutes;
export type Target = DetailTarget | 'projects' | 'projectTickets';
export type Hit = { id: number; code: string; name: string; subtitle?: string; projectCode?: string };
export type Group = { target: Target; total: number; offset: number; limit: number; items: Hit[] };
export type DetailRequest = { target: DetailTarget; owner: number; id: number };

export function viewerKey(user: SessionUser) {
	const scopes = user.operationScopes ?? user.capabilities.operationScopes;
	const codes = ['employees.read', 'assets.read', 'books.read', 'projects.read', 'projects.admin', 'system.manage'];
	return [user.id, user.branchId, ...codes.map(code => scopes?.[code])].join('/');
}

export async function sameViewer(owner: number, signal: AbortSignal, key?: string) {
	const current = await readSessionUser((url, options) => fetch(url, { ...options, signal }));
	return !signal.aborted && current?.id === owner && (!key || viewerKey(current) === key);
}

export async function searchGroups(keyword: string, target: Target | null, offset: number, signal: AbortSignal) {
	const response = await fetch('/v1/global-searches', {
		method: 'POST', signal, cache: 'no-store', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ keyword, targets: target ? [target] : undefined, offset, limit: target ? 20 : 5 })
	});
	if (!response.ok) return { status: response.status, groups: [] };
	const groups = await apiData<Group[]>(response);
	if (target && (groups.length !== 1 || groups[0].target !== target)) throw new Error('Unexpected search target');
	return { status: response.status, groups };
}

// Deliver only a record ID to the mounted page. Neither the query nor the hit is
// serialized into history, and going back never reopens a previously chosen hit.
export const detailRequests = new EventTarget();
export async function openHit(owner: number, target: Target, hit: Hit) {
	if (target === 'projects') return goto('/projects/' + encodeURIComponent(hit.code) + '/overview');
	if (target === 'projectTickets') {
		if (!hit.projectCode) return;
		return goto('/projects/' + encodeURIComponent(hit.projectCode) + '/tickets?ticket=' + encodeURIComponent(hit.code));
	}
	const path = detailRoutes[target].page;
	await goto(path);
	await tick();
	if (location.pathname === path) {
		detailRequests.dispatchEvent(new CustomEvent<DetailRequest>('open', { detail: { owner, target, id: hit.id } }));
	}
}
