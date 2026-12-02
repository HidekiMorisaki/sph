import { DN } from 'ldapts';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { throwApiError, failure } from '#lib/server/api/response.js';
import { directoryStoreClient } from './directory-client.js';
import { CredentialOperationError } from './credential-operations.js';
const directoryKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export const serviceAccountSelection = { id: true, accountKey: true, name: true, description: true, dn: true, enabled: true, searchBaseDn: true, publicAttributes: true, proxyTargetKeys: true,
    sourceVersion: true, appliedVersion: true, credentialVersion: true, lastUsedAt: true, createdAt: true, updatedAt: true,
    credentialOperations: { where: { deletedAt: null, state: { in: ['prepared', 'applied', 'needs_input'] } }, select: { operationKey: true, state: true, errorCode: true, previousVersion: true }, take: 1 } } satisfies Prisma.LdapServiceAccountSelect;
type Account = Prisma.LdapServiceAccountGetPayload<{
    select: typeof serviceAccountSelection;
}>;
export function serviceAccountData(account: Account) {
    const { sourceVersion, appliedVersion, credentialOperations, ...fields } = account;
    return { ...fields, version: String(sourceVersion), appliedVersion: String(appliedVersion), synchronizationPending: sourceVersion !== appliedVersion, pendingCredentialOperation: credentialOperations[0] ?? null };
}
function withinBase(dn: string, base: string) {
    if (dn === base)
        return true;
    for (let index = 0; index < dn.length; index++) {
        if (dn[index] === '\\') {
            index++;
            continue;
        }
        if (dn[index] === ',' && dn.slice(index + 1) === base)
            return true;
    }
    return false;
}
export async function serviceAccountFields(tx: Prisma.TransactionClient, body: Record<string, unknown>, create = false) {
    const settings = await tx.ldapSettings.findFirst({ where: { settingsKey: 'primary', deletedAt: null } });
    if (!settings)
        throwApiError(409, 'LDAP_CONFIGURATION_UNAVAILABLE', 'LDAP configuration is unavailable.');
    const fields: {
        name?: string;
        description?: string;
        enabled?: boolean;
        searchBaseDn?: string;
        publicAttributes?: string[];
        proxyTargetKeys?: string[];
        dn?: string;
    } = {};
    if ('name' in body || create) {
        if (typeof body.name !== 'string' || !body.name || body.name !== body.name.trim() || body.name.length > 128 || /[\u0000-\u001f\u007f]/u.test(body.name))
            throwApiError(400, 'VALIDATION_ERROR', 'Enter a service account name between 1 and 128 characters.');
        fields.name = body.name;
        const raw = new DN().addPairRDN('cn', body.name).addPairRDN('ou', 'services').toString() + ',' + settings.baseDn;
        [fields.dn] = await directoryStoreClient().normalize([raw]);
        if (fields.dn.length > 1024)
            throwApiError(400, 'VALIDATION_ERROR', 'The service account DN is too long.');
    }
    if ('description' in body) {
        if (typeof body.description !== 'string' || body.description.length > 1024 || body.description.includes('\0'))
            throwApiError(400, 'VALIDATION_ERROR', 'Enter a valid service account description.');
        fields.description = body.description;
    }
    if ('enabled' in body) {
        if (typeof body.enabled !== 'boolean')
            throwApiError(400, 'VALIDATION_ERROR', 'enabled must be boolean.');
        fields.enabled = body.enabled;
    }
    if ('searchBaseDn' in body || create) {
        const raw = 'searchBaseDn' in body ? body.searchBaseDn : settings.baseDn;
        if (typeof raw !== 'string' || !raw || raw.length > 1024)
            throwApiError(400, 'VALIDATION_ERROR', 'Enter a valid search Base DN.');
        const [normalized, base] = await directoryStoreClient().normalize([raw, settings.baseDn]);
        if (!withinBase(normalized, base))
            throwApiError(400, 'VALIDATION_ERROR', 'The search Base DN must be inside this directory.');
        fields.searchBaseDn = normalized;
    }
    if ('publicAttributes' in body || create) {
        const raw = 'publicAttributes' in body ? body.publicAttributes : settings.publicAttributes;
        if (!Array.isArray(raw) || !raw.length || raw.length > 100 || raw.some(value => typeof value !== 'string' || !settings.publicAttributes.some(attribute => attribute.toLowerCase() === value.toLowerCase())))
            throwApiError(400, 'VALIDATION_ERROR', 'Select attributes from the directory public attribute list.');
        fields.publicAttributes = [...new Set(raw.map(value => settings.publicAttributes.find(attribute => attribute.toLowerCase() === value.toLowerCase())!))];
    }
    if ('proxyTargetKeys' in body) {
        const requested = body.proxyTargetKeys;
        if (!Array.isArray(requested) || requested.length > 50 ||
            requested.some(value => typeof value !== 'string' || !directoryKeyPattern.test(value)) ||
            new Set(requested).size !== requested.length) {
            throwApiError(400, 'LDAP_PROXY_TARGETS_INVALID', 'Select up to 50 distinct employee directory keys.');
        }
        const keys = requested as string[];
        if (keys.length) {
            const found = await tx.ldapIdentity.count({
                where: { directoryKey: { in: keys }, deletedAt: null, employee: { deletedAt: null } }
            });
            if (found !== keys.length)
                throwApiError(400, 'LDAP_PROXY_TARGETS_INVALID', 'Select existing employee directory keys.');
        }
        fields.proxyTargetKeys = [...keys].sort();
    }
    if (!create && !Object.keys(fields).length)
        throwApiError(400, 'VALIDATION_ERROR', 'A service account field is required.');
    return fields;
}
export async function lockServiceAccount(tx: Prisma.TransactionClient, id: number, version: bigint) {
    await tx.$queryRaw `SELECT id FROM ldap_service_accounts WHERE id=${id} FOR UPDATE`;
    const account = await tx.ldapServiceAccount.findFirst({ where: { id, deletedAt: null }, select: serviceAccountSelection });
    if (!account)
        throwApiError(404, 'NOT_FOUND', 'LDAP service account was not found.');
    if (account.sourceVersion !== version)
        throwApiError(409, 'CONCURRENT_CHANGE', 'Reload the LDAP service account and try again.');
    return account;
}
export function serviceCredentialFailure(error: unknown) {
    if (!(error instanceof CredentialOperationError))
        throw error;
    const status = { INVALID_REQUEST: 400, PASSWORD_WEAK: 400, PASSWORD_REUSED: 400, PASSWORD_UNSUPPORTED: 400, STORE_INVALID_REQUEST: 400,
        ACCOUNT_UNAVAILABLE: 404, OPERATION_CONFLICT: 409, OPERATION_IN_PROGRESS: 409, OPERATION_INPUT_MISMATCH: 409, DIRECTORY_NOT_READY: 409, CREDENTIAL_INPUT_REQUIRED: 409 } as Record<string, number>;
    const responseCode = status[error.code] ?? 503;
    return failure(responseCode, responseCode === 503 ? 'LDAP_CREDENTIAL_UNAVAILABLE' : error.code, 'The service credential operation could not be completed.');
}
