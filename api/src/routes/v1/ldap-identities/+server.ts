import { ldapAdministrator } from '#lib/server/ldap/management.js';
import { parseListQuery,parseSearch,listMeta } from '#lib/server/api/query.js';
import { success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({locals,url}:import('./$types').RequestEvent) {
 ldapAdministrator(locals.user);
 const query=parseListQuery(url,['id','createdAt'] as const,'id'),search=parseSearch(url);
 const where={deletedAt:null,employee:{deletedAt:null,...(search?{OR:[{employeeCode:{contains:search,mode:'insensitive' as const}},{username:{contains:search,mode:'insensitive' as const}},{firstName:{contains:search,mode:'insensitive' as const}},{lastName:{contains:search,mode:'insensitive' as const}}]}:{})}};
 const [total,identities]=await getPrisma().$transaction([
  getPrisma().ldapIdentity.count({where}),
  getPrisma().ldapIdentity.findMany({where,select:{id:true,directoryKey:true,employeeId:true,dn:true,credentialState:true,createdAt:true,employee:{select:{employeeCode:true,username:true,firstName:true,lastName:true,accountStatus:true}}},orderBy:[{[query.sortBy]:query.sortOrder},{id:'asc'}],skip:query.offset,take:query.limit})
 ]);
 return success(identities,200,listMeta(query,identities.length,total));
}
