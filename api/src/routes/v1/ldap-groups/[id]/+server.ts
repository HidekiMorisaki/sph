import { ldapAdministrator,ldapGroupSelection,ldapGroupData,ldapManagementBody,ldapExpectedVersion,ldapGroupFields,ldapGroupDn,lockLdapGroup,ldapManagementFailure } from '#lib/server/ldap/management.js';
import { parseId } from '#lib/server/api/database.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { success,failure } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({locals,params}:import('./$types').RequestEvent) {
 ldapAdministrator(locals.user);
 const id=parseId(params.id);
 const group=id?await getPrisma().ldapGroup.findFirst({where:{id,deletedAt:null},select:ldapGroupSelection}):null;
 return group?success(ldapGroupData(group)):failure(404,'NOT_FOUND','LDAP group was not found.');
}
export async function PATCH({locals,params,request}:import('./$types').RequestEvent) {
 const actor=ldapAdministrator(locals.user,true),id=parseId(params.id);
 if(!id)return failure(404,'NOT_FOUND','LDAP group was not found.');
 const body=ldapManagementBody(await request.json().catch(()=>null),['name','description','expectedVersion']);
 const version=ldapExpectedVersion(body),fields=ldapGroupFields(body);
 try {
  return await getPrisma().$transaction(async tx=>{
   const before=await lockLdapGroup(tx,id,version);
   const dn=fields.name && fields.name!==before.name?await ldapGroupDn(tx,fields.name):before.dn;
   const group=await tx.ldapGroup.update({where:{id},data:{...fields,dn},select:ldapGroupSelection});
   await writeAuditLog(tx,actor.id,'update','ldap_group',id,{before:{name:before.name,description:before.description},after:fields});
   return success(ldapGroupData(group));
  },{timeout:30000});
 } catch(error){return ldapManagementFailure(error);}
}
export async function DELETE({locals,params,request}:import('./$types').RequestEvent) {
 const actor=ldapAdministrator(locals.user,true),id=parseId(params.id);
 if(!id)return failure(404,'NOT_FOUND','LDAP group was not found.');
 const body=ldapManagementBody(await request.json().catch(()=>null),['expectedVersion']);
 const version=ldapExpectedVersion(body);
 return getPrisma().$transaction(async tx=>{
  await lockLdapGroup(tx,id,version);
  if(await tx.ldapSettings.count({where:{posixEnabled:true,posixPrimaryGroupId:id,deletedAt:null}}))
   return failure(409,'LDAP_POSIX_PRIMARY_GROUP','Choose another POSIX primary group before deleting this group.');
  const deletedAt=new Date();
  await tx.ldapGroupMember.updateMany({where:{groupId:id,deletedAt:null},data:{deletedAt}});
  await tx.ldapGroup.update({where:{id},data:{deletedAt}});
  await writeAuditLog(tx,actor.id,'delete','ldap_group',id);
  return success({id,deleted:true});
 },{timeout:30000});
}
