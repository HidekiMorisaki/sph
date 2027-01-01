import * as projects from '../projects/project-columns';
import * as tickets from '../projects/ticket-columns';
import { throwApiError } from './response';

function definition(ids: string, identifiers: string) {
	return { ids: ids.split(' '), identifiers: identifiers.split(' ') };
}

const screens = {
	employees: definition('employee teams lengthOfService department group position employmentType branch roles', 'employee'),
	assets: definition('assetTag type manufacturer branch room storage user status', 'assetTag'),
	books: definition('cover name author copyCount rental', 'name'),
	projects: definition(projects.columnIds.join(' '), 'code name'),
	projectTickets: definition(tickets.columnIds.join(' '), 'ticket title'),
	workflows: definition('title applicant status updatedAt', 'title'),
	teams: definition('name description memberCount', 'name'),
	teamMembers: definition('employeeCode lastName branch', 'employeeCode lastName'),
	skills: definition('name category description', 'name'),
	clients: definition('name companyName contactName contactEmail', 'name'),
	engagements: definition('name clientName contractStartsOn contractEndsOn', 'name'),
	softwareProducts: definition('name manufacturer edition version', 'name'),
	softwareContracts: definition('product reference licenseType allocated remaining renewsOn status', 'reference'),
	projectMembers: definition('lastName employeeCode', 'lastName employeeCode'),
	projectMemberCandidates: definition('lastName employeeCode', 'lastName employeeCode'),
	ticketChildren: definition('number title statusId assigneeId', 'number title'),
	ldapGroups: definition('name description memberCount synchronizationPending', 'name'),
	ldapServiceAccounts: definition('name enabled searchBaseDn synchronizationPending', 'name')
};
export type Screen = keyof typeof screens;
export function generalScreen(screen: string): Screen {
	if (!Object.hasOwn(screens, screen) || screen === 'projects' || screen === 'projectTickets') {
		throwApiError(404, 'NOT_FOUND', 'Screen not found.');
	}
	return screen as Screen;
}

export function catalogue(screen: Screen, excluded: string[], customIds: string[]) {
	const { ids, identifiers } = screens[screen];
	const available = [...ids.filter(id => !excluded.includes(id)), ...customIds];
	const defaults = screen === 'projectTickets' ? tickets.defaultColumns : available;
	const schemaVersion = screen === 'projectTickets' ? 3 : screen === 'projects' ? 2 : 1;
	return { screen, identifiers, available, defaults, schemaVersion, customIds };
}
type Catalogue = ReturnType<typeof catalogue>;
type Layout = {
	schemaVersion: number;
	revision: number;
	columns: string[];
	order: string[];
	widths: Record<string, number>;
	pinned: string | null;
};

export function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validIds(value: unknown): value is string[] {
	return Array.isArray(value) && new Set(value).size === value.length && value.every(id => typeof id === 'string');
}
function validRevision(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
const fields = ['schemaVersion', 'revision', 'columns', 'order', 'widths', 'pinned'];
function normalize(c: Catalogue, value: unknown, stored: boolean): Layout | null {
	if (!isObject(value) || Object.keys(value).length !== fields.length || !fields.every(k => Object.hasOwn(value, k))) return null;
	const { schemaVersion, revision, columns, order, widths, pinned } = value;
	if (schemaVersion !== c.schemaVersion || !validRevision(revision) || !validIds(columns) || !validIds(order) || !isObject(widths)) return null;
	if (pinned !== null && (typeof pinned !== 'string' || pinned !== columns[0])) return null;
	const allowed = new Set(c.available);
	if (!stored && [...columns, ...order].some(id => !allowed.has(id))) return null;
	const visible = columns.filter(id => allowed.has(id));
	if (!visible.some(id => c.identifiers.includes(id)) || (c.screen === 'projectTickets' && visible.length > 1017)) return null;
	const complete = [...new Set([...order.filter(id => allowed.has(id)), ...c.available])];
	const selected = new Set(visible);
	if (complete.filter(id => selected.has(id)).some((id, index) => visible[index] !== id)) return null;
	const result: Layout = { schemaVersion, revision, columns: visible, order: complete, widths: {}, pinned: pinned === visible[0] ? pinned : null };
	for (const [id, width] of Object.entries(widths)) {
		if (stored && !allowed.has(id)) continue;
		if (!allowed.has(id) || typeof width !== 'number' || !Number.isInteger(width) || width < 64 || width > 2000) return null;
		result.widths[id] = width;
	}
	return result;
}

function initial(c: Catalogue, columns: string[]): Layout {
	return { schemaVersion: c.schemaVersion, revision: 0, columns, order: [...new Set([...columns, ...c.available])], widths: {}, pinned: null };
}

export function submittedLayout(c: Catalogue, body: Record<string, unknown>): Layout {
	const legacy = c.schemaVersion > 1 && Object.keys(body).length === 1 && validIds(body.columns);
	const result = normalize(c, legacy ? initial(c, body.columns as string[]) : body, false);
	if (!result) return throwApiError(422, 'INVALID_COLUMNS', 'Check the selected columns and layout.');
	return result;
}

export function storedLayout(c: Catalogue, value: unknown): Layout {
	const fallback = initial(c, c.defaults);
	if (isObject(value) && value.schemaVersion === c.schemaVersion) {
		if (validRevision(value.revision)) fallback.revision = value.revision;
		return normalize(c, value, true) ?? fallback;
	}
	if (!value || c.schemaVersion === 1) return fallback;
	try {
		const ids = c.screen === 'projects' ? projects.storedColumns(value) : tickets.storedColumns(value, c.customIds);
		return normalize(c, initial(c, ids), true) ?? fallback;
	} catch {
		return fallback;
	}
}
