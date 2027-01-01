import { isHttpError } from '@sveltejs/kit';
import { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '../prisma';
import type { AuthenticatedUser } from '../auth/types';
import { hasPermissionOperation, hasScopedPermissionOperation } from '../auth/permissions';
import { administrator, projectVisibility } from '../projects/service';
import { requireAuthenticatedApi, writeAuditLog } from './admin';
import { applyChange, filterTarget, navigationPreferences, requestedChange, type Favorite, type FixedScreen } from './navigation-preferences';
import { savedReferenceValidator } from './search';
import { searchBody } from './search-conditions';
import { lockSettings } from './settings-row';
import { success, throwApiError } from './response';

type Tx = Prisma.TransactionClient;
type Actor = AuthenticatedUser;
type Project = { id: number; code: string; manager: boolean; archived: boolean; exceptional: boolean };
const guards: Record<FixedScreen, string | null> = {
	myPage: null, settings: null, financialTrends: null,
	employees: 'employees.read', employeeAnalytics: 'employees.read',
	itAssets: 'assets.read', assetOverview: 'assets.read', schedule: 'schedule.read',
	workCalendars: 'calendars.read', workflows: 'workflows.read', teams: 'teams.read',
	skills: 'skills.read', clients: 'clients.read', engagements: 'engagements.read',
	softwareLicenses: 'software.read', books: 'books.read', projects: 'projects.read',
	projectTickets: 'projects.read', projectTicketPanel: 'projects.read', projectGantt: 'projects.read',
	systemInformation: 'system.manage', systemSettings: 'system.manage', widgets: 'system.manage'
};

function visible(actor: Actor, screen: FixedScreen) {
	const operation = guards[screen];
	if (operation === null) return true;
	if (operation === 'employees.read' || operation === 'assets.read') {
		return hasScopedPermissionOperation(actor, operation, actor.branchId);
	}
	return hasPermissionOperation(actor, operation) && (screen !== 'widgets' ||
		(hasPermissionOperation(actor, 'widgets.read') && hasPermissionOperation(actor, 'widgets.drafts.read')));
}

export function recentScreens(actor: Actor, value: unknown) {
	return navigationPreferences(value).recent.filter(id => visible(actor, id));
}

function permitted(actor: Actor, ref: Favorite) {
	if (!visible(actor, ref.screenId === 'project' ? 'projects' : ref.screenId)) return false;
	if (ref.filterId && !hasPermissionOperation(actor, 'search_filters.read')) return false;
	if (ref.screenId !== 'project') return true;
	if (ref.view === 'evm') return hasPermissionOperation(actor, 'projects.financial.read');
	if (ref.view === 'settings') {
		return ['projects.update', 'projects.settings.manage', 'projects.delete'].some(op => hasPermissionOperation(actor, op));
	}
	return ref.memberView !== 'candidates' || hasPermissionOperation(actor, 'projects.members.manage');
}

async function visibleProjects(tx: Tx, actor: Actor, refs: Favorite[]) {
	const ids = [...new Set(refs.flatMap(ref => ref.screenId === 'project' ? [ref.projectId] : []))];
	const rows = !ids.length ? [] : await tx.$queryRaw<Project[]>(Prisma.sql`
		SELECT p.id, p.code, p.status='archived' AS archived,
			(${administrator(actor)} OR COALESCE(m.role='manager', false)) AS manager,
			(p.visibility='private' AND m.id IS NULL) AS exceptional
		FROM projects p
		LEFT JOIN project_members m ON m.project_id=p.id AND m.employee_id=${actor.id} AND m.deleted_at IS NULL
		WHERE p.id IN (${Prisma.join(ids)}) AND p.deleted_at IS NULL AND ${projectVisibility(actor)}`);
	return new Map(rows.map(row => [row.id, row]));
}

async function resolveFavorites(tx: Tx, actor: Actor, refs: Favorite[]) {
	const projects = await visibleProjects(tx, actor, refs);
	const eligible = refs.filter(ref => {
		if (ref.screenId !== 'project') return true;
		const project = projects.get(ref.projectId);
		if (!project) return false;
		if (ref.memberView === 'candidates') return project.manager && !project.archived;
		return ref.view !== 'settings' || project.manager;
	});
	const ids = [...new Set(eligible.flatMap(ref => ref.filterId ? [ref.filterId] : []))];
	const rows = !ids.length ? [] : await tx.savedSearchFilter.findMany({
		where: { id: { in: ids }, ownerEmployeeId: actor.id, deletedAt: null, schemaVersion: 1 },
		select: { id: true, target: true, name: true, definition: true }
	});
	const filters = new Map(rows.map(row => [row.id, row]));
	const validate = savedReferenceValidator(tx, actor);
	const checked = new Set<number>();
	const exceptional = new Set<number>();
	const result = [];
	for (const ref of eligible) {
		const project = ref.screenId === 'project' ? projects.get(ref.projectId) : undefined;
		const filter = ref.filterId ? filters.get(ref.filterId) : undefined;
		if (ref.filterId) {
			const target = filterTarget(ref);
			if (!target || !filter || filter.target !== target) continue;
			if (!checked.has(filter.id)) {
				try {
					await validate(target, filter.definition);
				} catch (error) {
					if (!isHttpError(error) || ![403, 404, 422].includes(error.status)) throw error;
					filters.delete(filter.id);
					continue;
				}
				checked.add(filter.id);
			}
		}
		if (project?.exceptional) exceptional.add(project.id);
		result.push({ ...ref, ...(filter && { filterName: filter.name }), ...(project && { projectCode: project.code }) });
	}
	for (const id of exceptional) await writeAuditLog(tx, actor.id, 'project.admin_read', 'projects', id);
	return result;
}

export async function favorites({ request, locals }: { request: Request; locals: App.Locals }) {
	const actor = requireAuthenticatedApi(locals.user);
	if (!locals.session) throwApiError(403, 'SESSION_REQUIRED', 'A session is required.');
	const write = request.method === 'PATCH';
	if (new URL(request.url).searchParams.size || (!write && request.body)) {
		throwApiError(422, 'INVALID_NAVIGATION', 'Check the navigation preferences.');
	}
	if (write && request.headers.get('x-settings-owner') !== String(actor.id)) {
		throwApiError(409, 'SETTINGS_OWNER_CHANGED', 'The signed-in employee has changed.');
	}
	if (write && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
		throwApiError(422, 'INVALID_NAVIGATION', 'Expected a JSON request.');
	}
	const change = write ? requestedChange(await searchBody(request, { drainOnOverflow: true })) : null;
	if (change && ('favorite' in change ? !permitted(actor, change.favorite) :
		change.op === 'visit' && !visible(actor, change.screenId))) {
		throwApiError(403, 'PERMISSION_REQUIRED', 'Permission is required.');
	}
	return getPrisma().$transaction(async tx => {
		if (change) await lockSettings(tx, actor.id);
		const row = await tx.employeeSettings.findFirst({
			where: { employeeId: actor.id, deletedAt: null }, select: { navigationPreferences: true }
		});
		const current = navigationPreferences(row?.navigationPreferences ?? null);
		if (!change) {
			const allowed = current.favorites.filter(ref => permitted(actor, ref));
			const favorites = await resolveFavorites(tx, actor, allowed);
			return success({ employeeId: actor.id, ...current, favorites, recent: current.recent.filter(id => visible(actor, id)) });
		}
		if ('favorite' in change && !(await resolveFavorites(tx, actor, [change.favorite])).length) {
			throwApiError(404, 'NOT_FOUND', 'Not found.');
		}
		const next = applyChange(current, change);
		const saved = await tx.employeeSettings.update({
			where: { employeeId: actor.id }, data: { navigationPreferences: next }, select: { id: true }
		});
		if (change.op !== 'visit') {
			const action = change.op === 'clear' ? 'clear_recent' : change.op + '_favorite';
			await writeAuditLog(tx, actor.id, action, 'employee_settings', saved.id);
		}
		const { revision, historyGeneration, schemaVersion, recent } = next;
		return success({ employeeId: actor.id, schemaVersion, revision, historyGeneration, recent: recent.filter(id => visible(actor, id)) });
	}, write ? {} : { isolationLevel: 'RepeatableRead' });
}
