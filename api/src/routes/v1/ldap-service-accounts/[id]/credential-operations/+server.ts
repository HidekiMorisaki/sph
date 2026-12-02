import { ldapAdministrator, ldapManagementBody } from '#lib/server/ldap/management.js';
import { serviceCredentialFailure } from '#lib/server/ldap/service-management.js';
import { changeServiceCredential } from '#lib/server/ldap/service-credentials.js';
import { commonCredentialStore } from '#lib/server/ldap/credential-store-client.js';
import { parseId } from '#lib/server/api/database.js';
import { success, failure } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
export async function POST({ locals, params, request }: import('./$types').RequestEvent) {
    const actor = ldapAdministrator(locals.user, true), id = parseId(params.id);
    if (!id)
        return failure(404, 'NOT_FOUND', 'LDAP service account was not found.');
    const body = ldapManagementBody(await request.json().catch(() => null), ['password', 'operationKey', 'expectedCredentialVersion']);
    if (typeof body.password !== 'string' || typeof body.operationKey !== 'string' || typeof body.expectedCredentialVersion !== 'number')
        return failure(400, 'VALIDATION_ERROR', 'Enter a valid service credential operation.');
    try {
        return success(await changeServiceCredential(getPrisma(), commonCredentialStore(), { serviceAccountId: id, actorId: actor.id, password: body.password, operationKey: body.operationKey, expectedCredentialVersion: body.expectedCredentialVersion }));
    }
    catch (error) {
        return serviceCredentialFailure(error);
    }
}
