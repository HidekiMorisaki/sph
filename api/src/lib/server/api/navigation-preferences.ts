import { throwApiError } from './response';
import type { SearchTarget } from './search-registry';

// Only fixed screens can be recorded in recent history. The value, if any,
// identifies the one kind of saved filter that the destination can apply.
const targets = {
	myPage: null, settings: null, financialTrends: null,
	employees: 'employees', employeeAnalytics: null, itAssets: 'assets', assetOverview: null,
	schedule: null, workCalendars: null, workflows: 'workflows',
	teams: 'teams', skills: 'skills', clients: 'clients', engagements: 'engagements',
	softwareLicenses: null, books: 'books', projects: 'projects',
	projectTickets: 'projectTickets', projectTicketPanel: 'projectTickets', projectGantt: 'projectTickets',
	systemInformation: null, systemSettings: null, widgets: null
} as const satisfies Record<string, SearchTarget | null>;

const projectTargets = {
	overview: null, tickets: 'projectTickets', 'ticket-panel': 'projectTickets', gantt: 'projectTickets',
	evm: null, history: null, members: 'projectMembers', settings: null
} as const satisfies Record<string, SearchTarget | null>;

export type FixedScreen = keyof typeof targets;
export type Favorite = { screenId: FixedScreen; filterId?: number } | {
	screenId: 'project';
	projectId: number;
	view: keyof typeof projectTargets;
	filterId?: number;
	memberView?: 'members' | 'candidates';
};
export type NavigationChange =
	| { op: 'add' | 'remove'; revision: number; favorite: Favorite }
	| { op: 'visit'; historyGeneration: number; screenId: FixedScreen }
	| { op: 'clear'; historyGeneration: number };

type Preferences = {
	schemaVersion: 1;
	revision: number;
	historyGeneration: number;
	favorites: Favorite[];
	recent: FixedScreen[];
};

export function filterTarget(ref: Favorite) {
	return ref.screenId === 'project' ? projectTargets[ref.view] : targets[ref.screenId];
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function only(value: Record<string, unknown>, ...keys: string[]) {
	return Object.keys(value).every(key => keys.includes(key));
}
function counter(n: unknown): n is number {
	return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}
function id(n: unknown): n is number {
	return counter(n) && n > 0 && n <= 2147483647;
}
function screen(value: unknown): value is FixedScreen {
	return typeof value === 'string' && Object.hasOwn(targets, value);
}
function validFavorite(ref: unknown): ref is Favorite {
	if (!record(ref)) return false;
	const { screenId, projectId, view, memberView, filterId } = ref;
	if ('filterId' in ref && !id(filterId)) return false;
	if (screenId !== 'project') {
		return screen(screenId) && only(ref, 'screenId', 'filterId') && (!filterId || !!targets[screenId]);
	}
	if (!id(projectId) || typeof view !== 'string' || !Object.hasOwn(projectTargets, view)) return false;
	if (filterId && !projectTargets[view as keyof typeof projectTargets]) return false;
	if (filterId && view === 'members') {
		return only(ref, 'screenId', 'projectId', 'view', 'filterId', 'memberView')
			&& (memberView === 'members' || memberView === 'candidates');
	}
	return only(ref, 'screenId', 'projectId', 'view', 'filterId');
}

export function requestedChange(body: Record<string, unknown>): NavigationChange {
	const { op, revision, favorite, historyGeneration, screenId } = body;
	if (op === 'visit' && counter(historyGeneration) && only(body, 'op', 'historyGeneration', 'screenId')) {
		if (screen(screenId)) return { op, historyGeneration, screenId };
		if (typeof screenId === 'string') throwApiError(404, 'NOT_FOUND', 'Not found.');
	}
	if (op === 'clear' && counter(historyGeneration) && only(body, 'op', 'historyGeneration')) {
		return { op, historyGeneration };
	}
	if ((op === 'add' || op === 'remove') && counter(revision) && only(body, 'op', 'revision', 'favorite')) {
		if (validFavorite(favorite)) return { op, revision, favorite };
		if (record(favorite) && typeof favorite.screenId === 'string'
			&& favorite.screenId !== 'project' && !screen(favorite.screenId)) {
			throwApiError(404, 'NOT_FOUND', 'Not found.');
		}
	}
	return throwApiError(422, 'INVALID_NAVIGATION', 'Check the navigation preferences.');
}

function conflict(): never {
	return throwApiError(409, 'NAVIGATION_CONFLICT', 'Reload the navigation preferences and retry.');
}

export function navigationPreferences(value: unknown): Preferences {
	if (value === null) return { schemaVersion: 1, revision: 0, historyGeneration: 0, favorites: [], recent: [] };
	if (!record(value) || value.schemaVersion !== 1 ||
		!only(value, 'schemaVersion', 'revision', 'historyGeneration', 'favorites', 'recent')) return conflict();
	const { revision, historyGeneration, favorites, recent } = value;
	if (!counter(revision) || !counter(historyGeneration) || !Array.isArray(favorites)
		|| !Array.isArray(recent)) return conflict();
	return { schemaVersion: 1, revision, historyGeneration,
		favorites: favorites.filter(validFavorite), recent: [...new Set(recent.filter(screen))].slice(0, 10) };
}

function sameFavorite(a: Favorite, b: Favorite) {
	if (a.screenId !== b.screenId || a.filterId !== b.filterId) return false;
	return a.screenId !== 'project' || (b.screenId === 'project' && a.projectId === b.projectId
		&& a.view === b.view && a.memberView === b.memberView);
}

// Call after authorization and under the shared settings row lock.
export function applyChange(current: Preferences, change: NavigationChange): Preferences {
	if ('historyGeneration' in change) {
		if (change.historyGeneration !== current.historyGeneration) return conflict();
		if (change.op === 'clear') {
			if (!counter(current.historyGeneration + 1)) return conflict();
			return { ...current, historyGeneration: current.historyGeneration + 1, recent: [] };
		}
		const recent = [change.screenId, ...current.recent.filter(item => item !== change.screenId)].slice(0, 10);
		return { ...current, recent };
	}
	if (change.revision !== current.revision) return conflict();
	const favorites = current.favorites.filter(item => !sameFavorite(item, change.favorite));
	const exists = favorites.length !== current.favorites.length;
	if (exists === (change.op === 'add')) return current;
	if (!counter(current.revision + 1)) return conflict();
	if (change.op === 'add') favorites.unshift(change.favorite);
	return { ...current, revision: current.revision + 1, favorites };
}
