import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { accountIsEligible } from './account-eligibility.js';
import { commonCredentialStore } from '#lib/server/ldap/credential-store-client.js';
import { CredentialOperationError } from '#lib/server/ldap/credential-operations.js';
import { verifyPassword } from './session.js';

// All password reauthentication uses the owning provider. Migrated accounts
// retain no legacy verifier, including during an LDAP service outage.
export async function verifyEmployeePassword(database: Prisma.TransactionClient, employeeId: number, password: string, allowPendingMigration = false) {
	if (typeof password!=='string' || !password.length || password.length>1024 || Buffer.byteLength(password)>4096) return false;
	const employee=await database.employee.findUnique({where:{id:employeeId},select:{
		credentialProvider:true,passwordHash:true,accountStatus:true,deletedAt:true,retiredAt:true,deletionScheduledOn:true,
		roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}},
		ldapIdentity:{select:{directoryKey:true,dn:true,deletedAt:true,credentialState:true,credentialVersion:true,
			credentialOperations:{where:{deletedAt:null,state:{in:['prepared','applied','needs_input']}},select:{kind:true,actorEmployeeId:true,previousProvider:true}}}}
	}});
	if (!employee || !accountIsEligible(employee)) return false;
	const pending=employee.ldapIdentity?.credentialOperations ?? [];
	const resumableMigration=allowPendingMigration && employee.credentialProvider==='legacy' && pending.length===1
		&& pending[0].kind==='migration' && pending[0].actorEmployeeId===employeeId && pending[0].previousProvider==='legacy';
	if (pending.length && !resumableMigration) throw new CredentialOperationError('OPERATION_IN_PROGRESS');
	if (employee.credentialProvider==='legacy') return Boolean(employee.passwordHash && await verifyPassword(password,employee.passwordHash));
	if (password.includes('\0')) return false;
	const identity=employee.ldapIdentity;
	if (employee.credentialProvider!=='ldap' || !identity || identity.deletedAt || identity.credentialState!=='ready' || identity.credentialVersion<1) return false;
	const result=await commonCredentialStore().verify({subjectKey:identity.directoryKey,dn:identity.dn,version:identity.credentialVersion,password});
	return result.valid;
}
