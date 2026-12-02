import { ldapAdministrator,ldapGroupSelection,ldapGroupData,ldapManagementBody,ldapGroupFields,ldapGroupDn,ldapManagementFailure } from '#lib/server/ldap/management.js';
import { parseListQuery,parseSearch,listMeta } from '#lib/server/api/query.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({locals,url}:import('./$types').RequestEvent) {
 ldapAdministrator(locals.user);
 const query=parseListQuery(url,['id','name','description','createdAt','updatedAt'] as const,'name');
 const search=parseSearch(url);
 const where={deletedAt:null,...(search?{OR:[{name:{contains:search,mode:'insensitive' as const}},{description:{contains:search,mode:'insensitive' as const}}]}:{})};
 const [total,groups]=await getPrisma().$transaction([
  getPrisma().ldapGroup.count({where}),
  getPrisma().ldapGroup.findMany({where,select:ldapGroupSelection,orderBy:[{[query.sortBy]:query.sortOrder},...(query.sortBy==='id'?[]:[{id:'asc' as const}])],skip:query.offset,take:query.limit})
 ]);
 return success(groups.map(ldapGroupData),200,listMeta(query,groups.length,total));
}
export async function POST({locals,request}:import('./$types').RequestEvent) {
 const actor=ldapAdministrator(locals.user,true);
 const body=ldapManagementBody(await request.json().catch(()=>null),['name','description']);
 const fields=ldapGroupFields(body,true);
 try {
  const result=await getPrisma().$transaction(async tx=>{
   const dn=await ldapGroupDn(tx,fields.name!);
   const group=await tx.ldapGroup.create({data:{name:fields.name!,description:fields.description??'',dn},select:ldapGroupSelection});
   await writeAuditLog(tx,actor.id,'create','ldap_group',group.id,{name:group.name});
   return ldapGroupData(group);
  },{timeout:30000});
  return success(result,201);
 } catch(error){return ldapManagementFailure(error);}
}
