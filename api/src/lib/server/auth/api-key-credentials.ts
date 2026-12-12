import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { failure } from '#lib/server/api/response.js';
import { writeAuditLog } from '#lib/server/audit.js';
import { getPrisma } from '#lib/server/prisma.js';
import { eligibleEmployeeWhere, employeeActor, employeeActorSelect } from './employee-actor.js';
import { apiKeyHour, apiKeyLimited, apiKeyMinute, apiKeyRateHeaders, apiKeyWindow, consumeApiKeyWindow } from './api-key-throttle.js';
import type { AuthenticatedPrincipal } from './types.js';

export const publicApiKeyIdPattern = /^[A-Za-z0-9_-]{22}$/;
const credentialPattern = /^sph_([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
const emptyDigest = Buffer.alloc(32);

export function apiKeyDigestSecret(): Buffer | null {
	const text = process.env.SPH_API_KEY_DIGEST_SECRET ?? '';
	const key = Buffer.from(text, 'base64url');
	return key.length === 32 && key.toString('base64url') === text ? key : null;
}

function digest(secret: Buffer, credential: string) {
	return createHmac('sha256', secret).update('sph:personal-api-key:v1:').update(credential).digest();
}

export function generatePersonalApiKey(secret: Buffer) {
	const publicId = randomBytes(16).toString('base64url');
	const key = `sph_${publicId}.${randomBytes(32).toString('base64url')}`;
	return { key, publicId, digest: digest(secret, key) };
}

function securityEvent(outcome: 'invalid' | 'source_limited') {
	// Unknown callers have no audit-log actor. Never record the supplied value or claimed ID.
	console.warn(JSON.stringify({ event: 'personal_api_key_authentication', outcome, at: new Date().toISOString() }));
}

export async function authenticateApiKey(credential: string, clientAddress: string) {
	const secret = apiKeyDigestSecret();
	if (!secret) return { error: failure(503, 'API_KEYS_UNAVAILABLE', 'API key authentication is unavailable.') };

	const database = getPrisma();
	const now = new Date();
	const minute = apiKeyWindow(now, apiKeyMinute);
	const source = 'ip:' + createHmac('sha256', secret).update(clientAddress).digest('base64url');
	const sourceLimit = 30;
	const attempt = await database.apiKeyRequestWindow.findUnique({
		where: { bucket: source },
		select: { count: true, windowStart: true }
	});
	if (attempt?.windowStart.getTime() === minute.getTime() && attempt.count >= sourceLimit) {
		return { error: apiKeyLimited(sourceLimit, minute.getTime() + apiKeyMinute) };
	}

	const match = credential.length === 70 ? credentialPattern.exec(credential) : null;
	const record = match ? await database.personalApiKey.findFirst({
		where: { publicId: match[1], deletedAt: null, revokedAt: null, expiresAt: { gt: now }, employee: eligibleEmployeeWhere() },
		select: { id: true, digest: true, employee: { select: employeeActorSelect }, publicId: true, hourlyLimit: true, expiresAt: true, resources: true, writeScopes: true }
	}) : null;
	const matches = timingSafeEqual(digest(secret, match ? credential : ''), record?.digest ?? emptyDigest);
	const user = matches && record ? employeeActor(record.employee) : null;
	if (!record || !user) {
		const count = await consumeApiKeyWindow(source, minute, sourceLimit);
		if (count !== undefined) securityEvent(count === sourceLimit ? 'source_limited' : 'invalid');
		else return { error: apiKeyLimited(sourceLimit, minute.getTime() + apiKeyMinute) };
		return { error: failure(401, 'INVALID_API_KEY', 'API key authentication failed.') };
	}

	const hour = apiKeyWindow(now, apiKeyHour);
	const resetAt = hour.getTime() + apiKeyHour;
	const count = await consumeApiKeyWindow(`key:${record.id}`, hour, record.hourlyLimit + 1);
	if (count === undefined || count > record.hourlyLimit) {
		if (count !== undefined) {
			console.warn(JSON.stringify({ event: 'personal_api_key_rate_limited', keyId: record.publicId, actorId: user.id, at: now.toISOString() }));
		}
		return { error: apiKeyLimited(record.hourlyLimit, resetAt) };
	}
	void database.personalApiKey.updateMany({
		where: { id: record.id, revokedAt: null, deletedAt: null, OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: new Date(now.getTime() - apiKeyMinute) } }] },
		data: { lastUsedAt: now }
	}).catch(() => undefined);

	const principal: AuthenticatedPrincipal = {
		user,
		authentication: { method: 'api_key', credentialId: record.id, expiresAt: record.expiresAt }
	};
	return { principal, record, rateHeaders: apiKeyRateHeaders(record.hourlyLimit, count, resetAt) };
}

export function auditApiKeyRead(actorId: number, keyId: number, resource: string) {
	return writeAuditLog(getPrisma(), actorId, 'personal_api_key.read', 'personal_api_keys', keyId, { resource });
}
