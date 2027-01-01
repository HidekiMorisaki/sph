import type { Prisma } from '#lib/server/generated/prisma/client.js';

// All personal settings share a unique employee row. Lock it before merging
// changes so concurrent first saves and reactivation cannot overwrite a peer.
export async function lockSettings(tx: Prisma.TransactionClient, employeeId: number) {
	const lock = () => tx.$queryRaw<{ deleted: boolean }[]>`SELECT deleted_at IS NOT NULL AS deleted
		FROM employee_settings WHERE employee_id=${employeeId} FOR UPDATE`;
	let [row] = await lock();
	if (!row) {
		await tx.employeeSettings.createMany({ data: [{ employeeId }], skipDuplicates: true });
		[row] = await lock();
	}
	if (row.deleted) {
		// Reuse the unique key with the same defaults as a fresh row.
		await tx.$executeRaw`UPDATE employee_settings SET
			time_zone=DEFAULT, display_language=DEFAULT, display_currency=DEFAULT,
			theme_id=DEFAULT, list_density=DEFAULT, analytics_selection=DEFAULT,
			list_preferences=DEFAULT, navigation_preferences=DEFAULT, my_page_preferences=DEFAULT,
			project_columns=DEFAULT, project_ticket_columns=DEFAULT,
			deleted_at=NULL WHERE employee_id=${employeeId} AND deleted_at IS NOT NULL`;
	}
}
