import type { RequestHandler } from './$types';
import { requireAuthenticatedApi, writeAuditLog } from '#lib/server/api/admin.js';
import { parseAnalyticsSelection } from '#lib/server/api/analytics-selection.js';
import { employeeReferenceDate } from '#lib/server/api/employee-derived.js';
import { failure, success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
import { lockSettings } from '#lib/server/api/settings-row.js';

const today = () => employeeReferenceDate().toISOString().slice(0, 10);

export const GET: RequestHandler = async ({ locals, setHeaders }) => {
	const actor = requireAuthenticatedApi(locals.user);
	const settings = await getPrisma().employeeSettings.findFirst({
		where: { employeeId: actor.id, deletedAt: null }, select: { analyticsSelection: true }
	});
	const date = today();
	let selection = null;
	if (settings?.analyticsSelection) {
		try { selection = parseAnalyticsSelection(settings.analyticsSelection, date); }
		catch { /* Invalid or obsolete selections use the initial defaults. */ }
	}
	setHeaders({ 'cache-control': 'private, no-store' });
	return success({ employeeId: actor.id, today: date, selection });
};

export const PATCH: RequestHandler = async ({ request, locals, setHeaders }) => {
	const actor = requireAuthenticatedApi(locals.user);
	// A queued save from a previous login must never be applied to a newly signed-in employee.
	if (request.headers.get('x-settings-owner') !== String(actor.id)) return failure(409, 'SETTINGS_OWNER_CHANGED', 'The signed-in employee has changed.');
	const selection = parseAnalyticsSelection(await request.json().catch(() => null), today());
	await getPrisma().$transaction(async (tx) => {
		await lockSettings(tx, actor.id);
		const item = await tx.employeeSettings.update({
			where: { employeeId: actor.id },
			data: { analyticsSelection: selection }, select: { id: true }
		});
		await writeAuditLog(tx, actor.id, 'update_employee_analysis_settings', 'employee_settings', item.id);
	});
	setHeaders({ 'cache-control': 'private, no-store' });
	return success({ selection });
};
