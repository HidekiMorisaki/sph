import type { RequestEvent } from '@sveltejs/kit';
import { failure, throwApiError } from '#lib/server/api/response.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import { apiKeyLimited, apiKeyMinute, apiKeyWindow, consumeApiKeyWindow } from './api-key-throttle.js';
import { verifyEmployeePassword } from './credential-provider.js';
import { eligibleEmployeeWhere } from './employee-actor.js';

export function sessionPrincipal(event: RequestEvent) {
	const principal = event.locals.principal;
	if (principal?.authentication.method !== 'session') {
		throwApiError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
	}
	return principal;
}

export async function reauthenticateApiKeyOperation(employeeId: number, password: unknown): Promise<Response | null> {
	if (typeof password !== 'string' || password.length === 0 || password.length > 1024) {
		return failure(422, 'CURRENT_PASSWORD_REQUIRED', 'Enter your current password.');
	}
	const window = apiKeyWindow(new Date(), apiKeyMinute);
	if (await consumeApiKeyWindow(`reauth:${employeeId}`, window, 10) === undefined) {
		return apiKeyLimited(10, window.getTime() + apiKeyMinute);
	}
	try {
		if (await verifyEmployeePassword(getPrisma(), employeeId, password)) return null;
	} catch {
		return failure(503, 'PASSWORD_VERIFICATION_UNAVAILABLE', 'Password verification is temporarily unavailable.');
	}
	return failure(403, 'INVALID_CURRENT_PASSWORD', 'The current password could not be verified.');
}

export async function lockActiveApiKeySession(tx: Prisma.TransactionClient, principal: ReturnType<typeof sessionPrincipal>) {
	// Credential changes lock the employee and invalidate sessions. Recheck the
	// session under that lock before committing changes based on password proof.
	const employeeId = principal.user.id;
	await tx.$queryRaw`SELECT id FROM employees WHERE id=${employeeId} FOR UPDATE`;
	return tx.session.findFirst({
		where: { id: principal.authentication.credentialId, employeeId, deletedAt: null, expiresAt: { gt: new Date() }, employee: eligibleEmployeeWhere() },
		select: { id: true }
	});
}
