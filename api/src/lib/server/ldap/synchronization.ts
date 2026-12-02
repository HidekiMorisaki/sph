import { randomUUID } from 'node:crypto';
import { DN } from 'ldapts';
import type { Prisma, PrismaClient } from '#lib/server/generated/prisma/client.js';
import { accountIsEligible } from '#lib/server/auth/account-eligibility.js';
import { CredentialOperationError } from './credential-operations.js';
import { directoryStoreClient, type DirectoryProjection, type DirectoryStore } from './directory-client.js';
import { posixHomeDirectory, reserveLdapPosixIdentifiers } from './posix.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const employeeSelection={
	id:true,employeeCode:true,username:true,firstName:true,middleName:true,lastName:true,email:true,
	accountStatus:true,credentialProvider:true,deletedAt:true,retiredAt:true,deletionScheduledOn:true,
	branch:{select:{name:true,deletedAt:true}},
	roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}},
	departmentAssignments:{where:{deletedAt:null,department:{deletedAt:null}},select:{department:{select:{name:true}}}},
	positionAssignments:{where:{deletedAt:null,position:{deletedAt:null}},select:{position:{select:{name:true}}}}
} satisfies Prisma.EmployeeSelect;

function employeeDn(uid: string,baseDn: string) {
	return new DN().addPairRDN('uid',uid).addPairRDN('ou','people').toString()+','+baseDn;
}

// Pagination is independent of the public REST list limit. Native LDAP performs
// normalization so collision checks use the actual server's matching rules.
export async function initializeLdapIdentities(database: PrismaClient,store: DirectoryStore) {
	const settings=await database.ldapSettings.findUniqueOrThrow({where:{settingsKey:'primary'}});
	const names=new Map<string,number>();
	let after=0;
	let count=0;
	for(;;) {
		const employees=await database.employee.findMany({where:{id:{gt:after},deletedAt:null},orderBy:{id:'asc'},take:100,select:{id:true,username:true,employeeCode:true}});
		if(!employees.length)break;
		const normalized=await store.normalize(employees.map(employee=>employeeDn(employee.username??employee.employeeCode,settings.baseDn)));
		for(const [index,employee] of employees.entries()) {
			if(names.has(normalized[index]))throw new CredentialOperationError('DIRECTORY_NAME_COLLISION');
			names.set(normalized[index],employee.id);
		}
		after=employees.at(-1)!.id;
	}
	for(const [dn,employeeId] of names) {
		await database.$transaction(async tx=>{
			await tx.$queryRaw`SELECT id FROM employees WHERE id=${employeeId} FOR UPDATE`;
			const employee=await tx.employee.findUniqueOrThrow({where:{id:employeeId},select:{deletedAt:true,username:true,employeeCode:true}});
			if(employee.deletedAt)return;
			const [current]=await store.normalize([employeeDn(employee.username??employee.employeeCode,settings.baseDn)]);
			if(current!==dn)throw new CredentialOperationError('DIRECTORY_SOURCE_CHANGED');
			await tx.ldapIdentity.upsert({where:{employeeId},create:{employeeId,dn},update:{}});
			count++;
		});
	}
	return {count};
}

async function employeeProjection(tx: Prisma.TransactionClient,key: string,store: DirectoryStore,settings: Prisma.LdapSettingsGetPayload<object>): Promise<{projection:DirectoryProjection;identityId:number;sourceVersion:bigint}|null> {
	const owner=await tx.ldapIdentity.findUnique({where:{directoryKey:key},select:{employeeId:true}});
	if(!owner)return null;
	await tx.$queryRaw`SELECT id FROM employees WHERE id=${owner.employeeId} FOR UPDATE`;
	const identity=await tx.ldapIdentity.findUniqueOrThrow({where:{directoryKey:key},include:{employee:{select:employeeSelection}}});
	const employee=identity.employee;
	const uid=employee.username??employee.employeeCode;
	if((await store.collision(uid,key)).collision)throw new CredentialOperationError('DIRECTORY_NAME_COLLISION');
	const [dn]=await store.normalize([employeeDn(uid,settings.baseDn)]);
	const fullName=[employee.firstName,employee.middleName,employee.lastName].filter(Boolean).join(' ');
	const projection:DirectoryProjection={
		subjectKey:key,dn,version:String(identity.sourceVersion),kind:'employee',
		deleted:Boolean(identity.deletedAt || !accountIsEligible(employee) || employee.credentialProvider!=='ldap' || identity.credentialState!=='ready'),
		attributes:{uid:[uid],cn:[fullName.trim()||uid],givenName:employee.firstName?[employee.firstName]:[],sn:[employee.lastName||employee.firstName||uid],mail:employee.email?[employee.email]:[],employeeNumber:[employee.employeeCode],
			ou:employee.departmentAssignments.map(assignment=>assignment.department.name),o:employee.branch.deletedAt?[]:[employee.branch.name],title:employee.positionAssignments.map(assignment=>assignment.position.name)}
	};
	if(settings.posixEnabled && !projection.deleted) {
		if(identity.uidNumber===null || identity.gidNumber===null)throw new CredentialOperationError('DIRECTORY_POSIX_RESERVATION');
		const primary=settings.posixPrimaryGroupId?await tx.ldapGroup.findUnique({where:{id:settings.posixPrimaryGroupId},select:{gidNumber:true,deletedAt:true}}):null;
		if(!primary || primary.deletedAt || primary.gidNumber!==identity.gidNumber)throw new CredentialOperationError('DIRECTORY_POSIX_RESERVATION');
		Object.assign(projection.attributes,{uidNumber:[String(identity.uidNumber)],gidNumber:[String(identity.gidNumber)],
			homeDirectory:[posixHomeDirectory(settings.posixHomePattern,uid,identity.uidNumber)],loginShell:[settings.posixShell]});
	}
	return {projection,identityId:identity.id,sourceVersion:identity.sourceVersion};
}

// Installation uses the same Employee projection and owner lock as outbox work.
export async function synchronizeLdapEmployee(database: PrismaClient,store: DirectoryStore,employeeId: number) {
	await reserveLdapPosixIdentifiers(database,{employeeId});
	return database.$transaction(async tx=>{
		await tx.$queryRaw`SELECT id FROM employees WHERE id=${employeeId} FOR UPDATE`;
		const settings=await tx.ldapSettings.findUniqueOrThrow({where:{settingsKey:'primary'}});
		if (settings.deletedAt)throw new CredentialOperationError('DIRECTORY_CONFIGURATION_PENDING');
		const employee=await tx.employee.findUniqueOrThrow({where:{id:employeeId},select:{username:true,employeeCode:true,deletedAt:true}});
		if (employee.deletedAt)throw new CredentialOperationError('ACCOUNT_UNAVAILABLE');
		const [dn]=await store.normalize([employeeDn(employee.username??employee.employeeCode,settings.baseDn)]);
		const identity=await tx.ldapIdentity.upsert({where:{employeeId},create:{employeeId,dn},update:{}});
		const target=await employeeProjection(tx,identity.directoryKey,store,settings);
		if (!target)throw new CredentialOperationError('DIRECTORY_NOT_READY');
		const result=await store.apply(target.projection);
		if (BigInt(result.version)!==target.sourceVersion)throw new CredentialOperationError('STORE_GENERATION_MISMATCH');
		await tx.ldapIdentity.update({where:{id:identity.id},data:{dn:result.dn,appliedVersion:target.sourceVersion}});
		return {subjectKey:identity.directoryKey,dn:result.dn};
	},{timeout:30000});
}

export async function ensureLdapEmployeeProjected(database: PrismaClient, employeeId: number) {
	const identity=await database.ldapIdentity.findUnique({where:{employeeId},select:{deletedAt:true,appliedVersion:true}});
	if (identity?.deletedAt) throw new CredentialOperationError('DIRECTORY_NOT_READY');
	if (!identity || identity.appliedVersion===0n) await synchronizeLdapEmployee(database,directoryStoreClient(),employeeId);
}

async function groupProjection(tx: Prisma.TransactionClient,key: string,store: DirectoryStore,settings: Prisma.LdapSettingsGetPayload<object>) {
	await tx.$queryRaw`SELECT id FROM ldap_groups WHERE group_key=${key}::uuid FOR UPDATE`;
	const group=await tx.ldapGroup.findUnique({where:{groupKey:key},include:{members:{where:{deletedAt:null},include:{identity:{include:{employee:{select:employeeSelection}}}}}}});
	if(!group)return null;
	if(settings.posixEnabled && !group.deletedAt && group.gidNumber===null)throw new CredentialOperationError('DIRECTORY_POSIX_RESERVATION');
	const [dn,posixDn]=await store.normalize(['groups','posix-groups'].map(ou=>new DN().addPairRDN('cn',group.name).addPairRDN('ou',ou).toString()+','+settings.baseDn));
	const eligibleMembers=group.members.filter(member=>!member.identity.deletedAt && member.identity.appliedVersion>0n
		&& member.identity.credentialState==='ready' && member.identity.employee.credentialProvider==='ldap' && accountIsEligible(member.identity.employee));
	const members=eligibleMembers.map(member=>member.identity.dn);
	const projection:DirectoryProjection={subjectKey:key,dn,version:String(group.sourceVersion),kind:'group',deleted:Boolean(group.deletedAt),attributes:{cn:[group.name],description:group.description?[group.description]:[],member:members}};
	let posixProjection:DirectoryProjection|null=null;
	if(group.gidNumber!==null) {
		posixProjection={subjectKey:group.posixDirectoryKey,dn:posixDn,version:String(group.sourceVersion),kind:'posix_group',
			deleted:Boolean(group.deletedAt || !settings.posixEnabled),attributes:{cn:[group.name],gidNumber:[String(group.gidNumber)],description:group.description?[group.description]:[],
				memberUid:eligibleMembers.filter(member=>member.identity.uidNumber!==null).map(member=>member.identity.employee.username??member.identity.employee.employeeCode)}};
	}
	return {projection,posixProjection,id:group.id,sourceVersion:group.sourceVersion};
}

async function serviceProjection(tx: Prisma.TransactionClient,key: string,store: DirectoryStore,baseDn: string) {
	await tx.$queryRaw`SELECT id FROM ldap_service_accounts WHERE account_key=${key}::uuid FOR UPDATE`;
	const service=await tx.ldapServiceAccount.findUnique({where:{accountKey:key}});
	if(!service)return null;
	const [dn]=await store.normalize([new DN().addPairRDN('cn',service.name).addPairRDN('ou','services').toString()+','+baseDn]);
	const projection:DirectoryProjection={subjectKey:key,dn,version:String(service.sourceVersion),kind:'service_account',deleted:Boolean(service.deletedAt || !service.enabled),attributes:{uid:[service.name],cn:[service.name],description:service.description?[service.description]:[]}};
	return {projection,id:service.id,sourceVersion:service.sourceVersion};
}

export async function processLdapSyncEvent(database: PrismaClient,store: DirectoryStore) {
	const leaseKey=randomUUID();
	const events=await database.$queryRaw<Array<{id:number}>>`
		WITH candidate AS (
			SELECT id FROM ldap_sync_events WHERE deleted_at IS NULL AND
			 ((state IN ('pending','failed') AND available_at<=clock_timestamp()) OR
			  (state='processing' AND leased_until<clock_timestamp()))
			ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
		)
		UPDATE ldap_sync_events event SET state='processing',lease_key=${leaseKey}::uuid,
		 leased_until=clock_timestamp()+interval '60 seconds',attempts=attempts+1,error_code=NULL
		FROM candidate WHERE event.id=candidate.id RETURNING event.id`;
	if(!events.length)return {processed:false};
	const id=events[0].id;
	try {
		const pending=await database.ldapSyncEvent.findUniqueOrThrow({where:{id}});
		if(pending.entityType==='employee') {
			const owner=await database.ldapIdentity.findUnique({where:{directoryKey:pending.entityKey},select:{employeeId:true}});
			if(owner)await reserveLdapPosixIdentifiers(database,{employeeId:owner.employeeId});
		} else if(pending.entityType==='group')await reserveLdapPosixIdentifiers(database,{groupKey:pending.entityKey});
		await database.$transaction(async tx=>{
			await tx.$queryRaw`SELECT id FROM ldap_sync_events WHERE id=${id} FOR UPDATE`;
			const event=await tx.ldapSyncEvent.findUniqueOrThrow({where:{id}});
			if(event.leaseKey!==leaseKey || event.state!=='processing')return;
			const settings=await tx.ldapSettings.findUniqueOrThrow({where:{settingsKey:'primary'}});
			if(event.entityType==='settings' && event.entityKey===settings.settingsKey) {
				// Settings changes queue their affected owner projections atomically.
				await tx.ldapSyncEvent.update({where:{id},data:{state:'completed',leasedUntil:null,leaseKey:null,errorCode:null}});
				return;
			}
			if(!['employee','group','service_account'].includes(event.entityType) || !uuid.test(event.entityKey))throw new CredentialOperationError('DIRECTORY_CONFIGURATION_PENDING');
			let synchronizedVersion=event.sourceVersion;
			if(event.entityType==='employee') {
				const target=await employeeProjection(tx,event.entityKey,store,settings);
				if(target) {
					const result=await store.apply(target.projection);
					if(BigInt(result.version)!==target.sourceVersion)throw new CredentialOperationError('STORE_GENERATION_MISMATCH');
					await tx.ldapIdentity.update({where:{id:target.identityId},data:{dn:result.dn,appliedVersion:target.sourceVersion}});
					synchronizedVersion=target.sourceVersion;
				}
			} else if(event.entityType==='group') {
				const target=await groupProjection(tx,event.entityKey,store,settings);
				if(target) {
					const result=await store.apply(target.projection);
					if(BigInt(result.version)!==target.sourceVersion)throw new CredentialOperationError('STORE_GENERATION_MISMATCH');
					if(target.posixProjection) {
						const posixResult=await store.apply(target.posixProjection);
						if(BigInt(posixResult.version)!==target.sourceVersion)throw new CredentialOperationError('STORE_GENERATION_MISMATCH');
					}
					await tx.ldapGroup.update({where:{id:target.id},data:{dn:result.dn,appliedVersion:target.sourceVersion}});
					synchronizedVersion=target.sourceVersion;
				}
			} else {
				const target=await serviceProjection(tx,event.entityKey,store,settings.baseDn);
				if(target) {
					const result=await store.apply(target.projection);
					if(BigInt(result.version)!==target.sourceVersion)throw new CredentialOperationError('STORE_GENERATION_MISMATCH');
					await tx.ldapServiceAccount.update({where:{id:target.id},data:{dn:result.dn,appliedVersion:target.sourceVersion}});
					synchronizedVersion=target.sourceVersion;
				}
			}
			await tx.ldapSyncEvent.update({where:{id},data:{state:'completed',leasedUntil:null,leaseKey:null,errorCode:null}});
			// One current projection also satisfies older pending generations for
			// this owner. Preserve active leases and every newer source change.
			await tx.ldapSyncEvent.updateMany({where:{entityType:event.entityType,entityKey:event.entityKey,sourceVersion:{lte:synchronizedVersion},state:{in:['pending','failed']},deletedAt:null},
				data:{state:'completed',leasedUntil:null,leaseKey:null,errorCode:null}});
		},{timeout:30000});
		return {processed:true};
	} catch(error) {
		const allowed=new Set(['DIRECTORY_NAME_COLLISION','DIRECTORY_INVALID_DN','DIRECTORY_DUPLICATE_IDENTITY','DIRECTORY_SOURCE_CHANGED','STORE_GENERATION_MISMATCH','DIRECTORY_POSIX_NAME','DIRECTORY_POSIX_PATH','DIRECTORY_POSIX_PRIMARY_GROUP','DIRECTORY_POSIX_RESERVATION','DIRECTORY_CONFIGURATION_PENDING']);
		const code=error instanceof CredentialOperationError && allowed.has(error.code)?error.code:'DIRECTORY_UNAVAILABLE';
		await database.ldapSyncEvent.updateMany({where:{id,leaseKey,state:'processing'},data:{state:'failed',leasedUntil:null,leaseKey:null,errorCode:code,availableAt:new Date(Date.now()+5000)}});
		return {processed:true,errorCode:code};
	}
}
