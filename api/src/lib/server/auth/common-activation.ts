import type { PrismaClient } from '#lib/server/generated/prisma/client.js';
import { changeEmployeeCredential, recoverEmployeeCredentialOperation, CredentialOperationError, type CredentialStore } from '#lib/server/ldap/credential-operations.js';
import { ensureLdapEmployeeProjected } from '#lib/server/ldap/synchronization.js';

export async function activateCommonAccount(database: PrismaClient, store: CredentialStore, tokenHash: string, password: string) {
	const invitation=await database.accountInvitation.findUnique({where:{tokenHash},select:{id:true,employeeId:true,usedAt:true,deletedAt:true}});
	if (!invitation || invitation.usedAt || invitation.deletedAt) throw new CredentialOperationError('INVITATION_INVALID');
	await ensureLdapEmployeeProjected(database,invitation.employeeId);
	let identity=await database.ldapIdentity.findUnique({where:{employeeId:invitation.employeeId},include:{credentialOperations:{where:{deletedAt:null,state:{in:['prepared','applied','needs_input']}}}}});
	if (!identity || identity.deletedAt || identity.appliedVersion<1n) throw new CredentialOperationError('DIRECTORY_NOT_READY');
	const pending=identity.credentialOperations;
	if (pending.length>1) throw new CredentialOperationError('OPERATION_IN_PROGRESS');
	if (pending.length && pending[0].invitationId!==invitation.id) {
		// A reissued invitation may follow an interrupted earlier activation.
		// Reconcile its marker first. An expired/revoked reservation can fail
		// before a write, or finish metadata while keeping the account inactive.
		if (pending[0].kind!=='activation' || !pending[0].invitationId) throw new CredentialOperationError('OPERATION_IN_PROGRESS');
		try { await recoverEmployeeCredentialOperation(database,store,pending[0].operationKey); }
		catch(error) { if (!(error instanceof CredentialOperationError) || error.code!=='INVITATION_INVALID') throw error; }
		identity=await database.ldapIdentity.findUniqueOrThrow({where:{id:identity.id},include:{credentialOperations:{where:{deletedAt:null,state:{in:['prepared','applied','needs_input']}}}}});
	}
	const operation=identity.credentialOperations[0];
	await changeEmployeeCredential(database,store,{employeeId:invitation.employeeId,actorId:invitation.employeeId,
		kind:'activation',password,invitationId:invitation.id,...(operation?{operationKey:operation.operationKey}:{})});
	const completed=await database.accountInvitation.findUniqueOrThrow({where:{id:invitation.id},include:{employee:{select:{accountStatus:true,credentialProvider:true}}}});
	if (!completed.usedAt || completed.employee.accountStatus!=='active' || completed.employee.credentialProvider!=='ldap') throw new CredentialOperationError('INVITATION_INVALID');
}
