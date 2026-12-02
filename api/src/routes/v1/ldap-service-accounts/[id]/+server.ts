import { ldapAdministrator, ldapManagementBody, ldapExpectedVersion, ldapManagementFailure } from '#lib/server/ldap/management.js';
import { serviceAccountSelection, serviceAccountData, serviceAccountFields, lockServiceAccount } from '#lib/server/ldap/service-management.js';
import { parseId } from '#lib/server/api/database.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { success, failure } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
export async function GET({ locals, params }: import('./$types').RequestEvent) {
    ldapAdministrator(locals.user);
    const id = parseId(params.id);
    const account = id ? await getPrisma().ldapServiceAccount.findFirst({ where: { id, deletedAt: null }, select: serviceAccountSelection }) : null;
    return account ? success(serviceAccountData(account)) : failure(404, 'NOT_FOUND', 'LDAP service account was not found.');
}
export async function PATCH({ locals, params, request }: import('./$types').RequestEvent) {
    const actor = ldapAdministrator(locals.user, true), id = parseId(params.id);
    if (!id)
        return failure(404, 'NOT_FOUND', 'LDAP service account was not found.');
    const body = ldapManagementBody(await request.json().catch(() => null), ['name', 'description', 'enabled', 'searchBaseDn', 'publicAttributes', 'proxyTargetKeys', 'expectedVersion']);
    const version = ldapExpectedVersion(body);
    try {
        return await getPrisma().$transaction(async (tx) => {
            await lockServiceAccount(tx, id, version);
            const fields = await serviceAccountFields(tx, body);
            const account = await tx.ldapServiceAccount.update({ where: { id }, data: fields, select: serviceAccountSelection });
            await writeAuditLog(tx, actor.id, 'update', 'ldap_service_account', id, fields);
            return success(serviceAccountData(account));
        }, { timeout: 30000 });
    }
    catch (error) {
        return ldapManagementFailure(error);
    }
}
export async function DELETE({ locals, params, request }: import('./$types').RequestEvent) {
    const actor = ldapAdministrator(locals.user, true), id = parseId(params.id);
    if (!id)
        return failure(404, 'NOT_FOUND', 'LDAP service account was not found.');
    const body = ldapManagementBody(await request.json().catch(() => null), ['expectedVersion']);
    const version = ldapExpectedVersion(body);
    return getPrisma().$transaction(async (tx) => {
        await lockServiceAccount(tx, id, version);
        await tx.ldapServiceAccount.update({ where: { id }, data: { enabled: false, deletedAt: new Date() } });
        await writeAuditLog(tx, actor.id, 'delete', 'ldap_service_account', id);
        return success({ id, deleted: true });
    }, { timeout: 30000 });
}
