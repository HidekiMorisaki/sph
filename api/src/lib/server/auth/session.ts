import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { dev } from '$app/env';

import { getPrisma } from '#lib/server/prisma.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { throwApiError } from '#lib/server/api/response.js';

import type { AuthenticatedSession, AuthenticatedUser } from './types';
import { eligibleEmployeeWhere, employeeActor, employeeActorSelect } from './employee-actor.js';
import { hasPermissionOperation, permissionOperations } from './permissions';

export const SESSION_COOKIE_NAME = 'equipment_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function sessionCookieSecure(): boolean {
	if (dev) return false;
	if (process.env.GATEWAY_TLS_MODE !== 'internal-http') return true;
	try {
		const origin = new URL(process.env.ORIGIN ?? '');
		if (origin.protocol !== 'http:' || isIP(origin.hostname) !== 4) return true;
		const [first, second] = origin.hostname.split('.').map(Number);
		return !(first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168));
	} catch { return true; }
}

type SessionValidation = {
	session: AuthenticatedSession;
	user: AuthenticatedUser;
};

function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('base64url');
}

export { hashPassword, verifyPassword } from './password-hash.js';

export async function createSession(employeeId: number, database: Pick<Prisma.TransactionClient, 'session'> = getPrisma()): Promise<{ token: string; expiresAt: Date }> {
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

	await database.session.create({
		data: {
			tokenHash: hashToken(token),
			employeeId,
			expiresAt
		}
	});

	return { token, expiresAt };
}

export async function validateSessionToken(token: string | undefined): Promise<SessionValidation | null> {
	if (!token) {
		return null;
	}

	const record = await getPrisma().session.findFirst({
		where: { tokenHash: hashToken(token), deletedAt: null, employee: eligibleEmployeeWhere() },
		select: {
			id: true,
			expiresAt: true,
			employee: { select: employeeActorSelect }
		}
	});

	if (!record) {
		return null;
	}

	if (record.expiresAt <= new Date()) {
		return null;
	}
	const user = employeeActor(record.employee);
	if (!user) return null;

	void getPrisma().session.updateMany({
		where: { id: record.id, deletedAt: null },
		data: { lastSeenAt: new Date() }
	}).catch(() => undefined);

	return {
		session: { id: record.id, expiresAt: record.expiresAt },
		user
	};
}

export async function invalidateSessionToken(token: string | undefined): Promise<void> {
	if (!token) {
		return;
	}

	await getPrisma().session.updateMany({
		where: { tokenHash: hashToken(token), deletedAt: null },
		data: { deletedAt: new Date() }
	});
}

export function requireUser(user: AuthenticatedUser | null): AuthenticatedUser {
	if (!user) {
		throwApiError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
	}

	return user;
}

export function requireAdmin(user: AuthenticatedUser | null): AuthenticatedUser {
	const authenticatedUser = requireUser(user);
	if (!hasPermissionOperation(authenticatedUser, permissionOperations.employeeManagement)) {
		throwApiError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
	}

	return authenticatedUser;
}
