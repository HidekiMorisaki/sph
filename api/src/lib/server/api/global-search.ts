import { isHttpError } from '@sveltejs/kit';
import type { AuthenticatedUser } from '#lib/server/auth/types.js';
import { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import { ticketCodeExpression } from '../projects/codes';
import { projectVisibility } from '../projects/service';
import { writeAuditLog } from './admin';
import { employeeReferenceDate } from './employee-derived';
import type { ListQuery } from './query';
import { throwApiError } from './response';
import { searchActor } from './search';
import { operationScope } from './search-registry';
import { containsPattern } from './visible-list-search';

export const globalSearchTargets = ['employees', 'assets', 'books', 'projects', 'projectTickets'] as const;
type Target = typeof globalSearchTargets[number];
export type GlobalSearch = ListQuery<'code' | 'name'> & { keyword: string; targets: readonly Target[] };
type Row = {
	id: number;
	code: string;
	name: string;
	subtitle?: string | null;
	projectCode?: string;
	auditId?: number | null;
};

// Match only the projected fields. Ordinary list searches also inspect notes and other private fields.
function visibleRows(actor: AuthenticatedUser, target: Target): Prisma.Sql {
	switch (target) {
		case 'employees': {
			const branch = operationScope(actor, 'employees.read');
			const today = employeeReferenceDate().toISOString().slice(0, 10);
			const name = actor.displayLanguage === 'ja'
				? Prisma.sql`concat_ws(' ', e.last_name, e.middle_name, e.first_name)`
				: Prisma.sql`concat_ws(' ', e.first_name, e.middle_name, e.last_name)`;
			return Prisma.sql`SELECT e.id, e.employee_code AS code, ${name} AS name
				FROM employees e
				WHERE e.deleted_at IS NULL AND (e.retired_at IS NULL OR e.retired_at > CAST(${today} AS date))
				${branch === null ? Prisma.empty : Prisma.sql`AND e.branch_id = ${branch}`}`;
		}
		case 'assets': {
			const branch = operationScope(actor, 'assets.read');
			return Prisma.sql`SELECT a.id, a.asset_tag AS code, ty.name, a.model_number AS subtitle
				FROM it_assets a
				JOIN it_asset_types ty ON ty.id = a.type_id AND ty.deleted_at IS NULL
				JOIN storage location ON location.id = a.storage_id AND location.deleted_at IS NULL
				WHERE a.deleted_at IS NULL
				${branch === null ? Prisma.empty : Prisma.sql`AND location.branch_id = ${branch}`}`;
		}
		case 'books':
			return Prisma.sql`SELECT b.id, b.catalog_code AS code, b.name, concat_ws(' · ', b.author, b.isbn) AS subtitle
				FROM book_titles b WHERE b.deleted_at IS NULL`;
		case 'projects':
		case 'projectTickets': {
			// Under projectVisibility only administrators can see private projects without membership.
			const audit = Prisma.sql`CASE WHEN p.visibility = 'private' AND NOT EXISTS (
				SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.employee_id = ${actor.id}
				AND m.deleted_at IS NULL
			) THEN p.id END AS "auditId"`;
			const visible = Prisma.sql`p.deleted_at IS NULL AND ${projectVisibility(actor)}`;
			if (target === 'projects') {
				return Prisma.sql`SELECT p.id, p.code, p.name, ${audit} FROM projects p WHERE ${visible}`;
			}
			return Prisma.sql`SELECT t.id, ${Prisma.raw(ticketCodeExpression)} AS code, t.title AS name,
				p.name AS subtitle, p.code AS "projectCode", t.number, ${audit}
				FROM project_tickets t JOIN projects p ON p.id = t.project_id
				JOIN project_ticket_types ty ON ty.id = t.type_id AND ty.deleted_at IS NULL
				JOIN project_ticket_statuses s ON s.id = t.status_id AND s.deleted_at IS NULL
				WHERE t.deleted_at IS NULL AND ${visible}`;
		}
	}
}

function permittedSources(user: AuthenticatedUser, targets: readonly Target[]) {
	const sources: { target: Target; rows: Prisma.Sql }[] = [];
	for (const target of globalSearchTargets) {
		if (!targets.includes(target)) continue;
		try {
			const actor = searchActor(user, target);
			sources.push({ target, rows: visibleRows(actor, target) });
		} catch (error) {
			if (!isHttpError(error, 403)) throw error;
		}
	}
	if (!sources.length) throwApiError(403, 'PERMISSION_REQUIRED', 'Permission is required.');
	return sources;
}

export async function globalSearch(user: AuthenticatedUser, query: GlobalSearch) {
	const sources = permittedSources(user, query.targets);
	const { offset, limit } = query;
	const pattern = containsPattern(query.keyword);
	const direction = query.sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
	return getPrisma().$transaction(async (tx) => {
		const result = [];
		const auditIds = new Set<number>();
		for (const { target, rows } of sources) {
			const supplement = target === 'employees' || target === 'projects'
				? Prisma.empty : Prisma.sql`OR subtitle ILIKE ${pattern}`;
			const matching = Prisma.sql`FROM (${rows}) visible
				WHERE code ILIKE ${pattern} OR name ILIKE ${pattern} ${supplement}`;
			const order = query.sortBy === 'name' ? Prisma.sql`name ${direction}`
				: target === 'projectTickets' ? Prisma.sql`"projectCode" ${direction}, number ${direction}`
				: Prisma.sql`code ${direction}`;
			const [{ total }] = await tx.$queryRaw<{ total: number }[]>(
				Prisma.sql`SELECT count(*)::int AS total ${matching}`
			);
			const page = total <= offset ? [] : await tx.$queryRaw<Row[]>(
				Prisma.sql`SELECT * ${matching} ORDER BY ${order}, id ASC OFFSET ${offset} LIMIT ${limit}`
			);
			const items = page.map(({ id, code, name, subtitle, projectCode, auditId }) => {
				if (auditId != null) auditIds.add(auditId);
				return { id, code, name, ...(subtitle ? { subtitle } : {}), ...(projectCode ? { projectCode } : {}) };
			});
			result.push({ target, total, offset, limit, items });
		}
		for (const id of auditIds) await writeAuditLog(tx, user.id, 'project.admin_read', 'projects', id);
		return result;
	}, { isolationLevel: 'RepeatableRead', timeout: 30000 });
}
