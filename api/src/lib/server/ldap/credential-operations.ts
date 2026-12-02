import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '#lib/server/generated/prisma/client.js';
import { verifyPassword } from '#lib/server/auth/password-hash.js';
import { isStrongPassword } from '#lib/server/auth/password.js';
import { accountIsEligible } from '#lib/server/auth/account-eligibility.js';
import { writeAuditLog } from '#lib/server/audit.js';

type Subject = { subjectKey: string; dn: string };
type Marker = { version: number; operationKey: string | null };
export type CredentialStore = {
	inspect(subject: Subject): Promise<Marker>;
	apply(request: Subject & { operationKey: string; previousVersion: number; password: string; currentPassword?: string }): Promise<Marker>;
	verify(input: Subject & { version: number; password: string }): Promise<{ valid: boolean }>;
};
type OperationKind = 'migration' | 'password_change' | 'password_reset' | 'activation' | 'bootstrap';
type ChangeInput = { employeeId: number; actorId: number; kind: OperationKind; password: string; currentPassword?: string; operationKey?: string; invitationId?: number; bindingProof?: {subjectKey:string;version:number} };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TERMINAL_REJECTIONS = new Set(['PASSWORD_WEAK','PASSWORD_REUSED','PASSWORD_INCORRECT','PASSWORD_UNSUPPORTED','STORE_INVALID_REQUEST','INVITATION_INVALID','BIND_PROOF_INVALID']);

export class CredentialOperationError extends Error {
	constructor(public code: string) { super(code); }
}
function fail(code: string): never { throw new CredentialOperationError(code); }

async function employeeLock(database: Prisma.TransactionClient, employeeId: number) {
	await database.$queryRaw`SELECT id FROM employees WHERE id=${employeeId} FOR UPDATE`;
}

async function validateBindingProof(tx: Prisma.TransactionClient, input: ChangeInput, completed?: {previousVersion:number;nextVersion:number}) {
	if (!input.bindingProof) return;
	if (input.kind!=='password_change' || input.actorId!==input.employeeId) fail('BIND_PROOF_INVALID');
	const settings=await tx.ldapSettings.findUnique({where:{settingsKey:'primary'},select:{publicEnabled:true,deletedAt:true}});
	const identity=await tx.ldapIdentity.findUnique({where:{employeeId:input.employeeId},include:{employee:{select:{credentialProvider:true}}}});
	const versionMatches=identity && (identity.credentialVersion===input.bindingProof.version
		|| completed && completed.previousVersion===input.bindingProof.version && completed.nextVersion===identity.credentialVersion);
	if (!settings?.publicEnabled || settings.deletedAt || !identity || identity.deletedAt || identity.credentialState!=='ready'
		|| identity.directoryKey!==input.bindingProof.subjectKey || !versionMatches
		|| identity.employee.credentialProvider!=='ldap') fail('BIND_PROOF_INVALID');
}

async function validActivationInvitation(tx: Prisma.TransactionClient, invitationId: number, employeeId: number) {
	// Every credential path locks Employee before Invitation. Expiry is evaluated
	// at the current database clock, including after an external store request.
	await tx.$queryRaw`SELECT id FROM account_invitations WHERE id=${invitationId} FOR UPDATE`;
	const rows=await tx.$queryRaw<Array<{id:number}>>`
		SELECT invitation.id FROM account_invitations invitation JOIN employees employee ON employee.id=invitation.employee_id
		WHERE invitation.id=${invitationId} AND invitation.employee_id=${employeeId}
		 AND invitation.used_at IS NULL AND invitation.deleted_at IS NULL AND invitation.expires_at>clock_timestamp()
		 AND employee.account_status='unprovisioned' AND employee.deleted_at IS NULL AND employee.email=invitation.email_at_issue`;
	return rows.length===1;
}

async function reserve(database: PrismaClient, input: ChangeInput) {
	return database.$transaction(async tx => {
		await employeeLock(tx,input.employeeId);
		const employee = await tx.employee.findUnique({ where:{id:input.employeeId},select:{
			id:true,accountStatus:true,deletedAt:true,retiredAt:true,deletionScheduledOn:true,passwordHash:true,credentialProvider:true,
			roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}},
			ldapIdentity:{select:{id:true,directoryKey:true,dn:true,credentialVersion:true,credentialState:true,deletedAt:true}}
		} });
		if (!employee || !accountIsEligible(employee,['activation','bootstrap'].includes(input.kind))) fail('ACCOUNT_UNAVAILABLE');
		if (input.invitationId && !await validActivationInvitation(tx,input.invitationId,input.employeeId)) fail('INVITATION_INVALID');
		const identity=employee.ldapIdentity;
		if (!identity || identity.deletedAt) fail('DIRECTORY_NOT_READY');
		const operationKey=input.operationKey ?? randomUUID();
		const existing=await tx.ldapCredentialOperation.findUnique({where:{operationKey}});
		if (existing) {
			if (existing.deletedAt || existing.identityId!==identity.id || existing.actorEmployeeId!==input.actorId || existing.kind!==input.kind || existing.invitationId!==(input.invitationId??null) || existing.state==='failed') fail('OPERATION_CONFLICT');
			await validateBindingProof(tx,input,existing.state==='completed'?existing:undefined);
			return { operation:existing,subject:{subjectKey:identity.directoryKey,dn:identity.dn} };
		}
		await validateBindingProof(tx,input);
		if (['migration','password_change'].includes(input.kind) && input.actorId!==input.employeeId) fail('ACTOR_MISMATCH');
		if (input.kind==='migration') {
			if (employee.credentialProvider!=='legacy' || !employee.passwordHash || identity.credentialVersion!==0
				|| !await verifyPassword(input.password,employee.passwordHash)) fail('PASSWORD_INCORRECT');
		} else if (input.kind==='password_change') {
			if (employee.credentialProvider==='legacy') {
				if (input.bindingProof || identity.credentialVersion!==0 || !employee.passwordHash || !input.currentPassword
					|| !await verifyPassword(input.currentPassword,employee.passwordHash)) fail('PASSWORD_INCORRECT');
			} else if (employee.credentialProvider!=='ldap' || identity.credentialState!=='ready' || !input.currentPassword && !input.bindingProof) fail('PASSWORD_INCORRECT');
		}
		if (await tx.ldapCredentialOperation.findFirst({where:{identityId:identity.id,deletedAt:null,state:{in:['prepared','applied','needs_input']}},select:{id:true}})) fail('OPERATION_IN_PROGRESS');
		if (identity.credentialVersion>=2147483647) fail('CREDENTIAL_VERSION_EXHAUSTED');
		const operation=await tx.ldapCredentialOperation.create({data:{
			operationKey,identityId:identity.id,actorEmployeeId:input.actorId,previousProvider:employee.credentialProvider,
			invitationId:input.invitationId,
			kind:input.kind,previousVersion:identity.credentialVersion,nextVersion:identity.credentialVersion+1
		}});
		return {operation,subject:{subjectKey:identity.directoryKey,dn:identity.dn}};
	},{timeout:15000});
}

async function finalize(tx: Prisma.TransactionClient, operationKey: string) {
	const record=await tx.ldapCredentialOperation.findUnique({where:{operationKey},include:{identity:true}});
	if (!record?.identity || record.deletedAt || !record.actorEmployeeId) fail('OPERATION_CONFLICT');
	const operation=await tx.ldapCredentialOperation.findUniqueOrThrow({where:{operationKey},include:{identity:{include:{employee:{include:{roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}}}}}}}});
	if (operation.state==='completed') return {operationKey,version:operation.nextVersion};
	const identity=operation.identity!;
	if (!['prepared','applied','needs_input'].includes(operation.state) || identity.deletedAt
		|| identity.credentialVersion!==operation.previousVersion || identity.employee.credentialProvider!==operation.previousProvider) fail('OPERATION_CONFLICT');
	let activate=['activation','bootstrap'].includes(operation.kind) && identity.employee.accountStatus==='unprovisioned' && accountIsEligible(identity.employee,true);
	if (activate && operation.invitationId) {
		activate=accountIsEligible(identity.employee,true) && await validActivationInvitation(tx,operation.invitationId,identity.employeeId);
	}
	await tx.ldapCredentialOperation.update({where:{id:operation.id},data:{state:'completed',completedAt:new Date(),errorCode:null}});
	await tx.ldapIdentity.update({where:{id:identity.id},data:{credentialVersion:operation.nextVersion,credentialState:'ready'}});
	await tx.employee.update({where:{id:identity.employeeId},data:{credentialProvider:'ldap',passwordHash:null,
		...(activate?{accountStatus:'active' as const}:{})}});
	if (activate && operation.invitationId) {
		await tx.accountInvitation.update({where:{id:operation.invitationId},data:{usedAt:new Date()}});
		await tx.accountInvitation.updateMany({where:{employeeId:identity.employeeId,id:{not:operation.invitationId},usedAt:null,deletedAt:null},data:{deletedAt:new Date()}});
		await writeAuditLog(tx,identity.employeeId,'activate_account','employee',identity.employeeId,{invitationId:operation.invitationId});
	}
	await tx.session.updateMany({where:{employeeId:identity.employeeId,deletedAt:null},data:{deletedAt:new Date()}});
	await writeAuditLog(tx,operation.actorEmployeeId!,'common_credential_update','employee',identity.employeeId,{operationKey,kind:operation.kind,credentialVersion:operation.nextVersion});
	return {operationKey,version:operation.nextVersion};
}

async function reconcile(tx: Prisma.TransactionClient, store: CredentialStore, operationKey: string, rejection?: string) {
	const operation=await tx.ldapCredentialOperation.findUnique({where:{operationKey},include:{identity:true}});
	if (!operation?.identity || operation.deletedAt || operation.state==='failed') fail('OPERATION_CONFLICT');
	if (operation.state==='completed') return {operationKey,version:operation.nextVersion};
	const marker=await store.inspect({subjectKey:operation.identity.directoryKey,dn:operation.identity.dn});
	if (marker.operationKey===operationKey && marker.version===operation.nextVersion) return finalize(tx,operationKey);
	if (operation.invitationId && !await validActivationInvitation(tx,operation.invitationId,operation.identity.employeeId)) rejection='INVITATION_INVALID';
	const code=marker.version===operation.previousVersion
		? rejection && TERMINAL_REJECTIONS.has(rejection) ? rejection : 'CREDENTIAL_INPUT_REQUIRED'
		: 'STORE_GENERATION_MISMATCH';
	await tx.ldapCredentialOperation.update({where:{id:operation.id},data:{state:TERMINAL_REJECTIONS.has(code)?'failed':'needs_input',errorCode:code}});
	return {error:code};
}

async function lockOperation(tx: Prisma.TransactionClient, operationKey: string) {
	const record=await tx.ldapCredentialOperation.findUnique({where:{operationKey},include:{identity:true}});
	if (!record?.identity || record.deletedAt) fail('OPERATION_CONFLICT');
	await employeeLock(tx,record.identity.employeeId);
	return tx.ldapCredentialOperation.findUniqueOrThrow({where:{operationKey}});
}

export async function recoverEmployeeCredentialOperation(database: PrismaClient, store: CredentialStore, operationKey: string) {
	if (!UUID.test(operationKey)) fail('INVALID_REQUEST');
	const result=await database.$transaction(async tx=>{
		await lockOperation(tx,operationKey);
		return reconcile(tx,store,operationKey);
	},{timeout:30000});
	if ('error' in result) fail(result.error);
	return result;
}

// Callers authenticate and authorize the operation before invoking this service.
// Only operation metadata is durable. The journal is reserved in its own commit.
// A per-employee row lock then serializes external writes and finalization,
// including retries with the same operation UUID and recovery workers.
export async function changeEmployeeCredential(database: PrismaClient, store: CredentialStore, input: ChangeInput) {
	if (!Number.isInteger(input.employeeId) || input.employeeId<1 || !Number.isInteger(input.actorId) || input.actorId<1
		|| !['migration','password_change','password_reset','activation','bootstrap'].includes(input.kind)
		|| typeof input.password!=='string' || input.password.length>1024 || Buffer.byteLength(input.password)>4096
		|| input.password.includes('\0') || !isStrongPassword(input.password) || input.operationKey && !UUID.test(input.operationKey)) fail('INVALID_REQUEST');
	if (input.currentPassword!==undefined && (typeof input.currentPassword!=='string' || !input.currentPassword.length || input.currentPassword.length>1024 || Buffer.byteLength(input.currentPassword)>4096)) fail('INVALID_REQUEST');
	if (input.invitationId!==undefined && (!Number.isInteger(input.invitationId) || input.invitationId<1 || input.kind!=='activation' || input.actorId!==input.employeeId)) fail('INVALID_REQUEST');
	const {operation,subject}=await reserve(database,input);
	const result=await database.$transaction(async tx=>{
		const current=await lockOperation(tx,operation.operationKey);
		if (current.state==='completed') {
			if (!(await store.verify({...subject,version:current.nextVersion,password:input.password})).valid) return {error:'OPERATION_INPUT_MISMATCH'};
			return {operationKey:current.operationKey,version:current.nextVersion};
		}
		if (current.state==='failed') fail('OPERATION_CONFLICT');
		const employee=await tx.employee.findUniqueOrThrow({where:{id:input.employeeId},select:{credentialProvider:true,passwordHash:true,accountStatus:true,deletedAt:true,retiredAt:true,deletionScheduledOn:true,roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}}}});
		if (!accountIsEligible(employee,['activation','bootstrap'].includes(input.kind))) {
			// No external write has begun under this lock. Preserve an applied
			// generation for metadata recovery, and never reactivate a suspension.
			return {error:'ACCOUNT_UNAVAILABLE'};
		}
		if (input.kind==='password_change' && current.previousProvider==='legacy') {
			if (employee.credentialProvider!=='legacy' || !employee.passwordHash || !input.currentPassword
				|| !await verifyPassword(input.currentPassword,employee.passwordHash)) fail('PASSWORD_INCORRECT');
		}
		try {await validateBindingProof(tx,input);}
		catch(error) {
			if (!(error instanceof CredentialOperationError) || error.code!=='BIND_PROOF_INVALID') throw error;
			// Reconcile a prior uncertain attempt. A confirmed unwritten operation
			// can fail without blocking SPH login after public LDAP is disabled.
			await reconcile(tx,store,current.operationKey,'BIND_PROOF_INVALID');
			return {error:'BIND_PROOF_INVALID'};
		}
		if (current.invitationId && !await validActivationInvitation(tx,current.invitationId,input.employeeId)) {
			return reconcile(tx,store,current.operationKey,'INVITATION_INVALID');
		}
		try {
			const marker=await store.apply({...subject,operationKey:operation.operationKey,previousVersion:operation.previousVersion,password:input.password,
				...(input.kind==='password_change' && current.previousProvider==='ldap'?{currentPassword:input.currentPassword}:{})});
			if (marker.version!==operation.nextVersion || marker.operationKey!==operation.operationKey) fail('STORE_GENERATION_MISMATCH');
			return await finalize(tx,operation.operationKey);
		} catch (error) {
			// The marker proves whether a write committed despite a lost response.
			// An unavailable store leaves the reserved journal blocking stale binds.
			const code=error instanceof Error && 'code' in error && typeof error.code==='string'?error.code:'STORE_UNAVAILABLE';
			const recovered=await reconcile(tx,store,operation.operationKey,code);
			return code==='OPERATION_INPUT_MISMATCH'?{error:code}:recovered;
		}
	},{timeout:30000});
	if ('error' in result) fail(result.error);
	return result;
}

// Recovery uses only the durable operation marker. Lock Employee first, as in
// every interactive credential path. SKIP LOCKED avoids waiting behind a live
// password request and permits several API processes to share the same queue.
export async function recoverNextEmployeeCredentialOperation(database: PrismaClient, store: CredentialStore) {
	return database.$transaction(async tx=>{
		const due=await tx.$queryRaw<Array<{operationKey:string}>>`
			SELECT operation.operation_key AS "operationKey" FROM ldap_credential_operations operation
			JOIN ldap_identities identity ON identity.id=operation.identity_id
			JOIN employees employee ON employee.id=identity.employee_id
			WHERE operation.deleted_at IS NULL AND operation.state IN ('prepared','applied','needs_input')
			 AND operation.recovery_available_at<=clock_timestamp()
			ORDER BY operation.recovery_available_at,operation.id
			FOR UPDATE OF employee SKIP LOCKED LIMIT 1`;
		if (!due.length)return {processed:false};
		const operation=await tx.ldapCredentialOperation.findUniqueOrThrow({where:{operationKey:due[0].operationKey}});
		// Recheck after the Employee lock. A concurrent foreground request may
		// have completed while PostgreSQL was finding an unlocked candidate.
		if (operation.deletedAt || !['prepared','applied','needs_input'].includes(operation.state))return {processed:true};
		const attempts=Math.min(operation.recoveryAttempts+1,2147483647);
		let errorCode:string|undefined;
		try {
			const result=await reconcile(tx,store,operation.operationKey);
			if ('error' in result)errorCode=result.error;
		} catch (error) {
			if (!(error instanceof CredentialOperationError))throw error;
			errorCode=['STORE_UNAVAILABLE','OPERATION_CONFLICT'].includes(error.code)?error.code:'STORE_UNAVAILABLE';
		}
		const delay=errorCode==='CREDENTIAL_INPUT_REQUIRED' || errorCode==='STORE_GENERATION_MISMATCH' || errorCode==='OPERATION_CONFLICT'
			? 300000 : Math.min(5000*2**Math.min(attempts-1,6),300000);
		await tx.ldapCredentialOperation.update({where:{id:operation.id},data:{recoveryAttempts:attempts,
			recoveryAvailableAt:new Date(Date.now()+delay),...(errorCode?{errorCode}:{})}});
		return {processed:true,...(errorCode?{errorCode}:{})};
	},{timeout:30000});
}
