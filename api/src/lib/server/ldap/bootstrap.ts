import { accountIsEligible } from '#lib/server/auth/account-eligibility.js';
import { PrismaClient } from '#lib/server/generated/prisma/client.js';
import { SerialPrismaPg } from '#lib/server/serial-prisma-pg.js';
import { commonCredentialStore,observeCommonCredentialStore } from './credential-store-client.js';
import { directoryStoreClient } from './directory-client.js';
import { changeEmployeeCredential } from './credential-operations.js';
import { initializeLdapIdentities, synchronizeLdapEmployee } from './synchronization.js';

export async function initializeLdapSettings() {
    const expected=process.env.SPH_LDAP_BASE_DN;
    if(!expected)return;
    const runtime=await observeCommonCredentialStore();
    if(runtime.baseDn!==expected)throw new Error('The LDAP installation Base DN differs.');
    const database=new PrismaClient({adapter:new SerialPrismaPg({connectionString:process.env.DATABASE_URL,options:'-c timezone=UTC'})});
    try {
        await database.$transaction(async tx=>{
            await tx.$queryRaw`SELECT id FROM ldap_settings WHERE settings_key='primary' FOR UPDATE`;
            const settings=await tx.ldapSettings.findUniqueOrThrow({where:{settingsKey:'primary'}});
            if(settings.deletedAt)throw new Error('LDAP configuration is unavailable.');
            if(settings.baseDn!==expected){
                const owners=await Promise.all([tx.ldapIdentity.count(),tx.ldapGroup.count(),tx.ldapServiceAccount.count()]);
                if(owners.some(count=>count>0))throw new Error('An initialized LDAP directory uses another Base DN.');
            }
            await tx.ldapSettings.update({where:{id:settings.id},data:{baseDn:expected,certificateNotAfter:new Date(runtime.certificateNotAfter)}});
        });
        await initializeLdapIdentities(database,directoryStoreClient());
    } finally {await database.$disconnect();}
}

export async function completeInitialAdministrator(employeeId: number,operationKey: string,password: string) {
    const database=new PrismaClient({adapter:new SerialPrismaPg({connectionString:process.env.DATABASE_URL,options:'-c timezone=UTC'})});
    try {
        const rows=await database.$queryRaw<Array<{employeeId:number;operationKey:string;completedAt:Date|null}>>`
            SELECT employee_id AS "employeeId",operation_key AS "operationKey",completed_at AS "completedAt"
            FROM initial_account_bootstraps WHERE bootstrap_key='primary' AND deleted_at IS NULL`;
        const bootstrap=rows[0];
        if (!bootstrap || bootstrap.employeeId!==employeeId || bootstrap.operationKey!==operationKey)
            throw new Error('Initial administrator operation is unavailable.');
        if (bootstrap.completedAt)return;
        const directory=directoryStoreClient();
        await synchronizeLdapEmployee(database,directory,employeeId);
        await changeEmployeeCredential(database,commonCredentialStore(),{employeeId,actorId:employeeId,kind:'bootstrap',password,operationKey});
        await synchronizeLdapEmployee(database,directory,employeeId);
        const employee=await database.employee.findUniqueOrThrow({where:{id:employeeId},include:{roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}}}});
        if (!accountIsEligible(employee) || employee.credentialProvider!=='ldap')throw new Error('Initial administrator is unavailable.');
        await database.$executeRaw`
            UPDATE initial_account_bootstraps SET completed_at=clock_timestamp(),updated_at=clock_timestamp()
            WHERE bootstrap_key='primary' AND employee_id=${employeeId} AND operation_key=${operationKey}::uuid AND deleted_at IS NULL`;
    } finally {await database.$disconnect();}
}
