import type { Prisma, PrismaClient } from '#lib/server/generated/prisma/client.js';
import { CredentialOperationError } from './credential-operations.js';

export function posixLoginName(value: string) {
	return value.length>0 && value!=='.' && value!=='..' && !/[^\x21-\x7e]|[:/\\]/u.test(value);
}

export function posixAbsolutePath(value: string) {
	return value.startsWith('/') && !/[^\x20-\x7e]|:/u.test(value)
		&& !value.split('/').some(segment=>segment==='.' || segment==='..');
}

export function posixHomeDirectory(pattern: string,uid: string,uidNumber: number) {
	if (!posixLoginName(uid))throw new CredentialOperationError('DIRECTORY_POSIX_NAME');
	if (/[{}]/u.test(pattern.replace(/\{uid(?:Number)?\}/gu,'')))throw new CredentialOperationError('DIRECTORY_POSIX_PATH');
	const home=pattern.replace(/\{uid(?:Number)?\}/gu,token=>token==='{uid}'?uid:String(uidNumber));
	if (home.length>1024 || !posixAbsolutePath(home))
		throw new CredentialOperationError('DIRECTORY_POSIX_PATH');
	return home;
}

async function reserveNumber(tx: Prisma.TransactionClient,kind: 'uid'|'gid',start: number) {
	const [result]=await tx.$queryRaw<Array<{value:number}>>`SELECT sph_ldap_reserve_posix_number(${kind},${start}::integer) AS value`;
	return result.value;
}

async function reserveGroup(tx: Prisma.TransactionClient,id: number,start: number) {
	await tx.$queryRaw`SELECT id FROM ldap_groups WHERE id=${id} FOR UPDATE`;
	const group=await tx.ldapGroup.findUniqueOrThrow({where:{id}});
	if (group.gidNumber!==null)return group.gidNumber;
	const gidNumber=await reserveNumber(tx,'gid',start);
	await tx.ldapGroup.update({where:{id},data:{gidNumber}});
	return gidNumber;
}

// This transaction deliberately ends before the caller writes LDAP. A lost LDAP
// reply must leave the number assigned to the same owner for every later retry.
export async function reserveLdapPosixIdentifiers(database: PrismaClient,input: {employeeId:number}|{groupKey:string}) {
	return database.$transaction(async tx=>{
		await tx.$queryRaw`SELECT id FROM ldap_settings WHERE settings_key='primary' FOR SHARE`;
		const settings=await tx.ldapSettings.findUniqueOrThrow({where:{settingsKey:'primary'}});
		if (!settings.posixEnabled || settings.deletedAt)return;
		if ('groupKey' in input) {
			const group=await tx.ldapGroup.findUnique({where:{groupKey:input.groupKey},select:{id:true,deletedAt:true}});
			if (group && !group.deletedAt)await reserveGroup(tx,group.id,settings.posixGidStart);
			return;
		}
		await tx.$queryRaw`SELECT id FROM employees WHERE id=${input.employeeId} FOR UPDATE`;
		const identity=await tx.ldapIdentity.findUnique({where:{employeeId:input.employeeId},include:{employee:{select:{username:true,employeeCode:true}}}});
		if (!identity || identity.deletedAt)return;
		const uid=identity.employee.username??identity.employee.employeeCode;
		if (!posixLoginName(uid))throw new CredentialOperationError('DIRECTORY_POSIX_NAME');
		if (!settings.posixPrimaryGroupId)throw new CredentialOperationError('DIRECTORY_POSIX_PRIMARY_GROUP');
		const primary=await tx.ldapGroup.findFirst({where:{id:settings.posixPrimaryGroupId,deletedAt:null},select:{id:true}});
		if (!primary)throw new CredentialOperationError('DIRECTORY_POSIX_PRIMARY_GROUP');
		const gidNumber=await reserveGroup(tx,primary.id,settings.posixGidStart);
		const uidNumber=identity.uidNumber??await reserveNumber(tx,'uid',settings.posixUidStart);
		posixHomeDirectory(settings.posixHomePattern,uid,uidNumber);
		if (identity.uidNumber!==uidNumber || identity.gidNumber!==gidNumber)
			await tx.ldapIdentity.update({where:{id:identity.id},data:{uidNumber,gidNumber}});
	},{timeout:30000});
}
