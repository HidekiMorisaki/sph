import { throwApiError } from '#lib/server/api/response.js';
import { writeAuditLog } from '#lib/server/audit.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import type { ApiKeyWriteScope } from './api-key-scopes.js';

export function requireApiKeyWriteScope(locals: App.Locals, scope: ApiKeyWriteScope): void {
	if (locals.apiKeyWrite && !locals.apiKeyWrite.writeScopes.includes(scope)) {
		throwApiError(403, 'API_KEY_SCOPE_REQUIRED', 'This operation is outside the API key scope.');
	}
}

export async function auditApiKeyMutation(
	tx: Prisma.TransactionClient, locals: App.Locals, resource: string, id: number, operation: string,
	credentialType?: string
): Promise<void> {
	if (!locals.apiKeyWrite || !locals.user) return;
	await writeAuditLog(tx, locals.user.id, 'personal_api_key.write', resource, id, {
		apiKeyId: locals.apiKeyWrite.publicId, operation, ...(credentialType ? { credentialType } : {})
	});
}
