import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import * as env from '$app/env/private';
import { getPrisma } from '#lib/server/prisma.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { employeeReferenceDate } from '#lib/server/api/employee-derived.js';
import { createSession, hashPassword, verifyPassword } from './session';
import { verifyEmployeePassword } from './credential-provider.js';
import { migrateLegacyLogin } from './login-migration.js';
import { CredentialOperationError } from '#lib/server/ldap/credential-operations.js';
import { commonCredentialStore, commonCredentialStoreConfigured } from '#lib/server/ldap/credential-store-client.js';

export const LOGIN_WINDOW_SECONDS = 15 * 60;
const dummyHash = hashPassword(randomBytes(32).toString('base64url'));

function bucketKey(value: string): string {
	const key = Buffer.from(env.IT_ASSET_CREDENTIAL_ENCRYPTION_KEY ?? '', 'base64url');
	if (key.length !== 32) throw new Error('Authentication configuration unavailable.');
	const derived = createHmac('sha256', key).update('sph:login-throttle:v1').digest();
	return createHmac('sha256', derived).update(value).digest('hex');
}

export function canonicalClientAddress(address: string): string {
	const value = address.toLowerCase().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');
	if (!isIP(value)) throw new Error('Client address unavailable.');
	return value.includes(':') ? new URL(`http://[${value}]/`).hostname.slice(1, -1) : value;
}

function lockLoginSource(tx: Prisma.TransactionClient, ipKey: string) {
	// One source lock also serializes its account buckets.
	return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ipKey}, 0))::text`;
}

async function loadLoginThrottle(tx: Prisma.TransactionClient, ipKey: string, pairKey: string) {
	const buckets = [];
	for (const key of [ipKey, pairKey]) buckets.push(await tx.authenticationThrottle.upsert({
		where: { bucketKey: key }, create: { bucketKey: key }, update: { deletedAt: null }
	}));
	const [{ now }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
	const remaining = Math.max(0, ...buckets.map(bucket => (bucket.blockedUntil?.getTime() ?? 0) - now.getTime()));
	return { buckets, retryAfterSeconds: Math.ceil(remaining / 1000) };
}

async function recordLoginFailure(
	tx: Prisma.TransactionClient,
	buckets: Array<{ id: number; failureTimes: Date[] }>
) {
	const [{ failedAt }] = await tx.$queryRaw<Array<{ failedAt: Date }>>`SELECT clock_timestamp() AS "failedAt"`;
	for (const [index, bucket] of buckets.entries()) {
		const times = bucket.failureTimes.filter(date => date.getTime() > failedAt.getTime() - LOGIN_WINDOW_SECONDS * 1000);
		times.push(failedAt);
		await tx.authenticationThrottle.update({ where: { id: bucket.id }, data: {
			failureTimes: times, blockedUntil: times.length >= (index === 0 ? 100 : 5) ? new Date(failedAt.getTime() + LOGIN_WINDOW_SECONDS * 1000) : null
		} });
	}
	return { status: 'invalid' as const };
}

function credentialOperationInProgress(error: unknown) {
	return error instanceof CredentialOperationError && error.code === 'OPERATION_IN_PROGRESS';
}

/** The caller supplies getClientAddress(), configured only for a trusted ingress. */
export async function authenticateLogin(identifier: string, password: string, address: string) {
	const ipKey = bucketKey(`ip:${canonicalClientAddress(address)}`);
	const database=getPrisma();
	const migrationEnabled=commonCredentialStoreConfigured();
	const result=await database.$transaction(async tx => {
		await lockLoginSource(tx, ipKey);
		const user = await tx.employee.findFirst({ where: {
			...(identifier.includes('@') ? { email: identifier.trim().toLowerCase() } : { username: identifier.trim() }),
			deletedAt: null, accountStatus: 'active',
			AND: [{ OR: [{ retiredAt: null }, { retiredAt: { gt: employeeReferenceDate() } }] }, { OR: [{ deletionScheduledOn: null }, { deletionScheduledOn: { gt: employeeReferenceDate() } }] }],
			roleGrants: { some: { deletedAt: null, scopeType: { in: ['global', 'own_branch'] }, role: { deletedAt: null } } }
		}, select: { id: true } });
		const accountKey = user ? `employee:${user.id}` : `identifier:${identifier.trim().includes('@') ? identifier.trim().toLowerCase() : identifier.trim()}`;
		const pairKey = bucketKey(`pair:${ipKey}:${accountKey}`);
		const { buckets, retryAfterSeconds } = await loadLoginThrottle(tx, ipKey, pairKey);
		if (retryAfterSeconds > 0) return { status: 'limited' as const, retryAfterSeconds };
		// Serialize password verification/session creation with credential changes.
		// Their finalization revokes every session created under the old generation.
		if (user) {
			await tx.$queryRaw`SELECT id FROM employees WHERE id=${user.id} FOR UPDATE`;
			try {
				if (await verifyEmployeePassword(tx, user.id, password, migrationEnabled)) {
					return { status: 'verified' as const, employeeId: user.id, pairKey };
				}
			} catch (error) {
				if (!credentialOperationInProgress(error)) throw error;
				await verifyPassword(password, await dummyHash);
			}
		} else {
			await verifyPassword(password, await dummyHash);
		}
		return recordLoginFailure(tx, buckets);
	}, { maxWait: 5000, timeout: 30000 });
	if (result.status !== 'verified') return result;
	// The migration has separate durable transactions. Do not hold the login
	// transaction's employee lock while the coordinator acquires that lock.
	let passwordResetRequired = false;
	let migrationInvalidatedLogin = false;
	if (migrationEnabled) {
		try {
			passwordResetRequired = await migrateLegacyLogin(database, commonCredentialStore(), result.employeeId, password);
		} catch (error) {
			// The initial verification succeeded. A new credential operation or
			// a change to that proof or account eligibility invalidates the attempt.
			if (!(error instanceof CredentialOperationError) ||
				!['OPERATION_IN_PROGRESS', 'PASSWORD_INCORRECT', 'ACCOUNT_UNAVAILABLE'].includes(error.code)) throw error;
			migrationInvalidatedLogin = true;
		}
	}
	return database.$transaction(async tx => {
		await lockLoginSource(tx, ipKey);
		const { buckets, retryAfterSeconds } = await loadLoginThrottle(tx, ipKey, result.pairKey);
		if (retryAfterSeconds > 0) return { status: 'limited' as const, retryAfterSeconds };
		if (migrationInvalidatedLogin) return recordLoginFailure(tx, buckets);

		await tx.$queryRaw`SELECT id FROM employees WHERE id=${result.employeeId} FOR UPDATE`;
		// Recheck eligibility and the current provider after any concurrent update.
		try {
			if (!await verifyEmployeePassword(tx, result.employeeId, password)) return recordLoginFailure(tx, buckets);
		} catch (error) {
			if (!credentialOperationInProgress(error)) throw error;
			return recordLoginFailure(tx, buckets);
		}
		const session = await createSession(result.employeeId, tx);
		await tx.authenticationThrottle.update({ where: { bucketKey: result.pairKey }, data: { failureTimes: [], blockedUntil: null } });
		return { status: 'authenticated' as const, session, passwordResetRequired };
	}, { maxWait: 5000, timeout: 30000 });
}
