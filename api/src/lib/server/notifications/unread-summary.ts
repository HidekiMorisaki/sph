import { Prisma } from '#lib/server/generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/types';
import { workflowVisibility } from '../workflow/search';
import { projectVisibility } from '../projects/service';
import { resolvers } from './index';

// Qualify every recipient before counting, then use the existing internal link
// resolvers for the excerpt in the same snapshot. Resolution failures fail the card.
export async function unreadSummary(tx: Prisma.TransactionClient, actor: AuthenticatedUser) {
	type Target = keyof typeof resolvers;
	type Row = { id: number; type: string; createdAt: Date; target: Target; key: string; total: number };
	const visible: Record<Target, Prisma.Sql> = {
		'project-ticket': Prisma.sql`EXISTS (
			SELECT 1 FROM project_tickets t JOIN projects p ON p.id=t.project_id
			WHERE t.id::text=n.target_key AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND ${projectVisibility(actor)})`,
		'workflow-action': Prisma.sql`EXISTS (
			SELECT 1 FROM workflow_actions action JOIN workflow_requests workflow ON workflow.id=action.request_id
			WHERE action.action_key::text=n.target_key AND action.deleted_at IS NULL AND workflow.deleted_at IS NULL
				AND ${workflowVisibility(actor)})`,
		'schedule-occurrence': Prisma.sql`EXISTS (
			SELECT 1 FROM schedule_occurrences o JOIN schedule_events e ON e.id=o.event_id
			WHERE o.occurrence_key::text=n.target_key AND o.deleted_at IS NULL AND e.deleted_at IS NULL
				AND (o.visibility='public' OR e.organizer_id=${actor.id} OR EXISTS (
					SELECT 1 FROM schedule_participants p WHERE p.occurrence_id=o.id AND p.employee_id=${actor.id} AND p.deleted_at IS NULL)))`
	};
	const permitted = (Object.keys(visible) as Target[]).filter(key => resolvers[key].canRead(actor)).map(key =>
		Prisma.sql`(n.target_type=${key} AND n.type IN (${Prisma.join(resolvers[key].types)}) AND ${visible[key]})`);
	if (!permitted.length) return { total: 0, items: [] };
	const rows = await tx.$queryRaw<Row[]>`
		SELECT r.id,n.type,n.created_at AS "createdAt",n.target_type AS target,n.target_key AS key,count(*) OVER ()::int AS total
		FROM notification_recipients r JOIN notification_events n ON n.id=r.notification_id
		WHERE r.employee_id=${actor.id} AND r.read_at IS NULL AND r.deleted_at IS NULL AND n.deleted_at IS NULL
			AND n.version=1 AND (${Prisma.join(permitted, ' OR ')})
		ORDER BY n.created_at DESC,r.id DESC LIMIT 3`;
	const items = [];
	for (const { id, type, createdAt, target, key } of rows) {
		const { available, title, href } = await resolvers[target].resolve(key, actor, tx);
		if (!available || title === null || !href) throw new Error('Notification target unavailable');
		items.push({ id, type, createdAt, title, href });
	}
	return { total: rows[0]?.total ?? 0, items };
}
