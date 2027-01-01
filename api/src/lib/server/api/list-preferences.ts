import { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '../prisma';
import { access, projectVisibility } from '../projects/service';
import { hasOwnBranchPermissionOperation, hasPermissionOperation } from '../auth/permissions';
import type { AuthenticatedUser } from '../auth/types';
import { requireAuthenticatedApi, requireOperationApi, requireSystemAdminApi, writeAuditLog } from './admin';
import { requireScopedOperationApi } from './branch-access';
import { catalogue, generalScreen, isObject, submittedLayout, storedLayout, type Screen } from './list-columns';
import { searchBody } from './search-conditions';
import { lockSettings } from './settings-row';
import { failure, success, throwApiError } from './response';

type Tx = Prisma.TransactionClient;
type SettingsEvent = { request: Request; locals: App.Locals; params: Record<string, string | undefined> };
type DedicatedScreen = 'projects' | 'projectTickets';
const guards: Record<Screen, string> = {
	employees: 'employees.read', assets: 'assets.read', books: 'books.read', workflows: 'workflows.read',
	teams: 'teams.read', teamMembers: 'teams.read', skills: 'skills.read', clients: 'clients.read', engagements: 'engagements.read',
	projects: 'projects.read', projectTickets: 'projects.read', projectMembers: 'projects.read',
	projectMemberCandidates: 'projects.read', ticketChildren: 'projects.read',
	softwareProducts: 'software.read', softwareContracts: 'software.read',
	ldapGroups: 'system.ldap.read', ldapServiceAccounts: 'system.ldap.read'
};

function authorize(actor: AuthenticatedUser, screen: Screen, write: boolean, query: URLSearchParams) {
	const permission = guards[screen];
	if (screen === 'employees' || screen === 'assets') requireScopedOperationApi(actor, permission);
	else requireOperationApi(actor, permission);
	if (permission === 'system.ldap.read') requireSystemAdminApi(actor);
	if (permission === 'projects.read' && write) requireOperationApi(actor, 'projects.preferences.update');
	if (screen === 'projectMemberCandidates') requireOperationApi(actor, 'projects.members.manage');
	if (screen === 'teamMembers') requireScopedOperationApi(actor, 'employees.read');
	const context = screen === 'teamMembers' ? 'teamId'
		: ['projectMembers', 'projectMemberCandidates', 'ticketChildren'].includes(screen) ? 'projectId' : null;
	if (!context && !query.size) return null;
	const raw = context && query.get(context);
	if (!raw || query.size !== 1 || !/^[1-9]\d*$/.test(raw) || Number(raw) > 2147483647) {
		return throwApiError(422, 'INVALID_CONTEXT', 'Check the list context.');
	}
	return Number(raw);
}

async function checkContext(tx: Tx, actor: AuthenticatedUser, screen: Screen, id: number | null) {
	if (id === null) return;
	if (screen === 'teamMembers') {
		const team = await tx.team.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
		if (!team) throwApiError(404, 'NOT_FOUND', 'Team not found.');
		return;
	}
	const candidates = screen === 'projectMemberCandidates';
	const { p } = await access(tx, actor, id, candidates, candidates);
	if (candidates && p.status === 'archived') throwApiError(409, 'PROJECT_ARCHIVED', 'Archived projects are read only.');
}

// Resolve labels only for active fields in visible projects, never from saved IDs.
async function ticketFields(tx: Tx, actor: AuthenticatedUser) {
	const rows = await tx.$queryRaw<{ id: number; name: string; project: string; projectId: number; exceptional: boolean }[]>(Prisma.sql`
		SELECT f.id, f.name, p.name AS project, p.id AS "projectId",
			p.visibility='private' AND NOT EXISTS (
				SELECT 1 FROM project_members m WHERE m.project_id=p.id AND m.employee_id=${actor.id} AND m.deleted_at IS NULL
			) AS exceptional
		FROM projects p JOIN project_custom_fields f ON f.project_id=p.id
		WHERE p.deleted_at IS NULL AND ${projectVisibility(actor)} AND f.deleted_at IS NULL AND f.enabled
		ORDER BY f.position, f.id`);
	for (const id of new Set(rows.filter(row => row.exceptional).map(row => row.projectId))) {
		await writeAuditLog(tx, actor.id, 'project.admin_read', 'projects', id);
	}
	return rows.map(row => ({ key: 'custom.' + row.id, label: { ja: row.project + '／' + row.name, en: row.project + ' / ' + row.name } }));
}

export async function listPreferences({ request, locals, params }: SettingsEvent, dedicated?: DedicatedScreen) {
	const actor = requireAuthenticatedApi(locals.user);
	const screen = dedicated ?? generalScreen(params.screen ?? '');
	const write = request.method === 'PUT';
	const context = authorize(actor, screen, write, new URL(request.url).searchParams);
	if (write && request.headers.get('x-settings-owner') !== String(actor.id)) {
		return failure(409, 'SETTINGS_OWNER_CHANGED', 'The signed-in employee has changed.');
	}
	const body = write ? await searchBody(request, { drainOnOverflow: true }) : null;
	const excluded: string[] = [];
	if (screen === 'employees' && !hasPermissionOperation(actor, 'teams.read')) excluded.push('teams');
	if (screen === 'teams' && !hasPermissionOperation(actor, 'employees.read') && !hasOwnBranchPermissionOperation(actor, 'employees.read')) excluded.push('memberCount');

	return getPrisma().$transaction(async tx => {
		if (body) await lockSettings(tx, actor.id);
		await checkContext(tx, actor, screen, context);
		const customColumns = screen === 'projectTickets' ? await ticketFields(tx, actor) : undefined;
		const options = catalogue(screen, excluded, customColumns?.map(field => field.key) ?? []);
		const submitted = body && submittedLayout(options, body);
		const settings = await tx.employeeSettings.findFirst({
			where: { employeeId: actor.id, deletedAt: null },
			select: { projectColumns: screen === 'projects', projectTicketColumns: screen === 'projectTickets', listPreferences: !dedicated }
		});
		const lists = isObject(settings?.listPreferences) ? settings.listPreferences : {};
		const raw = screen === 'projects' ? settings?.projectColumns : screen === 'projectTickets' ? settings?.projectTicketColumns : lists[screen];
		let layout = storedLayout(options, raw);
		if (submitted) {
			const newer = isObject(raw) && typeof raw.schemaVersion === 'number' && raw.schemaVersion > options.schemaVersion;
			if (newer || layout.revision !== submitted.revision || submitted.revision === Number.MAX_SAFE_INTEGER) {
				throwApiError(409, 'REVISION_CONFLICT', 'The column preferences have changed. Reload the list.');
			}
			layout = { ...submitted, revision: submitted.revision + 1 };
			const update = screen === 'projects' ? { projectColumns: layout }
				: screen === 'projectTickets' ? { projectTicketColumns: layout }
				: { listPreferences: { ...lists, [screen]: layout } };
			const row = await tx.employeeSettings.update({
				where: { employeeId: actor.id },
				data: update, select: { id: true }
			});
			const audit = screen === 'projects' ? 'update_project_columns'
				: screen === 'projectTickets' ? 'update_project_ticket_columns' : 'update_list_preferences';
			await writeAuditLog(tx, actor.id, audit, 'employee_settings', row.id);
		}
		return success({ employeeId: actor.id, screen, ...layout, availableColumns: options.available, customColumns });
	});
}
