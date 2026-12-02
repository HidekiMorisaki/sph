import { ldapAdministrator,ldapManagementBody,ldapExpectedVersion,changeLdapGroupMember } from '#lib/server/ldap/management.js';
import { parseId } from '#lib/server/api/database.js';
import { success,failure } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
import type {RequestEvent} from './$types';

async function change({locals,params,request}:RequestEvent,remove:boolean) {
 const actor=ldapAdministrator(locals.user,true),groupId=parseId(params.id),identityId=parseId(params.identityId);
 if(!groupId || !identityId)return failure(404,'NOT_FOUND','LDAP membership was not found.');
 const body=ldapManagementBody(await request.json().catch(()=>null),['expectedVersion']);
 const expectedVersion=ldapExpectedVersion(body);
 const result=await getPrisma().$transaction(tx=>changeLdapGroupMember(tx,{groupId,identityId,expectedVersion,remove,actorId:actor.id}),{timeout:30000});
 return success(result);
}
export const PUT=(event:RequestEvent)=>change(event,false);
export const DELETE=(event:RequestEvent)=>change(event,true);
