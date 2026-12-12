import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export async function apiKeyMigrationMatches(connectionString) {
	const client = new pg.Client({ connectionString });
	try {
		await client.connect();
		const history = await client.query("SELECT to_regclass('public._prisma_migrations') AS table_name");
		if (!history.rows[0].table_name) return true;

		const applied = await client.query(`
			SELECT checksum FROM public._prisma_migrations
			WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL
		`, ['m0060']);
		if (applied.rowCount === 0) return true;

		const file = new URL('../prisma/migrations/m0060/migration.sql', import.meta.url);
		const unix = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
		const accepted = [unix, unix.replaceAll('\n', '\r\n')]
			.map(content => createHash('sha256').update(content).digest('hex'));
		return applied.rows.every(({ checksum }) => accepted.includes(checksum));
	} finally {
		await client.end();
	}
}
