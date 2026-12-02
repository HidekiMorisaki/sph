// Confidential transport from the native RFC 3062 handler to the SPH engine API.
import {createServer} from 'node:net';
import {request} from 'node:https';
import {readFile,stat,chmod} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const UNKNOWN_OUTCOME=254;
const resultCodes=new Map([
    ['PASSWORD_INCORRECT',49],['PASSWORD_WEAK',19],['PASSWORD_REUSED',19],['PASSWORD_UNSUPPORTED',19],
    ['INVALID_REQUEST',19],['STORE_INVALID_REQUEST',19],['BIND_PROOF_INVALID',50],['ACCOUNT_UNAVAILABLE',50],
    ['MACHINE_AUTHENTICATION_REQUIRED',50],['OPERATION_INPUT_MISMATCH',19],['OPERATION_IN_PROGRESS',51],['OPERATION_CONFLICT',51]
]);

function decodePasswordRequest(body) {
    if(body.length<48)throw new Error();
    const subjectKey=body.subarray(0,36).toString('ascii');
    const credentialVersion=body.readUInt32BE(36);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(subjectKey) || credentialVersion<1 || credentialVersion>2147483647)throw new Error();
    let offset=44;
    const oldLength=body.readUInt32BE(40);
    let currentPassword;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    if(oldLength!==0xffffffff) {
        if(!oldLength || oldLength>4096 || oldLength>body.length-offset-4)throw new Error();
        currentPassword=decoder.decode(body.subarray(offset,offset+oldLength));offset+=oldLength;
    }
    if(body.length-offset<4)throw new Error();
    const length=body.readUInt32BE(offset);offset+=4;
    if(!length || length>4096 || length!==body.length-offset)throw new Error();
    const password=decoder.decode(body.subarray(offset));
    if(password.length>1024 || password.includes('\0') || currentPassword!==undefined && (currentPassword.length>1024 || currentPassword.includes('\0')))throw new Error();
    return {subjectKey,credentialVersion,operationKey:randomUUID(),password,...(currentPassword!==undefined?{currentPassword}:{})};
}

async function tlsMaterial(configuration) {
    const files=[];
    try {
        for(const [index,path] of [configuration.caFile,configuration.certificateFile,configuration.keyFile].entries()) {
            const metadata=await stat(path);
            if(!metadata.isFile() || metadata.size>65536 || index===2 && process.platform!=='win32' &&
                ((metadata.mode&0o077)!==0 || metadata.uid!==process.getuid()))throw new Error();
            files.push(await readFile(path));
        }
        return files;
    } catch(error) {for(const file of files)file.fill(0);throw error;}
}

export async function startPasswordBridge(configuration) {
    const origin=new URL(configuration.apiOrigin);
    if(origin.protocol!=='https:' || origin.username || origin.password || origin.pathname!=='/' || origin.search || origin.hash)throw new Error('Invalid password service origin.');
    if(typeof configuration.socketPath!=='string' || !configuration.socketPath.startsWith('/') || configuration.socketPath.includes('\0'))throw new Error('Invalid password socket.');
    // Validate the key before opening a socket. Reload files for each request so
    // certificate rotation uses a fresh verified TLS connection.
    const initial=await tlsMaterial(configuration);for(const value of initial)value.fill(0);
    const server=createServer(socket=>{
        let buffer=Buffer.alloc(0),dispatched=false;
        const deadline=setTimeout(()=>socket.destroy(),5000);
        socket.on('error',()=>{});
        socket.on('close',()=>{clearTimeout(deadline);buffer.fill(0);});
        socket.on('data',chunk=>{
            if(dispatched){socket.destroy();return;}
            const prior=buffer;buffer=Buffer.concat([buffer,chunk]);prior.fill(0);chunk.fill(0);
            if(buffer.length>16388){socket.destroy();return;}
            if(buffer.length<4)return;
            const length=buffer.readUInt32BE();
            if(length<48 || length>16384 || buffer.length>length+4){socket.destroy();return;}
            if(buffer.length!==length+4)return;
            dispatched=true;clearTimeout(deadline);
            void change(buffer.subarray(4)).then(code=>{if(!socket.destroyed)socket.end(Buffer.from([code]));})
                .catch(()=>{if(!socket.destroyed)socket.end(Buffer.from([UNKNOWN_OUTCOME]));})
                .finally(()=>buffer.fill(0));
        });
    });
    async function change(body) {
        let input;
        try {input=decodePasswordRequest(body);}catch{return 19;}
        let files;
        const bytes=Buffer.from(JSON.stringify(input));
        try {
            files=await tlsMaterial(configuration);
            return await new Promise(resolveResult=>{
                const outgoing=request(new URL('/v1/ldap-password-operations',origin),{
                    method:'POST',agent:false,ca:files[0],cert:files[1],key:files[2],minVersion:'TLSv1.3',rejectUnauthorized:true,
                    headers:{'content-type':'application/json','content-length':bytes.length}
                },incoming=>{
                    let length=0;const chunks=[];
                    incoming.on('error',()=>resolveResult(UNKNOWN_OUTCOME));
                    incoming.on('data',chunk=>{length+=chunk.length;if(length>4096){incoming.destroy();resolveResult(UNKNOWN_OUTCOME);}else chunks.push(chunk);});
                    incoming.on('end',()=>{
                        try {
                            const value=JSON.parse(Buffer.concat(chunks));
                            if(incoming.statusCode===200 && value.status==='success' && value.responseCode===200 &&
                                value.data?.version===input.credentialVersion+1 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.data.operationKey)) {
                                resolveResult(0);return;
                            }
                            const known=[400,403,409].includes(incoming.statusCode) && value.status==='error' && value.responseCode===incoming.statusCode;
                            resolveResult(known?(resultCodes.get(value.error?.code)??UNKNOWN_OUTCOME):UNKNOWN_OUTCOME);
                        } catch {resolveResult(UNKNOWN_OUTCOME);}
                    });
                });
                const timer=setTimeout(()=>outgoing.destroy(),40000);
                outgoing.once('close',()=>clearTimeout(timer));outgoing.on('error',()=>resolveResult(UNKNOWN_OUTCOME));outgoing.end(bytes);
            });
        } catch {return UNKNOWN_OUTCOME;}
        finally {bytes.fill(0);for(const value of files??[])value.fill(0);}
    }
    await new Promise((ready,fail)=>{server.once('error',fail);server.listen(configuration.socketPath,ready);});
    await chmod(configuration.socketPath,0o600);
    return server;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
    process.umask(0o077);
    try {
        const server=await startPasswordBridge({socketPath:process.env.SPH_LDAP_PASSWORD_SOCKET,apiOrigin:process.env.SPH_LDAP_PASSWORD_ORIGIN,
            caFile:process.env.SPH_LDAP_PASSWORD_CA_FILE,certificateFile:process.env.SPH_LDAP_PASSWORD_CERTIFICATE_FILE,keyFile:process.env.SPH_LDAP_PASSWORD_KEY_FILE});
        process.once('SIGTERM',()=>server.close());process.once('SIGINT',()=>server.close());
    } catch {process.stderr.write('LDAP password bridge could not start.\n');process.exitCode=1;}
}
