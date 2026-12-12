// Independent migration job; no package manager or shell required at runtime.
import{spawnSync}from'node:child_process';import{fileURLToPath}from'node:url';
import {loadLdapApiEnvironment} from '../../ldap/api-environment.mjs';
import { apiKeyMigrationMatches } from './check-api-key-migration.mjs';
await loadLdapApiEnvironment();
try {
 if (!await apiKeyMigrationMatches(process.env.DATABASE_URL)) {
  console.error('Database already has a different m0060 migration. Stop the update and use the matching release or restore its checkpoint.');
  process.exit(1);
 }
} catch {
 console.error('Unable to verify the database migration history.');
 process.exit(1);
}
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
for(const args of [['node_modules/prisma/build/index.js','migrate','deploy'],['scripts/create-admin.mjs']]){
 const result=spawnSync(process.execPath,args,{stdio:'inherit',env:process.env,windowsHide:true});
 if(result.error)throw Error('Unable to start migration job');
 if(result.status!==0)process.exit(result.status??1);
}
