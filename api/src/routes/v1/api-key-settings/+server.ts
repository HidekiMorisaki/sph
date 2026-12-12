import { requireOperationApi, requireSystemAdminApi } from '#lib/server/api/admin.js';
import { failure, success } from '#lib/server/api/response.js';
import { writeAuditLog } from '#lib/server/audit.js';
import { internalApiKeyHttpApproval } from '#lib/server/auth/api-key-policy.js';
import { lockActiveApiKeySession, reauthenticateApiKeyOperation, sessionPrincipal } from '#lib/server/auth/api-key-reauth.js';
import { employeeActor, employeeActorSelect } from '#lib/server/auth/employee-actor.js';
import { getPrisma } from '#lib/server/prisma.js';
import type { RequestHandler } from './$types';

const where = { key: 'main', deletedAt: null };
const readOperation = 'system.api_keys.settings.read';
const updateOperation = 'system.api_keys.settings.update';

type Approval = ReturnType<typeof internalApiKeyHttpApproval>;
const fields = { internalHttpOrigin: true, gatewayFingerprint: true, revision: true } as const;

function settingFields(current: Approval, saved: { internalHttpOrigin: string | null; gatewayFingerprint: string | null; revision: number }) {
	return {
		allowInternalHttp: saved.internalHttpOrigin !== null,
		internalHttpAvailable: current !== null,
		internalHttpActive: current !== null && saved.internalHttpOrigin === current.internalHttpOrigin &&
			saved.gatewayFingerprint === current.gatewayFingerprint,
		revision: saved.revision
	};
}

export const GET: RequestHandler = async event => {
	const principal = sessionPrincipal(event);
	requireOperationApi(requireSystemAdminApi(principal.user), readOperation);
	const row = await getPrisma().apiKeySetting.findFirst({ where, select: fields });
	if (!row) return failure(503, 'API_KEY_SETTINGS_UNAVAILABLE', 'API key settings are unavailable.');
	return success(settingFields(internalApiKeyHttpApproval(event), row));
};

export const PATCH: RequestHandler = async event => {
	const principal = sessionPrincipal(event);
	requireOperationApi(requireSystemAdminApi(principal.user), updateOperation);
	if (event.request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
		return failure(415, 'JSON_REQUIRED', 'A JSON request body is required.');
	}
	const body: unknown = await event.request.json().catch(() => null);
	if (!body || typeof body !== 'object' || Array.isArray(body) ||
		Object.keys(body).some(key => key !== 'allowInternalHttp' && key !== 'expectedRevision' && key !== 'currentPassword') ||
		!('allowInternalHttp' in body) || typeof body.allowInternalHttp !== 'boolean' ||
		!('expectedRevision' in body) || typeof body.expectedRevision !== 'number' ||
		!Number.isInteger(body.expectedRevision) || body.expectedRevision < 1 || body.expectedRevision >= 2147483647) {
		return failure(422, 'INVALID_API_KEY_SETTINGS', 'The API key settings request is invalid.');
	}
	const { allowInternalHttp, expectedRevision } = body;
	const approval = internalApiKeyHttpApproval(event);
	if (allowInternalHttp) {
		if (!approval) return failure(403, 'API_KEY_INTERNAL_HTTP_UNAVAILABLE', 'This gateway connection cannot enable API keys over HTTP.');
		const error = await reauthenticateApiKeyOperation(principal.user.id, 'currentPassword' in body ? body.currentPassword : undefined);
		if (error) return error;
	}

	return getPrisma().$transaction(async tx => {
		if (!await lockActiveApiKeySession(tx, principal)) return failure(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
		const current = await tx.employee.findUnique({ where: { id: principal.user.id }, select: employeeActorSelect });
		requireOperationApi(requireSystemAdminApi(current ? employeeActor(current) : null), updateOperation);

		const enabled = allowInternalHttp ? approval : null;
		const updated = await tx.apiKeySetting.updateMany({
			where: { ...where, revision: expectedRevision },
			data: { ...(enabled ?? { internalHttpOrigin: null, gatewayFingerprint: null }), revision: { increment: 1 } }
		});
		if (updated.count !== 1) return failure(409, 'CONCURRENT_CHANGE', 'Reload API key settings and try again.');
		const saved = await tx.apiKeySetting.findFirstOrThrow({ where, select: { id: true, ...fields } });
		await writeAuditLog(tx, principal.user.id, 'update', 'api_key_settings', saved.id, {
			allowInternalHttp, origin: saved.internalHttpOrigin, revision: saved.revision
		});
		return success(settingFields(approval, saved));
	});
};
