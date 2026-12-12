import type { RequestEvent } from '@sveltejs/kit';
import { requireOperationApi, requireSystemAdminApi } from '#lib/server/api/admin.js';
import { listMeta, parseListQuery } from '#lib/server/api/query.js';
import { failure, success, throwApiError } from '#lib/server/api/response.js';
import { writeAuditLog } from '#lib/server/audit.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import { apiKeyDigestSecret, generatePersonalApiKey, publicApiKeyIdPattern } from './api-key-credentials.js';
import { apiKeyTransportAllowed } from './api-key-policy.js';
import { isApiKeyResource, parseApiKeyWriteScopes } from './api-key-scopes.js';
import { apiKeyHour } from './api-key-throttle.js';
import { lockActiveApiKeySession, reauthenticateApiKeyOperation, sessionPrincipal } from './api-key-reauth.js';

const managementFields = {
	id: true, publicId: true, name: true, resources: true, writeScopes: true, hourlyLimit: true,
	expiresAt: true, lastUsedAt: true, revokedAt: true, createdAt: true
} satisfies Prisma.PersonalApiKeySelect;
type KeyRow = Prisma.PersonalApiKeyGetPayload<{ select: typeof managementFields }>;

function metadata(row: KeyRow) {
	return {
		id: row.publicId, name: row.name, resources: row.resources, writeScopes: row.writeScopes, hourlyLimit: row.hourlyLimit,
		expiresAt: row.expiresAt, lastUsedAt: row.lastUsedAt, revokedAt: row.revokedAt, createdAt: row.createdAt,
		status: row.revokedAt ? 'revoked' : row.expiresAt <= new Date() ? 'expired' : 'active'
	};
}

function notFound(): never {
	throwApiError(404, 'API_KEY_NOT_FOUND', 'The API key was not found.');
}

async function managementBody(event: RequestEvent): Promise<Record<string, unknown>> {
	if (event.request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
		throwApiError(415, 'JSON_REQUIRED', 'A JSON request body is required.');
	}
	const body: unknown = await event.request.json().catch(() => null);
	if (body === null || typeof body !== 'object' || Array.isArray(body)) {
		throwApiError(422, 'INVALID_API_KEY_INPUT', 'The API key request is invalid.');
	}
	return body as Record<string, unknown>;
}

export async function listPersonalApiKeys(event: RequestEvent) {
	const { user } = sessionPrincipal(event);
	const query = parseListQuery(event.url, ['createdAt', 'id', 'name', 'expiresAt', 'lastUsedAt'] as const, 'createdAt');
	const database = getPrisma();
	const where = { employeeId: user.id, deletedAt: null };
	const field = query.sortBy === 'id' ? 'publicId' : query.sortBy;
	const [items, total] = await Promise.all([
		database.personalApiKey.findMany({
			where, select: managementFields, orderBy: [{ [field]: query.sortOrder }, { id: 'desc' }], skip: query.offset, take: query.limit
		}),
		database.personalApiKey.count({ where })
	]);
	return success(items.map(metadata), 200, listMeta(query, items.length, total));
}

function issueFields(body: Record<string, unknown>) {
	const name = typeof body.name === 'string' ? body.name.trim() : '';
	if (!name || name.length > 120 || /[\x00-\x1F\x7F]/.test(name)) {
		throwApiError(422, 'INVALID_API_KEY_NAME', 'Enter a name of 1 to 120 characters.');
	}
	const resources: unknown = body.resources;
	if (!Array.isArray(resources) || !resources.length || resources.length > 5 || !resources.every(isApiKeyResource) || new Set(resources).size !== resources.length) {
		throwApiError(422, 'INVALID_API_KEY_RESOURCES', 'Select one or more distinct API resources.');
	}
	const writeScopes = parseApiKeyWriteScopes(body.writeScopes, resources);
	if (!writeScopes) throwApiError(422, 'INVALID_API_KEY_WRITE_SCOPES', 'Select distinct write scopes for selected API resources.');
	const expiresInDays = body.expiresInDays ?? 90;
	const hourlyLimit = body.hourlyLimit ?? 1000;
	if (typeof expiresInDays !== 'number' || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 90 ||
		typeof hourlyLimit !== 'number' || !Number.isInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > 10_000) {
		throwApiError(422, 'INVALID_API_KEY_LIMITS', 'Expiration and hourly limit are outside the allowed range.');
	}
	return { name, resources, writeScopes, hourlyLimit, duration: expiresInDays * 24 * apiKeyHour };
}

type ManagementAction = 'issue' | 'rotate' | 'revoke';

export async function managePersonalApiKey(event: RequestEvent, action: ManagementAction) {
	const principal = sessionPrincipal(event);
	if (!await apiKeyTransportAllowed(event)) {
		return failure(403, 'API_KEY_HTTPS_REQUIRED', 'API key management requires HTTPS.');
	}
	const publicId = event.params.id;
	if (action !== 'issue' && (!publicId || !publicApiKeyIdPattern.test(publicId))) notFound();
	const secret = action === 'revoke' ? null : apiKeyDigestSecret();
	if (action !== 'revoke' && !secret) return failure(503, 'API_KEYS_UNAVAILABLE', 'API key issuance is unavailable.');
	const body = await managementBody(event);
	const issue = action === 'issue' ? issueFields(body) : null;
	const employeeId = principal.user.id;
	const reauthenticationError = await reauthenticateApiKeyOperation(employeeId, body.currentPassword);
	if (reauthenticationError) return reauthenticationError;

	return getPrisma().$transaction(async tx => {
		if (!await lockActiveApiKeySession(tx, principal)) return failure(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');

		let fields = issue;
		if (action !== 'issue') {
			const previous = await tx.personalApiKey.findFirst({
				where: { employeeId, publicId, deletedAt: null }, select: managementFields
			});
			if (!previous) notFound();
			if (action === 'revoke') {
				const result = await revoke(tx, previous.id);
				if (result.count) await writeAuditLog(tx, employeeId, 'personal_api_key.revoke', 'personal_api_keys', previous.id);
				return success(null);
			}
			if (!(await revoke(tx, previous.id)).count) {
				return failure(409, 'API_KEY_ALREADY_REVOKED', 'This API key has already been revoked.');
			}
			const resources = previous.resources.filter(isApiKeyResource);
			const writeScopes = parseApiKeyWriteScopes(previous.writeScopes, resources);
			if (!writeScopes) throw new Error('Stored API key write scopes are invalid.');
			fields = {
				name: previous.name, resources, writeScopes, hourlyLimit: previous.hourlyLimit,
				duration: previous.expiresAt.getTime() - previous.createdAt.getTime()
			};
			await writeAuditLog(tx, employeeId, 'personal_api_key.rotate', 'personal_api_keys', previous.id);
		}
		if (!fields || !secret) throw new Error('API key issuance is not configured.');
		const { name, resources, writeScopes, hourlyLimit, duration } = fields;
		const createdAt = new Date();
		const { key, ...generated } = generatePersonalApiKey(secret);
		const row = await tx.personalApiKey.create({
			data: { ...generated, employeeId, name, resources, writeScopes, hourlyLimit, createdAt, expiresAt: new Date(createdAt.getTime() + duration) },
			select: managementFields
		});
		await writeAuditLog(tx, employeeId, 'personal_api_key.issue', 'personal_api_keys', row.id, { resources, writeScopes });
		return success({ ...metadata(row), key }, 201);
	});
}

function revoke(tx: Prisma.TransactionClient, id: number) {
	return tx.personalApiKey.updateMany({ where: { id, deletedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeEmployeeApiKey(event: RequestEvent) {
	const { user } = sessionPrincipal(event);
	requireOperationApi(requireSystemAdminApi(user), 'system.api_keys.revoke');
	const { id, keyId } = event.params;
	if (!id || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647 || !keyId || !publicApiKeyIdPattern.test(keyId)) notFound();
	return getPrisma().$transaction(async tx => {
		const row = await tx.personalApiKey.findFirst({
			where: { employeeId: Number(id), publicId: keyId, deletedAt: null }, select: { id: true }
		});
		if (!row) notFound();
		if ((await revoke(tx, row.id)).count) {
			await writeAuditLog(tx, user.id, 'personal_api_key.admin_revoke', 'personal_api_keys', row.id, { employeeId: Number(id) });
		}
		return success(null);
	});
}
