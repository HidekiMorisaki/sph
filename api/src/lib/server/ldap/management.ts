import { DN } from 'ldapts';
import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { requireSystemAdminApi,requireOperationApi,writeAuditLog } from '#lib/server/api/admin.js';
import type { AuthenticatedUser } from '#lib/server/auth/types.js';
import { failure,throwApiError } from '#lib/server/api/response.js';
import { CredentialOperationError } from './credential-operations.js';
import { directoryStoreClient } from './directory-client.js';
import { posixLoginName } from './posix.js';

export function ldapAdministrator(user: AuthenticatedUser|null,manage=false) {
	return requireOperationApi(requireSystemAdminApi(user),manage?'system.ldap.manage':'system.ldap.read');
}

export const ldapGroupSelection={id:true,groupKey:true,name:true,description:true,dn:true,gidNumber:true,sourceVersion:true,appliedVersion:true,
	createdAt:true,updatedAt:true,_count:{select:{members:{where:{deletedAt:null}}}}} satisfies Prisma.LdapGroupSelect;
type Group=Prisma.LdapGroupGetPayload<{select:typeof ldapGroupSelection}>;
export function ldapGroupData(group: Group) {
	const {_count,sourceVersion,appliedVersion,...fields}=group;
	return {...fields,version:String(sourceVersion),appliedVersion:String(appliedVersion),memberCount:_count.members,synchronizationPending:sourceVersion!==appliedVersion};
}

export function ldapManagementBody(value: unknown,keys: string[]): Record<string,unknown> {
	if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(key=>!keys.includes(key)))
		throwApiError(400,'VALIDATION_ERROR','Enter valid LDAP management fields.');
	return value as Record<string,unknown>;
}
export function ldapExpectedVersion(body: Record<string,unknown>) {
	if (typeof body.expectedVersion!=='string' || !/^[1-9][0-9]{0,18}$/.test(body.expectedVersion) || BigInt(body.expectedVersion)>9223372036854775807n)
		throwApiError(400,'VALIDATION_ERROR','A valid expectedVersion is required.');
	return BigInt(body.expectedVersion);
}
export function ldapGroupFields(body: Record<string,unknown>,create=false) {
	const fields:{name?:string;description?:string}={};
	if ('name' in body || create) {
		if (typeof body.name!=='string' || !body.name.trim() || body.name!==body.name.trim() || body.name.length>128 || /[\u0000-\u001f\u007f]/u.test(body.name))
			throwApiError(400,'VALIDATION_ERROR','Enter a group name between 1 and 128 characters.');
		fields.name=body.name;
	}
	if ('description' in body) {
		if (typeof body.description!=='string' || body.description.length>1024 || body.description.includes('\0'))
			throwApiError(400,'VALIDATION_ERROR','Enter a description of up to 1024 characters.');
		fields.description=body.description;
	}
	if (!create && !Object.keys(fields).length)throwApiError(400,'VALIDATION_ERROR','A group field is required.');
	return fields;
}
export async function ldapGroupDn(tx: Prisma.TransactionClient,name: string) {
	const settings=await tx.ldapSettings.findFirst({where:{settingsKey:'primary',deletedAt:null},select:{baseDn:true,posixEnabled:true}});
	if (!settings)throwApiError(409,'LDAP_CONFIGURATION_UNAVAILABLE','LDAP configuration is unavailable.');
	if(settings.posixEnabled && !posixLoginName(name))throwApiError(400,'LDAP_POSIX_INCOMPATIBLE_NAMES','Use a POSIX-compatible group name.');
	const raw=new DN().addPairRDN('cn',name).addPairRDN('ou','groups').toString()+','+settings.baseDn;
	const [dn]=await directoryStoreClient().normalize([raw]);
	if (dn.length>1024)throwApiError(400,'VALIDATION_ERROR','The group DN is too long.');
	return dn;
}
export async function lockLdapGroup(tx: Prisma.TransactionClient,id: number,expectedVersion: bigint) {
	await tx.$queryRaw`SELECT id FROM ldap_groups WHERE id=${id} FOR UPDATE`;
	const group=await tx.ldapGroup.findFirst({where:{id,deletedAt:null},select:ldapGroupSelection});
	if (!group)throwApiError(404,'NOT_FOUND','LDAP group was not found.');
	if (group.sourceVersion!==expectedVersion)throwApiError(409,'CONCURRENT_CHANGE','Reload the LDAP group and try again.');
	return group;
}
export async function changeLdapGroupMember(tx: Prisma.TransactionClient,input:{groupId:number;identityId:number;expectedVersion:bigint;remove:boolean;actorId:number}) {
	await lockLdapGroup(tx,input.groupId,input.expectedVersion);
	const where={groupId_identityId:{groupId:input.groupId,identityId:input.identityId}};
	if (input.remove) {
		await tx.ldapGroupMember.updateMany({where:{groupId:input.groupId,identityId:input.identityId,deletedAt:null},data:{deletedAt:new Date()}});
	} else {
		const identity=await tx.ldapIdentity.findFirst({where:{id:input.identityId,deletedAt:null,employee:{deletedAt:null}},select:{id:true}});
		if (!identity)throwApiError(404,'NOT_FOUND','LDAP identity was not found.');
		const existing=await tx.ldapGroupMember.findUnique({where});
		if (!existing)await tx.ldapGroupMember.create({data:{groupId:input.groupId,identityId:input.identityId}});
		else if (existing.deletedAt)await tx.ldapGroupMember.update({where,data:{deletedAt:null}});
	}
	await writeAuditLog(tx,input.actorId,input.remove?'remove_member':'add_member','ldap_group',input.groupId,{identityId:input.identityId});
	return ldapGroupData(await tx.ldapGroup.findUniqueOrThrow({where:{id:input.groupId},select:ldapGroupSelection}));
}
export function ldapManagementFailure(error: unknown) {
	if(error && typeof error==='object' && 'code' in error && error.code==='P2034')return failure(409,'CONCURRENT_CHANGE','Reload and try again.');
	if(error instanceof Error && error.message.includes('POSIX group names must be compatible'))return failure(400,'LDAP_POSIX_INCOMPATIBLE_NAMES','Use a POSIX-compatible group name.');
	if (error && typeof error==='object' && 'code' in error && error.code==='P2002')return failure(409,'LDAP_NAME_CONFLICT','The LDAP name or normalized DN is already in use.');
	if (error instanceof CredentialOperationError && error.code==='DIRECTORY_INVALID_DN')return failure(400,'VALIDATION_ERROR','Enter valid LDAP directory fields.');
	if (error instanceof CredentialOperationError)return failure(503,'LDAP_DIRECTORY_UNAVAILABLE','The LDAP directory could not validate the change. Try again.');
	throw error;
}
