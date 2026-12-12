import { lockEmployeeAllocation } from '#lib/server/api/employee-availability.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { assetBranchWhere, requireScopedOperationApi } from '#lib/server/api/branch-access.js';
import { permissionOperations } from '#lib/server/auth/permissions.js';
import { auditApiKeyMutation, requireApiKeyWriteScope } from '#lib/server/auth/api-key-write.js';
import { authorizeCredentialChange, applyCredentialChanges, parseCredentialChanges, softDeleteAssetCredentials } from '#lib/server/api/it-asset-credentials.js';
import { parseId } from '#lib/server/api/database.js';
import { itAssetInclude, itAssetReferenceErrors, parseItAssetInput } from '#lib/server/api/it-asset-input.js';
import { reserveManagementCode, resolveManagementCode } from '#lib/server/api/it-asset-management-code.js';
import { ItAssetValidationError, itAssetErrorResponse } from '#lib/server/api/it-asset-errors.js';
import { changeAssignee, readAssetFields, recordAssetChange } from '#lib/server/api/it-asset-history.js';
import { softDeleteAssetIpAddresses, syncAssetIpAddresses } from '#lib/server/api/it-asset-network.js';
import { itAssetOutput } from '#lib/server/api/it-asset-output.js';
import { failure, success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({ params, locals }: import('./$types').RequestEvent) { const { branchId } = requireScopedOperationApi(locals.user, permissionOperations.assetRead); const id = parseId(params.id); if (!id) return failure(404, 'NOT_FOUND', 'Not found.'); const item = await getPrisma().itAsset.findFirst({ where: { id, deletedAt: null, ...assetBranchWhere(branchId) }, include: itAssetInclude }); return item ? success(itAssetOutput(item)) : failure(404, 'NOT_FOUND', 'Not found.'); }
export async function PATCH({ params, locals, request }: import('./$types').RequestEvent) {
	const { actor, branchId } = requireScopedOperationApi(locals.user, permissionOperations.assetManagement);
	const id = parseId(params.id);
	if (!id) return failure(404, 'NOT_FOUND', 'Not found.');
	const body = await request.json().catch(() => null);
	const parsed = parseItAssetInput(body);
	const credentialInput = parseCredentialChanges(body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).credentials : undefined);
	if (Object.keys(credentialInput.changes).length) {
		requireApiKeyWriteScope(locals, 'it-assets:credentials.write');
		requireScopedOperationApi(locals.user, permissionOperations.assetCredentialWrite);
	}
	const data = parsed.data;
	if (!data || credentialInput.details.length) return failure(400, 'VALIDATION_ERROR', 'Invalid IT asset input.', [...parsed.details, ...credentialInput.details]);
	try {
		const item = await getPrisma().$transaction(async tx => {
			if(typeof parsed.assigneeId === 'number') await lockEmployeeAllocation(tx,parsed.assigneeId);
			await tx.$queryRaw`SELECT id FROM it_assets WHERE id = ${id} AND deleted_at IS NULL FOR UPDATE`;
			const existing = await tx.itAsset.findFirst({ where: { id, deletedAt: null, ...assetBranchWhere(branchId) }, select: { id: true, typeId: true, assetTag: true } });
			if (!existing) return null;
			if (branchId !== null && (!await tx.storage.count({ where: { id: data.storageId, branchId, deletedAt: null } }) || typeof parsed.assigneeId === 'number' && !await tx.employee.count({ where: { id: parsed.assigneeId, branchId, deletedAt: null } }))) return null;
			if (Object.keys(credentialInput.changes).length || (await tx.itAsset.findUnique({ where: { id }, select: { storageId: true } }))?.storageId !== data.storageId && await tx.itAssetCredential.count({ where: { assetId: id, deletedAt: null } })) await authorizeCredentialChange(tx, actor, id, data.storageId);
			const before = await readAssetFields(tx, id);
			const details = await itAssetReferenceErrors(tx, data);
			if (details.length) throw new ItAssetValidationError(details);
			const requestedCode = parsed.assetTag === null && existing.typeId === data.typeId ? existing.assetTag : parsed.assetTag;
			const assetTag = await resolveManagementCode(tx, data.typeId, requestedCode, { existingCode: existing.assetTag });
			await tx.itAsset.update({ where: { id }, data: { ...data, assetTag } });
			await syncAssetIpAddresses(tx, id, data.storageId, parsed.ipAddresses);
			await applyCredentialChanges(tx, id, actor.id, credentialInput.changes, locals);
			if (assetTag !== existing.assetTag) await reserveManagementCode(tx, id, assetTag);
			await changeAssignee(tx, id, parsed.assigneeId, actor.id);
			await recordAssetChange(tx, id, actor.id, 'update', before, await readAssetFields(tx, id));
			await writeAuditLog(tx, actor.id, 'update', 'it_asset', id);
			await auditApiKeyMutation(tx, locals, 'it_asset', id, 'update');
			return tx.itAsset.findUnique({ where: { id }, include: itAssetInclude });
		}, { isolationLevel: 'ReadCommitted' });
		return item ? success(itAssetOutput(item)) : failure(404, 'NOT_FOUND', 'Not found.');
	} catch (error) {
		const response = itAssetErrorResponse(error);
		if (response) return response;
		throw error;
	}
}
export async function DELETE({ params, locals }: import('./$types').RequestEvent) {
	const { actor, branchId } = requireScopedOperationApi(locals.user, permissionOperations.assetManagement);
	const id = parseId(params.id);
	if (!id) return failure(404, 'NOT_FOUND', 'Not found.');
	const result = await getPrisma().$transaction(async tx => {
		const locked = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM it_assets WHERE id = ${id} AND deleted_at IS NULL FOR UPDATE`;
		if (!locked.length || !await tx.itAsset.count({ where: { id, deletedAt: null, ...assetBranchWhere(branchId) } })) return 'not_found';
		if (await tx.itAssetAssignment.count({ where: { assetId: id, returnedAt: null, deletedAt: null } })) return 'referenced';
		const before = await readAssetFields(tx, id);
		await softDeleteAssetIpAddresses(tx, id);
		await softDeleteAssetCredentials(tx, id, actor.id);
		await tx.itAsset.update({ where: { id }, data: { deletedAt: new Date() } });
		await recordAssetChange(tx, id, actor.id, 'delete', before, null);
		await writeAuditLog(tx, actor.id, 'delete', 'it_asset', id);
		await auditApiKeyMutation(tx, locals, 'it_asset', id, 'delete');
		return 'deleted';
	}, { isolationLevel: 'ReadCommitted' });
	return result === 'referenced' ? failure(409, 'RESOURCE_IN_USE', 'The asset is currently assigned.') : result === 'not_found' ? failure(404, 'NOT_FOUND', 'Not found.') : success({ id, deleted: true });
}
