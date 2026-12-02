import { ldapAdministrator } from '#lib/server/ldap/management.js';
import { parseId } from '#lib/server/api/database.js';
import { parseListQuery,listMeta } from '#lib/server/api/query.js';
import { success,failure } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({locals,params,url}:import('./$types').RequestEvent) {
 ldapAdministrator(locals.user);
 const id=parseId(params.id);
 if(!id || !await getPrisma().ldapGroup.findFirst({where:{id,deletedAt:null},select:{id:true}}))return failure(404,'NOT_FOUND','LDAP group was not found.');
 const query=parseListQuery(url,['identityId','createdAt'] as const,'identityId');
 const where={groupId:id,deletedAt:null};
 const [total,members]=await getPrisma().$transaction([
  getPrisma().ldapGroupMember.count({where}),
  getPrisma().ldapGroupMember.findMany({where,select:{identityId:true,createdAt:true,identity:{select:{directoryKey:true,employeeId:true,dn:true,deletedAt:true,credentialState:true,employee:{select:{employeeCode:true,firstName:true,lastName:true,deletedAt:true}}}}},orderBy:[{[query.sortBy]:query.sortOrder},{id:'asc'}],skip:query.offset,take:query.limit})
 ]);
 return success(members,200,listMeta(query,members.length,total));
}
