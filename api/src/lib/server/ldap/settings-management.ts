import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { throwApiError } from '#lib/server/api/response.js';
import { posixAbsolutePath, posixHomeDirectory } from './posix.js';

const attributes=['objectClass','uid','cn','givenName','sn','mail','employeeNumber','ou','o','title','description','memberOf','member',
	'uidNumber','gidNumber','homeDirectory','loginShell','memberUid','entryUUID'];

export const ldapLimitMaximums = {
	searchSizeLimit: 1000000,
	searchTimeLimitSeconds: 300,
	connectionLimit: 10000,
	pageSizeLimit: 500
} as const;

export function ldapSettingsFields(body: Record<string,unknown>) {
	const fields:Prisma.LdapSettingsUncheckedUpdateInput={};
	for(const key of ['publicEnabled','posixEnabled'] as const)if(key in body) {
		if(typeof body[key]!=='boolean')throwApiError(400,'VALIDATION_ERROR','Enter valid LDAP settings.');
		fields[key]=body[key];
	}
	for (const key of Object.keys(ldapLimitMaximums) as Array<keyof typeof ldapLimitMaximums>) {
		if (!(key in body)) continue;
		const value = body[key];
		if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > ldapLimitMaximums[key]) {
			throwApiError(400, 'VALIDATION_ERROR', 'Enter valid LDAP search, time, connection and page limits.');
		}
		fields[key] = value;
	}
	for(const key of ['posixUidStart','posixGidStart','posixPrimaryGroupId'] as const)if(key in body) {
		const value=body[key];
		if(key==='posixPrimaryGroupId' && value===null){fields[key]=null;continue;}
		if(typeof value!=='number' || !Number.isInteger(value) || value<(key==='posixPrimaryGroupId'?1:10000) || value>2147483647)
			throwApiError(400,'VALIDATION_ERROR','Enter a valid POSIX identifier range or primary group.');
		fields[key]=value;
	}
	for(const key of ['posixHomePattern','posixShell'] as const)if(key in body) {
		const value=body[key];
		if(typeof value!=='string' || value.length>(key==='posixShell'?255:1024) || !posixAbsolutePath(value))
			throwApiError(400,'VALIDATION_ERROR','POSIX paths must be absolute printable ASCII paths.');
		if(key==='posixHomePattern') {
			try{posixHomeDirectory(value,'validation-user',2147483647);}catch{throwApiError(400,'VALIDATION_ERROR','Use only {uid} and {uidNumber} in the home directory pattern.');}
		} else if(/[{}]/u.test(value))throwApiError(400,'VALIDATION_ERROR','Enter a literal login shell path.');
		fields[key]=value;
	}
	if('publicAttributes' in body) {
		const raw=body.publicAttributes;
		if(!Array.isArray(raw) || !raw.length || raw.length>attributes.length || raw.some(value=>typeof value!=='string' || !attributes.some(attribute=>attribute.toLowerCase()===value.toLowerCase())))
			throwApiError(400,'VALIDATION_ERROR','Select supported public LDAP attributes.');
		fields.publicAttributes=[...new Set(raw.map(value=>attributes.find(attribute=>attribute.toLowerCase()===value.toLowerCase())!))];
	}
	if(!Object.keys(fields).length)throwApiError(400,'VALIDATION_ERROR','An LDAP setting is required.');
	return fields;
}

export async function validatePosixSettings(tx: Prisma.TransactionClient,settings: Prisma.LdapSettingsGetPayload<object>) {
	if(!settings.posixEnabled)return;
	const primary=settings.posixPrimaryGroupId?(await tx.$queryRaw<Array<{id:number}>>`SELECT id FROM ldap_groups WHERE id=${settings.posixPrimaryGroupId} AND deleted_at IS NULL FOR SHARE`)[0]:null;
	if(!primary)throwApiError(400,'LDAP_POSIX_PRIMARY_GROUP','Choose an active LDAP primary group.');
	const invalidGroups=await tx.$queryRaw<Array<{id:number}>>`SELECT id FROM ldap_groups WHERE deleted_at IS NULL AND NOT sph_ldap_posix_name(name) LIMIT 1`;
	const invalidEmployees=await tx.$queryRaw<Array<{id:number}>>`SELECT id FROM employees WHERE deleted_at IS NULL AND NOT sph_ldap_posix_name(COALESCE(username,employee_code)) LIMIT 1`;
	if(invalidGroups.length || invalidEmployees.length)throwApiError(409,'LDAP_POSIX_INCOMPATIBLE_NAMES','Active LDAP login and group names must be compatible with POSIX records.');
	let after=0;
	for(;;) {
		const employees=await tx.employee.findMany({where:{id:{gt:after},deletedAt:null},orderBy:{id:'asc'},take:100,select:{id:true,username:true,employeeCode:true}});
		if(!employees.length)break;
		for(const employee of employees) {
			try{posixHomeDirectory(settings.posixHomePattern,employee.username??employee.employeeCode,2147483647);}catch{throwApiError(400,'VALIDATION_ERROR','The home directory pattern must produce valid paths for every LDAP login name.');}
		}
		after=employees.at(-1)!.id;
	}
	if(!posixAbsolutePath(settings.posixShell))throwApiError(400,'VALIDATION_ERROR','Enter valid POSIX paths.');
}
