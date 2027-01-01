import { canOperate, type SessionUser } from '#lib/auth.js';
import { readSessionUser } from '#lib/client-session.js';
import { defaultTicketColumns } from '#lib/project-ticket-columns.js';

export const identifiers = {
	employees: ['employee'], assets: ['assetTag'], books: ['name'],
	projects: ['code', 'name'], projectTickets: ['ticket', 'title'],
	workflows: ['title'], teams: ['name'], teamMembers: ['employeeCode', 'lastName'],
	skills: ['name'], clients: ['name'], engagements: ['name'],
	softwareProducts: ['name'], softwareContracts: ['reference'],
	projectMembers: ['lastName', 'employeeCode'], projectMemberCandidates: ['lastName', 'employeeCode'],
	ticketChildren: ['number', 'title'], ldapGroups: ['name'], ldapServiceAccounts: ['name']
};
export type Screen = keyof typeof identifiers;
export const minColumnWidth = 64;
export const maxColumnWidth = 2000;
export type Layout = {
	columns: string[];
	order: string[];
	widths: Record<string, number>;
	pinned: string | null;
};
type Preferences = Layout & {
	schemaVersion: number;
	revision: number;
	screen: Screen;
	employeeId: number;
	availableColumns: string[];
	customColumns?: {key: string; label: {ja: string; en: string}}[];
};
export const editable = (screen: Screen, user: SessionUser) =>
	!(screen.startsWith('project') || screen === 'ticketChildren') || canOperate(user, 'projects.preferences.update');

export function viewerSignature(user: SessionUser) {
	const scopes = user.operationScopes ?? user.capabilities.operationScopes ?? {};
	return JSON.stringify([user.id, user.branchId, Object.entries(scopes).sort()]);
}

function endpoint(screen: Screen, targetId?: number) {
	const settings = '/v1/personal-settings/';
	if (screen === 'projects') return settings + 'project-columns';
	if (screen === 'projectTickets') return settings + 'project-ticket-columns';
	const path = settings + 'list-preferences/' + screen;
	if (screen === 'teamMembers') return path + '?teamId=' + targetId;
	if (['projectMembers', 'projectMemberCandidates', 'ticketChildren'].includes(screen)) return path + '?projectId=' + targetId;
	return path;
}

export function defaultLayout(screen: Screen, available: string[]): Layout {
	const columns = screen === 'projectTickets' ? defaultTicketColumns.filter(key => available.includes(key)) : [...available];
	return {columns, order: [...columns, ...available.filter(key => !columns.includes(key))], widths: {}, pinned: null};
}

// Keep the unchanged, hidden suffix implicit for large custom-field catalogues.
function requestBody(current: Preferences, layout: Layout) {
	const {schemaVersion, revision, availableColumns} = current;
	const payload = {...layout, schemaVersion, revision};
	const json = JSON.stringify(payload);
	if (new TextEncoder().encode(json).length <= 65536) return json;
	const selected = new Set(layout.columns);
	const positions = new Map(availableColumns.map((key, i) => [key, i]));
	let end = layout.order.length;
	let last = availableColumns.length;
	while (end > 0) {
		const key = layout.order[end - 1];
		const position = positions.get(key);
		if (selected.has(key) || position === undefined || position >= last) break;
		last = position;
		end--;
	}
	return JSON.stringify({...payload, order: layout.order.slice(0, end)});
}

// Each mounted list owns one request stream. A new owner, scope or target
// discards the entire stream, including a pending save and its modal draft.
export class ListPreferences {
	data = $state.raw<Preferences | null>(null);
	issue = $state<'' | 'load' | 'access' | 'conflict' | 'save' | 'changed'>('');
	busy = $state(false);
	trigger = $state<HTMLElement | null>(null);
	widthDraft = $state.raw<Layout['widths'] | null>(null);
	private request?: AbortController;
	private readonly url: string;
	private readonly viewer: string;

	constructor(readonly screen: Screen, private user: SessionUser, targetId: number | undefined, private clearRows: () => void) {
		this.url = endpoint(screen, targetId);
		this.viewer = viewerSignature(user);
	}

	cancel() {
		this.request?.abort();
		this.request = undefined;
		this.busy = false;
	}

	revoke(issue: 'access' | 'load' = 'access') {
		this.cancel();
		this.data = null;
		this.widthDraft = null;
		this.issue = issue;
		this.trigger = null;
		this.clearRows();
	}

	async confirmViewer(signal: AbortSignal) {
		const viewer = await readSessionUser((url, options) => fetch(url, {...options, signal}));
		if (signal.aborted) return false;
		if (viewer && viewerSignature(viewer) === this.viewer) return true;
		this.revoke();
		return false;
	}

	async loadOrSave(draft?: Layout, recheck = false) {
		const previous = this.data;
		if (this.busy || (draft && (!previous || this.issue || !editable(this.screen, this.user)))) return;
		this.busy = true;
		const request = new AbortController();
		this.request = request;
		const {signal} = request;
		try {
			if (recheck && !await this.confirmViewer(signal)) return;
			const response = await fetch(this.url, {
				signal, cache: 'no-store',
				...(draft && previous ? {
					method: 'PUT', headers: {'content-type': 'application/json', 'x-settings-owner': String(this.user.id)},
					body: requestBody(previous, draft)
				} : {})
			});
			const result = await response.json().catch(() => null);
			if (signal.aborted) return;
			if (response.status === 409 && result?.error?.code === 'REVISION_CONFLICT' && draft) {
				this.issue = 'conflict';
				return;
			}
			if ([401, 403, 404, 409].includes(response.status)) return this.revoke();
			if (draft && response.status === 422) {
				this.revoke('load');
				await this.loadOrSave();
				if (this.data) this.issue = 'changed';
				return;
			}
			const next: Preferences = result?.data;
			if (!response.ok || !next) throw Error();
			if (next.employeeId !== this.user.id || next.screen !== this.screen) return this.revoke();
			const version = this.screen === 'projects' ? 2 : this.screen === 'projectTickets' ? 3 : 1;
			if (next.schemaVersion !== version || !Array.isArray(next.availableColumns) ||
				!Array.isArray(next.order) || !next.columns.some(key => identifiers[this.screen].includes(key))) throw Error();
			const changed = previous && JSON.stringify([next.availableColumns, next.customColumns]) !==
				JSON.stringify([previous.availableColumns, previous.customColumns]);
			if (recheck && previous && !changed) {
				if ((this.trigger || this.widthDraft) && previous.revision !== next.revision) this.issue = 'conflict';
				if (this.trigger || this.widthDraft || previous.revision === next.revision) return;
			}
			if (changed) this.clearRows();
			this.data = next;
			this.widthDraft = null;
			this.issue = changed && !draft ? 'changed' : '';
			this.trigger = null;
		} catch {
			if (signal.aborted) return;
			if (draft) this.issue = 'save';
			else this.revoke('load');
		} finally {
			if (this.request === request) this.cancel();
		}
	}
}
