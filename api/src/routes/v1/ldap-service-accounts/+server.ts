import { ldapAdministrator, ldapManagementBody, ldapManagementFailure } from '#lib/server/ldap/management.js';
import { serviceAccountSelection, serviceAccountData, serviceAccountFields } from '#lib/server/ldap/service-management.js';
import { parseListQuery, parseSearch, listMeta } from '#lib/server/api/query.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
export async function GET({ locals, url }: import('./$types').RequestEvent) {
    ldapAdministrator(locals.user);
    const query = parseListQuery(url, ['id', 'name', 'createdAt', 'updatedAt'] as const, 'name'), search = parseSearch(url);
    const where = { deletedAt: null, ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}) };
    const [total, accounts] = await getPrisma().$transaction([getPrisma().ldapServiceAccount.count({ where }), getPrisma().ldapServiceAccount.findMany({ where, select: serviceAccountSelection, orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }], skip: query.offset, take: query.limit })]);
    return success(accounts.map(serviceAccountData), 200, listMeta(query, accounts.length, total));
}
export async function POST({ locals, request }: import('./$types').RequestEvent) {
    const actor = ldapAdministrator(locals.user, true);
    const body = ldapManagementBody(await request.json().catch(() => null), ['name', 'description', 'enabled', 'searchBaseDn', 'publicAttributes', 'proxyTargetKeys']);
    try {
        const result = await getPrisma().$transaction(async (tx) => {
            const fields = await serviceAccountFields(tx, body, true);
            const account = await tx.ldapServiceAccount.create({ data: { ...fields, name: fields.name!, dn: fields.dn!, searchBaseDn: fields.searchBaseDn!, publicAttributes: fields.publicAttributes! }, select: serviceAccountSelection });
            await writeAuditLog(tx, actor.id, 'create', 'ldap_service_account', account.id, { name: account.name, searchBaseDn: account.searchBaseDn, publicAttributes: account.publicAttributes, proxyTargetKeys: account.proxyTargetKeys });
            return serviceAccountData(account);
        }, { timeout: 30000 });
        return success(result, 201);
    }
    catch (error) {
        return ldapManagementFailure(error);
    }
}
