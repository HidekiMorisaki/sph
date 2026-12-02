import { ldapAdministrator,ldapManagementBody,ldapManagementFailure } from '#lib/server/ldap/management.js';
import { ldapLimitMaximums,ldapSettingsFields,validatePosixSettings } from '#lib/server/ldap/settings-management.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { success,failure } from '#lib/server/api/response.js';
import { commonCredentialStoreConfigured,observeCommonCredentialStore } from '#lib/server/ldap/credential-store-client.js';
import { getPrisma } from '#lib/server/prisma.js';

export async function GET({locals}:import('./$types').RequestEvent) {
 ldapAdministrator(locals.user);
 const database=getPrisma();
 const [settings,identities,synchronization,operations]=await database.$transaction([
  database.ldapSettings.findFirst({where:{settingsKey:'primary',deletedAt:null},select:{publicEnabled:true,baseDn:true,revision:true,searchSizeLimit:true,searchTimeLimitSeconds:true,connectionLimit:true,pageSizeLimit:true,publicAttributes:true,kerberosEnabled:true,kerberosRealm:true,kerberosServicePrincipal:true,certificateNotAfter:true,posixEnabled:true,posixUidStart:true,posixGidStart:true,posixHomePattern:true,posixShell:true,posixPrimaryGroupId:true}}),
  database.ldapIdentity.groupBy({by:['credentialState'],where:{deletedAt:null},_count:true}),
  database.ldapSyncEvent.groupBy({by:['state'],where:{deletedAt:null},_count:true}),
  database.ldapCredentialOperation.groupBy({by:['state'],where:{deletedAt:null},_count:true})
 ]);
 if(!settings)return failure(404,'NOT_FOUND','LDAP configuration was not found.');
 const configured=commonCredentialStoreConfigured();
 let runtime:Awaited<ReturnType<typeof observeCommonCredentialStore>>|null=null;
 if(configured){try{runtime=await observeCommonCredentialStore();}catch{}}
 const configurationFields=['baseDn','searchSizeLimit','searchTimeLimitSeconds','connectionLimit','pageSizeLimit'] as const;
 const configurationSynchronized=runtime?configurationFields.every(key=>settings[key]===runtime![key]):null;
 const kerberos=runtime?.externalKerberos;
 const kerberosSettings=kerberos===undefined?{}:{kerberosEnabled:kerberos!==null,kerberosRealm:kerberos?.realm??null,kerberosServicePrincipal:kerberos?.servicePrincipal??null};
 return success({...settings,...kerberosSettings,certificateNotAfter:runtime?.certificateNotAfter??settings.certificateNotAfter,credentialStoreConfigured:configured,credentialStoreAvailable:configured?Boolean(runtime):null,appliedConfiguration:runtime,configurationSynchronized,identityCounts:Object.fromEntries(identities.map(row=>[row.credentialState,row._count])),synchronizationCounts:Object.fromEntries(synchronization.map(row=>[row.state,row._count])),credentialOperationCounts:Object.fromEntries(operations.map(row=>[row.state,row._count]))});
}

export async function PATCH({locals,request}:import('./$types').RequestEvent) {
 const actor=ldapAdministrator(locals.user,true);
 const body=ldapManagementBody(await request.json().catch(()=>null),['expectedRevision','publicEnabled','publicAttributes','posixEnabled','posixUidStart','posixGidStart','posixHomePattern','posixShell','posixPrimaryGroupId',...Object.keys(ldapLimitMaximums)]);
 if(typeof body.expectedRevision!=='number' || !Number.isInteger(body.expectedRevision) || body.expectedRevision<1)return failure(400,'VALIDATION_ERROR','A valid expectedRevision is required.');
 const fields=ldapSettingsFields(body);
 try{return await getPrisma().$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM ldap_settings WHERE settings_key='primary' FOR UPDATE`;
  const before=await tx.ldapSettings.findFirst({where:{settingsKey:'primary',deletedAt:null}});
  if(!before)return failure(404,'NOT_FOUND','LDAP configuration was not found.');
  if(before.revision!==body.expectedRevision)return failure(409,'CONCURRENT_CHANGE','Reload LDAP settings and try again.');
  // Validate a merged scalar snapshot before writing or enqueueing projections.
  const candidate={...before,...body,expectedRevision:undefined};
  await validatePosixSettings(tx,candidate as typeof before);
  const after=await tx.ldapSettings.update({where:{id:before.id},data:fields});
  await writeAuditLog(tx,actor.id,'update','ldap_settings',before.id,{fields:Object.keys(fields),revision:after.revision});
  return success({revision:after.revision});
 },{timeout:30000});}catch(error){return ldapManagementFailure(error);}
}
