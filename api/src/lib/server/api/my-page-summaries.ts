import { DateTime } from 'luxon';
import { Prisma } from '#lib/server/generated/prisma/client.js';
import type { AuthenticatedUser as Actor } from '../auth/types';
import { hasPermissionOperation, hasScopedPermissionOperation } from '../auth/permissions';
import { workflowVisibility } from '../workflow/search';
import { projectVisibility } from '../projects/service';
import { ticketCodeExpression } from '../projects/codes';
import { unreadSummary } from '../notifications/unread-summary';
import { recentScreens } from './favorites';
import { assetBranchWhere, requiredBranchScope } from './branch-access';
import { assetSummaryDate, unassignedAssetWhere } from './it-asset-summary';

type Tx = Prisma.TransactionClient;
const localDay = (actor: Actor, now: Date) => DateTime.fromJSDate(now, { zone: actor.timeZone }).startOf('day');

async function today(tx: Tx, actor: Actor, now: Date) {
	const day = localDay(actor, now);
	const where: Prisma.ScheduleOccurrenceWhereInput = {
		deletedAt: null, canceledAt: null, event: { deletedAt: null },
		startsAt: { lt: day.plus({ days: 1 }).startOf('day').toJSDate() }, endsAt: { gt: day.toJSDate() },
		OR: [{ event: { organizerId: actor.id } }, { participants: { some: { employeeId: actor.id, deletedAt: null } } }]
	};
	const total = await tx.scheduleOccurrence.count({ where });
	const rows = await tx.scheduleOccurrence.findMany({
		where, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 3,
		select: {
			occurrenceKey: true, title: true, startsAt: true, endsAt: true, allDay: true,
			_count: { select: { participants: { where: { deletedAt: null } } } },
			reservations: {
				where: { deletedAt: null, releasedAt: null, resource: { kind: 'room', deletedAt: null, room: { deletedAt: null } } },
				orderBy: { id: 'asc' }, select: { resource: { select: { room: { select: { name: true } } } } }
			}
		}
	});
	return { date: day.toISODate(), total, items: rows.map(({ _count, reservations, ...item }) => ({
		...item, meeting: _count.participants > 0, rooms: reservations.flatMap(r => r.resource.room ? [r.resource.room.name] : [])
	})) };
}

async function approvals(tx: Tx, actor: Actor) {
	type Approval = { total: number; requestKey: string; title: string; updatedAt: Date };
	const rows = await tx.$queryRaw<Approval[]>`
		SELECT count(*) OVER ()::int AS total, workflow.request_key AS "requestKey", workflow.title, workflow.updated_at AS "updatedAt"
		FROM workflow_requests workflow
		JOIN workflow_steps step ON step.request_id = workflow.id AND step.attempt = workflow.attempt
			AND step.position = workflow.current_step AND step.deleted_at IS NULL
		WHERE workflow.deleted_at IS NULL AND workflow.status = 'pending' AND workflow.applicant_id <> ${actor.id}
			AND step.employee_id = ${actor.id} AND step.status = 'pending' AND ${workflowVisibility(actor)}
		ORDER BY workflow.updated_at, workflow.id LIMIT 3`;
	return { total: rows[0]?.total ?? 0, items: rows.map(({ total, ...item }) => item) };
}

async function tickets(tx: Tx, actor: Actor, now: Date) {
	const day = localDay(actor, now);
	const date = day.toISODate(), weekEnd = day.plus({ days: 7 - day.weekday }).toISODate();
	type Ticket = { code: string; title: string; dueDate: string };
	type Group = 'overdue' | 'today' | 'thisWeek';
	const rows = await tx.$queryRaw<Array<Ticket & { bucket: Group; total: number }>>`
		WITH eligible AS (
			SELECT t.id, ${Prisma.raw(ticketCodeExpression)} AS code, t.title, t.due_on,
				CASE WHEN t.due_on < ${date}::date THEN 'overdue' WHEN t.due_on = ${date}::date THEN 'today' ELSE 'thisWeek' END AS bucket
			FROM project_tickets t JOIN projects p ON p.id=t.project_id
			JOIN project_ticket_types ty ON ty.id=t.type_id AND ty.project_id=p.id AND ty.deleted_at IS NULL
			JOIN project_ticket_statuses s ON s.id=t.status_id AND s.project_id=p.id AND s.deleted_at IS NULL
			WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND ${projectVisibility(actor)}
				AND t.assignee_id=${actor.id} AND t.due_on <= ${weekEnd}::date AND s.category NOT IN ('done','cancelled')
		), ranked AS (
			SELECT *, count(*) OVER (PARTITION BY bucket)::int AS total,
				row_number() OVER (PARTITION BY bucket ORDER BY due_on,id) AS rank FROM eligible
		)
		SELECT bucket,total,code,title,due_on::text AS "dueDate" FROM ranked WHERE rank <= 3 ORDER BY bucket,rank`;
	const group = (bucket: Group) => {
		const selected = rows.filter(row => row.bucket === bucket);
		return { total: selected[0]?.total ?? 0, items: selected.map(({ code, title, dueDate }) => ({ code, title, dueDate })) };
	};
	return { date, weekEnd, overdue: group('overdue'), today: group('today'), thisWeek: group('thisWeek') };
}

async function recent(tx: Tx, actor: Actor) {
	const row = await tx.employeeSettings.findFirst({
		where: { employeeId: actor.id, deletedAt: null }, select: { navigationPreferences: true }
	});
	return { recent: recentScreens(actor, row?.navigationPreferences ?? null) };
}

async function dueItems<T>(tx: Tx, date: string, days: number, query: Prisma.Sql) {
	const rows = await tx.$queryRaw<Array<T & { dueDate: string; overdue: number; upcoming: number }>>`
		WITH eligible AS (${query})
		SELECT eligible.*, count(*) FILTER (WHERE due < ${date}::date) OVER ()::int AS overdue,
			count(*) FILTER (WHERE due >= ${date}::date) OVER ()::int AS upcoming, due::text AS "dueDate"
		FROM eligible WHERE due <= ${date}::date + ${days}::int ORDER BY due, id LIMIT 3`;
	return { date, overdue: rows[0]?.overdue ?? 0, upcoming: rows[0]?.upcoming ?? 0, rows };
}

async function assets(tx: Tx, actor: Actor, now: Date) {
	const jst = assetSummaryDate(now), date = jst.toISOString().slice(0, 10);
	const result: Record<string, unknown> = {};
	if (hasPermissionOperation(actor, 'books.read')) {
		const { rows, ...counts } = await dueItems<{ copyCode: string; title: string }>(tx, date, 7, Prisma.sql`
			SELECT l.id,l.due_on AS due,c.copy_code AS "copyCode",b.name AS title
			FROM book_loans l JOIN book_copies c ON c.id=l.copy_id AND c.deleted_at IS NULL
			JOIN book_titles b ON b.id=c.title_id AND b.deleted_at IS NULL
			WHERE l.employee_id=${actor.id} AND l.deleted_at IS NULL AND l.returned_on IS NULL`);
		result.books = { ...counts, items: rows.map(({ copyCode, title, dueDate }) => ({ copyCode, title, dueDate })) };
	}
	if (hasPermissionOperation(actor, 'software.read')) {
		const { rows, ...counts } = await dueItems<{ id: number; productName: string }>(tx, now.toISOString().slice(0, 10), 30, Prisma.sql`
			SELECT c.id,COALESCE(c.renews_on,c.ends_on) AS due,p.name AS "productName"
			FROM software_contracts c JOIN software_products p ON p.id=c.product_id AND p.deleted_at IS NULL
			WHERE c.deleted_at IS NULL`);
		result.contracts = { ...counts, items: rows.map(({ id, productName, dueDate }) => ({ contractId: id, productName, dueDate })) };
	}
	if (hasScopedPermissionOperation(actor, 'assets.read', actor.branchId)) {
		const branchId = requiredBranchScope(actor, 'assets.read');
		result.assignments = { date, unassigned: await tx.itAsset.count({
			where: { AND: [unassignedAssetWhere(jst), assetBranchWhere(branchId)] }
		}) };
	}
	return result;
}

export const summaries = { today, approvals, tickets, recent, assets, unread: unreadSummary };
