import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '#lib/server/generated/prisma/client.js';
import { isStrongPassword } from '#lib/server/auth/password.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { CredentialOperationError, type CredentialStore } from './credential-operations.js';
type Input = {
    serviceAccountId: number;
    actorId: number;
    password: string;
    operationKey?: string;
    expectedCredentialVersion: number;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const terminal = new Set(['PASSWORD_WEAK', 'PASSWORD_REUSED', 'PASSWORD_UNSUPPORTED', 'STORE_INVALID_REQUEST']);
function fail(code: string): never { throw new CredentialOperationError(code); }
async function lockService(tx: Prisma.TransactionClient, id: number) { await tx.$queryRaw `SELECT id FROM ldap_service_accounts WHERE id=${id} FOR UPDATE`; }
async function finalize(tx: Prisma.TransactionClient, operationKey: string) {
    const operation = await tx.ldapCredentialOperation.findUniqueOrThrow({ where: { operationKey }, include: { serviceAccount: true } });
    if (operation.state === 'completed')
        return { operationKey, version: operation.nextVersion };
    const account = operation.serviceAccount;
    if (!account || !operation.actorEmployeeId || operation.kind !== 'service_secret' || operation.deletedAt
        || !['prepared', 'applied', 'needs_input'].includes(operation.state) || account.credentialVersion !== operation.previousVersion)
        fail('OPERATION_CONFLICT');
    await tx.ldapCredentialOperation.update({ where: { id: operation.id }, data: { state: 'completed', completedAt: new Date(), errorCode: null } });
    // Metadata recovery must retain a later disable or logical deletion.
    await tx.ldapServiceAccount.update({ where: { id: account.id }, data: { credentialVersion: operation.nextVersion } });
    await writeAuditLog(tx, operation.actorEmployeeId, 'service_credential_update', 'ldap_service_account', account.id, { operationKey, credentialVersion: operation.nextVersion });
    return { operationKey, version: operation.nextVersion };
}
async function reconcile(tx: Prisma.TransactionClient, store: CredentialStore, operationKey: string, rejection?: string) {
    const operation = await tx.ldapCredentialOperation.findUniqueOrThrow({ where: { operationKey }, include: { serviceAccount: true } });
    if (!operation.serviceAccount || operation.deletedAt || operation.state === 'failed')
        fail('OPERATION_CONFLICT');
    if (operation.state === 'completed')
        return { operationKey, version: operation.nextVersion };
    const account = operation.serviceAccount;
    const marker = await store.inspect({ subjectKey: account.accountKey, dn: account.dn });
    if (marker.version === operation.nextVersion && marker.operationKey === operationKey)
        return finalize(tx, operationKey);
    const code = marker.version === operation.previousVersion
        ? rejection && terminal.has(rejection) ? rejection : 'CREDENTIAL_INPUT_REQUIRED'
        : 'STORE_GENERATION_MISMATCH';
    await tx.ldapCredentialOperation.update({ where: { id: operation.id }, data: { state: terminal.has(code) ? 'failed' : 'needs_input', errorCode: code } });
    return { error: code };
}
// The route authorizes the current system administrator. Service secrets use
// their own owner lock and the same atomic store/metadata-only journal contract.
export async function changeServiceCredential(database: PrismaClient, store: CredentialStore, input: Input) {
    if (!Number.isInteger(input.serviceAccountId) || input.serviceAccountId < 1 || !Number.isInteger(input.actorId) || input.actorId < 1
        || !Number.isInteger(input.expectedCredentialVersion) || input.expectedCredentialVersion < 0 || input.expectedCredentialVersion >= 2147483647
        || typeof input.password !== 'string' || input.password.length > 1024 || Buffer.byteLength(input.password) > 4096
        || input.password.includes('\0') || !isStrongPassword(input.password) || input.operationKey && !UUID.test(input.operationKey))
        fail('INVALID_REQUEST');
    const operationKey = input.operationKey ?? randomUUID();
    await database.$transaction(async (tx) => {
        await lockService(tx, input.serviceAccountId);
        const account = await tx.ldapServiceAccount.findUnique({ where: { id: input.serviceAccountId } });
        if (!account || account.deletedAt)
            fail('ACCOUNT_UNAVAILABLE');
        const existing = await tx.ldapCredentialOperation.findUnique({ where: { operationKey } });
        if (existing) {
            if (existing.deletedAt || existing.serviceAccountId !== account.id || existing.kind !== 'service_secret' || existing.state === 'failed'
                || existing.previousVersion !== input.expectedCredentialVersion)
                fail('OPERATION_CONFLICT');
            if (existing.state === 'completed')
                return;
            if (existing.actorEmployeeId !== input.actorId) {
                // A lost acknowledgement may already have installed the prior
                // actor's password. Preserve that attribution before accepting
                // a different administrator's replacement input.
                const marker = await store.inspect({ subjectKey: account.accountKey, dn: account.dn });
                if (marker.version === existing.nextVersion && marker.operationKey === operationKey) {
                    await finalize(tx, operationKey);
                    return;
                }
                if (marker.version !== existing.previousVersion)
                    fail('STORE_GENERATION_MISMATCH');
                await tx.ldapCredentialOperation.update({ where: { id: existing.id }, data: { actorEmployeeId: input.actorId } });
                await writeAuditLog(tx, input.actorId, 'resume_service_credential', 'ldap_service_account', account.id, { operationKey, previousActorId: existing.actorEmployeeId });
            }
            return;
        }
        if (account.appliedVersion < 1n || account.sourceVersion !== account.appliedVersion)
            fail('DIRECTORY_NOT_READY');
        if (account.credentialVersion !== input.expectedCredentialVersion)
            fail('OPERATION_CONFLICT');
        if (await tx.ldapCredentialOperation.findFirst({ where: { serviceAccountId: account.id, deletedAt: null, state: { in: ['prepared', 'applied', 'needs_input'] } }, select: { id: true } }))
            fail('OPERATION_IN_PROGRESS');
        await tx.ldapCredentialOperation.create({ data: { operationKey, serviceAccountId: account.id, actorEmployeeId: input.actorId, kind: 'service_secret', previousVersion: account.credentialVersion, nextVersion: account.credentialVersion + 1 } });
    }, { timeout: 30000 });
    const result = await database.$transaction(async (tx) => {
        await lockService(tx, input.serviceAccountId);
        const account = await tx.ldapServiceAccount.findUniqueOrThrow({ where: { id: input.serviceAccountId } });
        const operation = await tx.ldapCredentialOperation.findUniqueOrThrow({ where: { operationKey } });
        const subject = { subjectKey: account.accountKey, dn: account.dn };
        if (operation.state === 'completed') {
            if (account.credentialVersion !== operation.nextVersion || !(await store.verify({ ...subject, version: operation.nextVersion, password: input.password })).valid)
                fail('OPERATION_INPUT_MISMATCH');
            return { operationKey, version: operation.nextVersion };
        }
        if (operation.actorEmployeeId !== input.actorId)
            fail('OPERATION_IN_PROGRESS');
        if (operation.state === 'failed' || account.credentialVersion !== operation.previousVersion)
            fail('OPERATION_CONFLICT');
        if (account.deletedAt)
            fail('ACCOUNT_UNAVAILABLE');
        if (account.sourceVersion !== account.appliedVersion)
            fail('DIRECTORY_NOT_READY');
        try {
            const marker = await store.apply({ ...subject, operationKey, previousVersion: operation.previousVersion, password: input.password });
            if (marker.operationKey !== operationKey || marker.version !== operation.nextVersion)
                fail('STORE_GENERATION_MISMATCH');
            return await finalize(tx, operationKey);
        }
        catch (error) {
            const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'STORE_UNAVAILABLE';
            const recovered = await reconcile(tx, store, operationKey, code);
            return code === 'OPERATION_INPUT_MISMATCH' ? { error: code } : recovered;
        }
    }, { timeout: 30000 });
    if ('error' in result)
        fail(result.error);
    return result;
}
export async function recoverNextServiceCredentialOperation(database: PrismaClient, store: CredentialStore) {
    return database.$transaction(async (tx) => {
        const due = await tx.$queryRaw<Array<{
            operationKey: string;
        }>> `
            SELECT operation.operation_key AS "operationKey" FROM ldap_credential_operations operation
            JOIN ldap_service_accounts account ON account.id=operation.service_account_id
            WHERE operation.deleted_at IS NULL AND operation.state IN ('prepared','applied','needs_input')
             AND operation.recovery_available_at<=clock_timestamp()
            ORDER BY operation.recovery_available_at,operation.id FOR UPDATE OF account SKIP LOCKED LIMIT 1`;
        if (!due.length)
            return { processed: false };
        const operation = await tx.ldapCredentialOperation.findUniqueOrThrow({ where: { operationKey: due[0].operationKey } });
        if (operation.deletedAt || !['prepared', 'applied', 'needs_input'].includes(operation.state))
            return { processed: true };
        const attempts = Math.min(operation.recoveryAttempts + 1, 2147483647);
        let errorCode: string | undefined;
        try {
            const result = await reconcile(tx, store, operation.operationKey);
            if ('error' in result)
                errorCode = result.error;
        }
        catch (error) {
            if (!(error instanceof CredentialOperationError))
                throw error;
            errorCode = ['STORE_UNAVAILABLE', 'OPERATION_CONFLICT'].includes(error.code) ? error.code : 'STORE_UNAVAILABLE';
        }
        const delay = ['CREDENTIAL_INPUT_REQUIRED', 'STORE_GENERATION_MISMATCH', 'OPERATION_CONFLICT'].includes(errorCode ?? '') ? 300000 : Math.min(5000 * 2 ** Math.min(attempts - 1, 6), 300000);
        await tx.ldapCredentialOperation.update({ where: { id: operation.id }, data: { recoveryAttempts: attempts, recoveryAvailableAt: new Date(Date.now() + delay), ...(errorCode ? { errorCode } : {}) } });
        return { processed: true, ...(errorCode ? { errorCode } : {}) };
    }, { timeout: 30000 });
}
