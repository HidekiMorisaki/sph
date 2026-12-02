// Docker health checks use the reserved LDAP credential channel, so public
// connection saturation and an API restart do not invalidate store readiness.
import {readFile,stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateRuntimeConfiguration} from './runtime.mjs';
import {internalLdapConfiguration} from './credential-store.mjs';

export async function ldapRuntimeHealthy(){
    try{
        const file=process.env.SPH_LDAP_CONFIGURATION_FILE??'/run/sph-ldap-config/runtime.json';
        const metadata=await stat(file);
        if(!metadata.isFile()||metadata.uid!==process.getuid()||(metadata.mode&0o077)!==0||metadata.size>65536)return false;
        const configuration=validateRuntimeConfiguration(JSON.parse(await readFile(file,'utf8')));
        const readyFile=join(configuration.runtimeDirectory,'ready.json'),readyMetadata=await stat(readyFile);
        if(!readyMetadata.isFile()||readyMetadata.size>4096)return false;
        const ready=JSON.parse(await readFile(readyFile,'utf8'));
        if(![ready.pid,ready.enginePid].every(value=>Number.isInteger(value)&&value>0))return false;
        process.kill(ready.pid,0);process.kill(ready.enginePid,0);
        const material=configuration.tls;
        const internal=await internalLdapConfiguration({uri:'ldaps://127.0.0.1:2636',caFile:material.caFile,certificateFile:material.provisionerCertificateFile,keyFile:material.provisionerKeyFile});
        return await new Promise(resolveResult=>{
            const child=spawn('/usr/local/bin/ldapwhoami',internal.common,{env:internal.environment,stdio:'ignore'});
            const timer=setTimeout(()=>child.kill('SIGKILL'),3500);
            child.once('error',()=>{clearTimeout(timer);resolveResult(false);});
            child.once('close',code=>{clearTimeout(timer);resolveResult(code===0);});
        });
    }catch{return false;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    if(!await ldapRuntimeHealthy())process.exitCode=1;
}
