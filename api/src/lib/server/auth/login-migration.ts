import type { PrismaClient } from '#lib/server/generated/prisma/client.js';
import { isStrongPassword } from './password.js';
import { changeEmployeeCredential, CredentialOperationError, type CredentialStore } from '#lib/server/ldap/credential-operations.js';
import { ensureLdapEmployeeProjected } from '#lib/server/ldap/synchronization.js';

async function requirePasswordReset(database: PrismaClient, employeeId: number, identityId: number) {
	await database.$transaction(async tx=>{
		await tx.$queryRaw`SELECT id FROM employees WHERE id=${employeeId} FOR UPDATE`;
		await tx.ldapIdentity.updateMany({where:{id:identityId,credentialVersion:0,deletedAt:null,
			employee:{credentialProvider:'legacy'},credentialState:{in:['legacy','reset_required']}},data:{credentialState:'reset_required'}});
	});
}

// Login has already verified the legacy password. The coordinator verifies it
// again under its own lock and commits the metadata-only recovery journal.
export async function migrateLegacyLogin(database: PrismaClient, store: CredentialStore, employeeId: number, password: string) {
	const currentEmployee=()=>database.employee.findUniqueOrThrow({where:{id:employeeId},select:{
		credentialProvider:true,
		ldapIdentity:{select:{id:true,deletedAt:true,appliedVersion:true,
			credentialOperations:{where:{deletedAt:null,state:{in:['prepared','applied','needs_input']}},select:{operationKey:true,kind:true,actorEmployeeId:true,previousProvider:true}}}}
	}});
	let employee=await currentEmployee();
	if (employee.credentialProvider!=='legacy') return false;
	if (!employee.ldapIdentity?.deletedAt && !employee.ldapIdentity?.appliedVersion) {
		try { await ensureLdapEmployeeProjected(database,employeeId); }
		catch (error) {
			// Projection precedes reservation of a credential operation.
			// A legacy account can still sign in during a directory outage.
			if (error instanceof CredentialOperationError && error.code==='STORE_UNAVAILABLE') return false;
			throw error;
		}
		employee=await currentEmployee();
		if (employee.credentialProvider!=='legacy') return false;
	}
	const identity=employee.ldapIdentity;
	if (!identity || identity.deletedAt || identity.appliedVersion<1n) return false;
	const pending=identity.credentialOperations;
	if (pending.length && (pending.length!==1 || pending[0].kind!=='migration'
		|| pending[0].actorEmployeeId!==employeeId || pending[0].previousProvider!=='legacy')) throw new CredentialOperationError('OPERATION_IN_PROGRESS');
	if (!isStrongPassword(password) || password.includes('\0')) {
		await requirePasswordReset(database,employeeId,identity.id);
		return true;
	}
	try {
		await changeEmployeeCredential(database,store,{employeeId,actorId:employeeId,kind:'migration',password,
			...(pending.length?{operationKey:pending[0].operationKey}:{})});
		return false;
	} catch (error) {
		if (!(error instanceof CredentialOperationError) || !['PASSWORD_UNSUPPORTED','PASSWORD_WEAK'].includes(error.code)) throw error;
		await requirePasswordReset(database,employeeId,identity.id);
		return true;
	}
}
