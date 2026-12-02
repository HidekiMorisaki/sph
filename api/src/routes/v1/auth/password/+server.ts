import { requireAuthenticatedApi, writeAuditLog } from '#lib/server/api/admin.js';
import { failure, success } from '#lib/server/api/response.js';
import { isStrongPassword } from '#lib/server/auth/password.js';
import { hashPassword, SESSION_COOKIE_NAME } from '#lib/server/auth/session.js';
import { verifyEmployeePassword } from '#lib/server/auth/credential-provider.js';
import { getPrisma } from '#lib/server/prisma.js';
import { changeEmployeeCredential, CredentialOperationError } from '#lib/server/ldap/credential-operations.js';
import { commonCredentialStore, commonCredentialStoreConfigured } from '#lib/server/ldap/credential-store-client.js';
import { ensureLdapEmployeeProjected } from '#lib/server/ldap/synchronization.js';

export async function PATCH({ request, cookies, locals }: import('./$types').RequestEvent) {
	const actor = requireAuthenticatedApi(locals.user);
	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	const currentPassword = body?.currentPassword;
	const newPassword = body?.newPassword;
	const confirmation = body?.confirmation;
	if (typeof currentPassword !== 'string' || currentPassword.length === 0 || currentPassword.length > 1024) {
		return failure(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', [{ field: 'currentPassword', reason: 'Enter your current password.' }]);
	}
	if (typeof newPassword !== 'string' || newPassword.length > 1024 || newPassword.includes('\0') || !isStrongPassword(newPassword)) {
		return failure(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', [{ field: 'newPassword', reason: 'Use at least 12 characters with uppercase, lowercase, and numbers.' }]);
	}
	if (confirmation !== newPassword) {
		return failure(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', [{ field: 'confirmation', reason: 'The passwords do not match.' }]);
	}
	if (currentPassword === newPassword) {
		return failure(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', [{ field: 'newPassword', reason: 'Choose a password different from your current password.' }]);
	}

	const employee = await getPrisma().employee.findFirst({ where: { id: actor.id, deletedAt: null, accountStatus: 'active' }, select: { passwordHash: true,credentialProvider:true } });
	if (employee && (employee.credentialProvider==='ldap' || commonCredentialStoreConfigured())) {
		try {
			if (employee.credentialProvider==='legacy') await ensureLdapEmployeeProjected(getPrisma(),actor.id);
			const pending=await getPrisma().ldapCredentialOperation.findFirst({where:{actorEmployeeId:actor.id,kind:'password_change',deletedAt:null,state:{in:['prepared','applied','needs_input']},identity:{employeeId:actor.id}},select:{operationKey:true}});
			await changeEmployeeCredential(getPrisma(),commonCredentialStore(),{employeeId:actor.id,actorId:actor.id,kind:'password_change',password:newPassword,currentPassword,...(pending?{operationKey:pending.operationKey}:{})});
		} catch(error) {
			if(error instanceof CredentialOperationError && error.code==='PASSWORD_INCORRECT') return failure(400,'INVALID_CURRENT_PASSWORD','The current password is incorrect.',[{field:'currentPassword',reason:'The current password is incorrect.'}]);
			if(error instanceof CredentialOperationError && ['PASSWORD_REUSED','PASSWORD_UNSUPPORTED','PASSWORD_WEAK'].includes(error.code)) return failure(400,error.code,'Choose a different password.',[{field:'newPassword',reason:'Choose a different password.'}]);
			if(error instanceof CredentialOperationError && error.code==='OPERATION_INPUT_MISMATCH') return failure(409,error.code,'The previous password operation completed with a different password. Sign in with that password.');
			return failure(503,'SERVICE_UNAVAILABLE','The common credential service is not ready.');
		}
		cookies.delete(SESSION_COOKIE_NAME,{path:'/'});
		return success({passwordChanged:true,signedOut:true});
	}
	const passwordHash = await hashPassword(newPassword);
	let changed;
	try {
		changed=await getPrisma().$transaction(async tx=>{
			await tx.$queryRaw`SELECT id FROM employees WHERE id=${actor.id} FOR UPDATE`;
			const current=await tx.employee.findUnique({where:{id:actor.id},select:{credentialProvider:true}});
			if(current?.credentialProvider!=='legacy')return 'conflict';
			// Reverify after acquiring the same lock used by migration and other
			// password changes. A stale proof cannot overwrite a newer credential.
			if(!await verifyEmployeePassword(tx,actor.id,currentPassword))return 'invalid';
			await tx.employee.update({where:{id:actor.id},data:{passwordHash}});
			await tx.session.updateMany({where:{employeeId:actor.id,deletedAt:null},data:{deletedAt:new Date()}});
			await writeAuditLog(tx,actor.id,'change_password','employee',actor.id);
			return 'changed';
		});
	} catch(error) {
		if(!(error instanceof CredentialOperationError))throw error;
		return failure(503,'SERVICE_UNAVAILABLE','The common credential service is not ready.');
	}
	if(changed==='conflict')return failure(409,'CREDENTIAL_PROVIDER_CHANGED','Your credentials changed. Sign in again.');
	if(changed==='invalid')return failure(400,'INVALID_CURRENT_PASSWORD','The current password is incorrect.',[{field:'currentPassword',reason:'The current password is incorrect.'}]);
	cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
	return success({ passwordChanged: true, signedOut: true });
}
