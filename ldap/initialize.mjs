// Installation-owned certificates and machine identities for the single-host
// Docker deployment. Passwords and LDAP credential verifiers are owned elsewhere.
import {execFileSync,spawn} from 'node:child_process';
import {constants} from 'node:fs';
import {randomBytes,randomUUID,createHash,X509Certificate,createPrivateKey,createPublicKey} from 'node:crypto';
import {mkdir,mkdtemp,lstat,readdir,chmod,chown,readFile,writeFile,open,link,rename,unlink,rm} from 'node:fs/promises';
import {join,resolve,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isIP} from 'node:net';
import {normalizeDirectoryDns} from './directory-store.mjs';
import {validateManagedLimits,validateRuntimeConfiguration} from './runtime.mjs';
import {externalCertificateIdentifier,externalCertificateMaximum,readExternalCertificateMappings} from './external-certificates.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MATERIAL=['ca.pem','ca.key','ldap.pem','ldap.key','provisioner.pem','provisioner.key','api-client.pem','api-client.key','api-server.pem','api-server.key','machine.json'];
class InitializationError extends Error {
    constructor(code){super('LDAP installation initialization failed.');this.code=code;}
}
function fail(code){throw new InitializationError(code);}
function canonical(value){
    if(Array.isArray(value))return value.map(canonical);
    if(value && typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
    return value;
}
const json=value=>Buffer.from(JSON.stringify(canonical(value))+'\n');
const digest=value=>createHash('sha256').update(value).digest('hex');
function path(value){
    if(typeof value!=='string' || !value.startsWith('/') || resolve(value)==='/' || /[\0\r\n"\\]/u.test(value) || value.split('/').some(part=>part==='.' || part==='..'))fail('INVALID_CONFIGURATION');
    return resolve(value);
}
function owner(value){
    if(!Number.isInteger(value) || value<0 || value>2147483647)fail('INVALID_CONFIGURATION');
    return value;
}
async function privateDirectory(directory,uid,gid){
    await mkdir(directory,{recursive:true,mode:0o700});
    const metadata=await lstat(directory);
    if(!metadata.isDirectory() || metadata.isSymbolicLink())fail('UNSAFE_STORAGE');
    if(metadata.uid===0 && (await readdir(directory)).length===0){
        try{await chmod(directory,0o700);}catch(error){if(error.code!=='EPERM')throw error;}
        await chown(directory,uid,gid);
    }
    const current=await lstat(directory);
    if(current.uid!==uid || current.gid!==gid || (current.mode&0o077)!==0)fail('UNSAFE_STORAGE');
}
async function privateFile(file,uid,maximum=65536){
    const metadata=await lstat(file);
    if(!metadata.isFile() || metadata.isSymbolicLink() || metadata.uid!==uid || (metadata.mode&0o077)!==0 || metadata.size<1 || metadata.size>maximum)fail('UNSAFE_STORAGE');
    return readFile(file);
}
async function syncDirectory(directory){
    const handle=await open(directory,'r');
    try{await handle.sync();}finally{await handle.close();}
}

// Keep the previous file intact until the new contents and ownership are durable.
async function publish(file,bytes,uid,gid,replace=false){
    let existing;
    try{existing=await privateFile(file,uid);}catch(error){if(error.code!=='ENOENT')throw error;}
    if(existing){
        const identical=existing.equals(bytes);
        existing.fill(0);
        if(identical)return;
        if(!replace)fail('EXISTING_CONFIGURATION_DIFFERS');
    }
    const temporary=join(dirname(file),'.publishing-'+randomUUID());
    const handle=await open(temporary,'wx',0o600);
    try {
        try{await handle.writeFile(bytes);await handle.chown(uid,gid);await handle.sync();}
        finally{await handle.close();}
        if(replace)await rename(temporary,file);
        else await link(temporary,file);
        await syncDirectory(dirname(file));
    } finally {await unlink(temporary).catch(()=>{});}
}

async function withAuthorityLock(directory,operation){
    const lock=await open(join(directory,'.initialization.lock'),constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
    try {
        const metadata=await lock.stat();
        if(!metadata.isFile() || metadata.uid!==0 || metadata.nlink!==1 || (metadata.mode&0o077)!==0)fail('UNSAFE_STORAGE');
        // flock operates on the open description inherited from this process.
        // The kernel releases the lock when this handle closes or the job exits.
        await new Promise((resolveLock,reject)=>{
            const child=spawn('flock',['-x','3'],{stdio:['ignore','ignore','ignore',lock.fd]});
            const timer=setTimeout(()=>child.kill('SIGKILL'),90000);
            child.once('error',()=>{clearTimeout(timer);reject(new InitializationError('LOCK_UNAVAILABLE'));});
            child.once('close',code=>{
                clearTimeout(timer);
                if(code===0)resolveLock();else reject(new InitializationError('LOCK_UNAVAILABLE'));
            });
        });
        return await operation();
    } finally {await lock.close();}
}
function openssl(args){
    try{execFileSync('openssl',args,{stdio:'ignore',timeout:60000});}catch{fail('CERTIFICATE_GENERATION');}
}
async function certificate(directory,name,subject,extensions,days){
    const key=join(directory,name+'.key'),csr=join(directory,name+'.csr'),extension=join(directory,name+'.ext');
    openssl(['genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:3072','-out',key]);
    openssl(['req','-new','-sha256','-key',key,'-subj',subject,'-out',csr]);
    const handle=await open(extension,'wx',0o600);
    try{await handle.writeFile(extensions);}finally{await handle.close();}
    openssl(['x509','-req','-in',csr,'-CA',join(directory,'ca.pem'),'-CAkey',join(directory,'ca.key'),'-set_serial','0x'+randomBytes(16).toString('hex'),
        '-days',String(days),'-sha256','-extfile',extension,'-out',join(directory,name+'.pem')]);
    await unlink(csr);await unlink(extension);
}
async function configuration(input){
    const allowed=['authorityDirectory','engineDirectory','apiDirectory','dataDirectory','baseDn','baseEntry','hostname','engineUid','engineGid','apiUid','apiGid','certificateDays'];
    if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!allowed.includes(key)))fail('INVALID_CONFIGURATION');
    const value={authorityDirectory:path(input.authorityDirectory??'/var/lib/sph-ldap-authority'),engineDirectory:path(input.engineDirectory??'/run/sph-ldap-engine'),
        apiDirectory:path(input.apiDirectory??'/run/sph-ldap-api'),dataDirectory:path(input.dataDirectory??'/var/lib/sph-ldap'),
        engineUid:owner(input.engineUid??65534),engineGid:owner(input.engineGid??65534),apiUid:owner(input.apiUid??0),apiGid:owner(input.apiGid??0),
        certificateDays:input.certificateDays??365,hostname:input.hostname??'localhost'};
    const directories=[value.authorityDirectory,value.engineDirectory,value.apiDirectory,value.dataDirectory];
    for(const directory of directories)if(directories.some(other=>other!==directory && directory.startsWith(other+sep)))fail('INVALID_CONFIGURATION');
    if(new Set(directories).size!==4 || !Number.isInteger(value.certificateDays) || value.certificateDays<1 || value.certificateDays>825)fail('INVALID_CONFIGURATION');
    const [baseDn]=await normalizeDirectoryDns([input.baseDn??'dc=sph,dc=local']);
    const firstComponent=/^dc=([a-z0-9-]+)(?:,|$)/i.exec(baseDn)?.[1];
    const baseEntry=input.baseEntry??(firstComponent?{objectClass:['domain'],dc:[firstComponent]}:undefined);
    if(!baseEntry)fail('INVALID_CONFIGURATION');
    return {...value,baseDn,baseEntry};
}
function runtimeConfiguration(value,apiFingerprint,root=value.engineDirectory){
    return validateRuntimeConfiguration({baseDn:value.baseDn,baseEntry:value.baseEntry,hostname:value.hostname,dataDirectory:value.dataDirectory,runtimeDirectory:'/run/sph-ldap',
        tls:{caFile:join(root,'ca.pem'),certificateFile:join(root,'server.pem'),keyFile:join(root,'server.key'),provisionerCertificateFile:join(root,'provisioner.pem'),provisionerKeyFile:join(root,'provisioner.key'),provisionerSubject:'cn=sph-ldap-provisioner'},
        authorization:{apiOrigin:'http://api:3000',keyFile:join(root,'machine.json')},
        password:{apiOrigin:'https://api:9444',caFile:join(root,'ca.pem'),certificateFile:join(root,'provisioner.pem'),keyFile:join(root,'provisioner.key')},
        credentialService:{caFile:join(root,'ca.pem'),certificateFile:join(root,'server.pem'),keyFile:join(root,'server.key'),clientFingerprints:[apiFingerprint],host:'0.0.0.0',port:9443}});
}
function apiConfiguration(value,generationKey,root=value.apiDirectory){
    return {version:1,generationKey,environment:{
        SPH_LDAP_BASE_DN:value.baseDn,SPH_LDAP_CREDENTIAL_ORIGIN:'https://ldap:9443',SPH_LDAP_CREDENTIAL_CA_FILE:join(root,'ca.pem'),SPH_LDAP_CREDENTIAL_CERTIFICATE_FILE:join(root,'client.pem'),SPH_LDAP_CREDENTIAL_KEY_FILE:join(root,'client.key'),
        SPH_LDAP_MACHINE_KEY_FILE:join(root,'machine.json'),SPH_LDAP_PASSWORD_PORT:'9444',SPH_LDAP_PASSWORD_BIND_HOST:'0.0.0.0',SPH_LDAP_PASSWORD_CA_FILE:join(root,'ca.pem'),
        SPH_LDAP_PASSWORD_CERTIFICATE_FILE:join(root,'server.pem'),SPH_LDAP_PASSWORD_KEY_FILE:join(root,'server.key'),SPH_LDAP_PASSWORD_CLIENT_FINGERPRINTS_FILE:join(root,'engine-fingerprints.json')}};
}
const fingerprint=certificate=>new X509Certificate(certificate).fingerprint256.replaceAll(':','').toLowerCase();
async function readGeneration(value,manifest,renewing=false){
    if(![1,2].includes(manifest.version) || !UUID.test(manifest.generationKey) || manifest.parametersDigest!==digest(json(value)) || !manifest.hashes || Object.keys(manifest.hashes).sort().join()!==[...MATERIAL].sort().join())fail('EXISTING_CONFIGURATION_DIFFERS');
    const directory=join(value.authorityDirectory,manifest.generationKey),files=new Map();
    await privateDirectory(directory,0,0);
    try{
        for(const name of MATERIAL){
            const bytes=await privateFile(join(directory,name),0);files.set(name,bytes);
            if(digest(bytes)!==manifest.hashes[name])fail('MATERIAL_INTEGRITY');
        }
        const ca=new X509Certificate(files.get('ca.pem'));
        if(!ca.ca || !ca.checkPrivateKey(createPrivateKey(files.get('ca.key'))))fail('MATERIAL_INTEGRITY');
        const now=Date.now();
        if(ca.validToDate<=now || ca.validFromDate>now)fail('CA_EXPIRED_OR_NOT_YET_VALID');
        for(const name of ['ldap','provisioner','api-client','api-server']){
            const certificate=new X509Certificate(files.get(name+'.pem'));
            if(!certificate.verify(ca.publicKey) || !certificate.checkPrivateKey(createPrivateKey(files.get(name+'.key'))) ||
                (!renewing && certificate.validToDate<=now) || certificate.validFromDate>now)fail('CERTIFICATE_INVALID');
        }
        return files;
    }catch(error){
        for(const bytes of files.values())bytes.fill(0);
        throw error;
    }
}

async function createGeneration(value,previous){
    const generationKey=randomUUID(),directory=join(value.authorityDirectory,generationKey);
    await mkdir(directory,{mode:0o700});
    try{
        let days=value.certificateDays;
        if(previous){
            const ca=new X509Certificate(previous.get('ca.pem'));
            days=Math.min(days,Math.floor((ca.validToDate.getTime()-Date.now()-300000)/86400000));
            if(days<1)fail('CA_REPLACEMENT_REQUIRED');
            for(const name of ['ca.pem','ca.key','machine.json'])await publish(join(directory,name),previous.get(name),0,0);
        }else{
            openssl(['req','-x509','-newkey','rsa:3072','-nodes','-sha256','-subj','/CN=SPH Internal LDAP CA','-days','3650',
                '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign','-keyout',join(directory,'ca.key'),'-out',join(directory,'ca.pem')]);
            const machine=json({keyId:'installation-'+generationKey.slice(0,8),secret:randomBytes(32).toString('base64url')});
            try{await publish(join(directory,'machine.json'),machine,0,0);}finally{machine.fill(0);}
        }
        const names=[...new Set(['DNS:ldap','DNS:localhost','IP:127.0.0.1','IP:::1',(isIP(value.hostname)?'IP:':'DNS:')+value.hostname])].join(',');
        const server='basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n';
        const client='basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n';
        await certificate(directory,'ldap','/CN='+value.hostname,server+'subjectAltName='+names+'\n',days);
        await certificate(directory,'provisioner','/CN=sph-ldap-provisioner',client,days);
        await certificate(directory,'api-client','/CN=sph-api-ldap-client',client,days);
        await certificate(directory,'api-server','/CN=api',server+'subjectAltName=DNS:api,DNS:localhost,IP:127.0.0.1\n',days);
        const hashes={};
        for(const name of MATERIAL){
            const bytes=await privateFile(join(directory,name),0);hashes[name]=digest(bytes);bytes.fill(0);
            const handle=await open(join(directory,name),'r');try{await handle.sync();}finally{await handle.close();}
        }
        await syncDirectory(directory);
        await syncDirectory(value.authorityDirectory);
        return {version:previous?2:1,generationKey,parametersDigest:digest(json(value)),hashes};
    }catch(error){
        // Only this job's unpublished generation can be removed.
        if(resolve(directory).startsWith(value.authorityDirectory+sep))await rm(directory,{recursive:true,force:true});
        throw error;
    }
}

async function publishPeerFiles(value,manifest,files){
    const versioned=manifest.version===2;
    const engineRoot=versioned?join(value.engineDirectory,manifest.generationKey):value.engineDirectory;
    const apiRoot=versioned?join(value.apiDirectory,manifest.generationKey):value.apiDirectory;
    await privateDirectory(engineRoot,value.engineUid,value.engineGid);
    await privateDirectory(apiRoot,value.apiUid,value.apiGid);
    const engine={
        'ca.pem':files.get('ca.pem'),'server.pem':files.get('ldap.pem'),'server.key':files.get('ldap.key'),
        'provisioner.pem':files.get('provisioner.pem'),'provisioner.key':files.get('provisioner.key'),'machine.json':files.get('machine.json')};
    const api={
        'ca.pem':files.get('ca.pem'),'client.pem':files.get('api-client.pem'),'client.key':files.get('api-client.key'),
        'server.pem':files.get('api-server.pem'),'server.key':files.get('api-server.key'),'machine.json':files.get('machine.json'),
        'engine-fingerprints.json':json([fingerprint(files.get('provisioner.pem'))])};
    for(const [name,bytes] of Object.entries(engine))await publish(join(engineRoot,name),bytes,value.engineUid,value.engineGid);
    for(const [name,bytes] of Object.entries(api))await publish(join(apiRoot,name),bytes,value.apiUid,value.apiGid);
    return {engineRoot,apiRoot};
}

export async function initializeLdapInstallation(input={}, {renewCertificates=false}={}){
    if(process.platform!=='linux' || process.getuid()!==0)fail('ROOT_REQUIRED');
    process.umask(0o077);
    const value=await configuration(input);
    runtimeConfiguration(value,'00'.repeat(32));
    await privateDirectory(value.authorityDirectory,0,0);
    return withAuthorityLock(value.authorityDirectory,async()=>{
        await privateDirectory(value.engineDirectory,value.engineUid,value.engineGid);
        await privateDirectory(value.apiDirectory,value.apiUid,value.apiGid);
        await privateDirectory(value.dataDirectory,value.engineUid,value.engineGid);
        const manifestFile=join(value.authorityDirectory,'current.json');
        let manifest;
        try{manifest=JSON.parse(await privateFile(manifestFile,0));}catch(error){if(error.code!=='ENOENT')throw error;}
        if(!manifest && renewCertificates)fail('NOT_INITIALIZED');
        const promote=!manifest || renewCertificates;
        if(promote){
            const previous=manifest?await readGeneration(value,manifest,true):null;
            try{manifest=await createGeneration(value,previous);}
            finally{if(previous)for(const bytes of previous.values())bytes.fill(0);}
            // Initial installations use the original fixed peer paths and
            // recover partial publication from the authority manifest.
            if(manifest.version===1)await publish(manifestFile,json(manifest),0,0);
        }
        const files=await readGeneration(value,manifest);
        try{
            const {engineRoot,apiRoot}=await publishPeerFiles(value,manifest,files);
            const versioned=manifest.version===2;
            if(promote && versioned)await publish(manifestFile,json(manifest),0,0,true);
            // Both sets of keys already exist before either service switches.
            // Retrying initialization converges on the committed generation.
            await publish(join(value.engineDirectory,'runtime.json'),
                json(runtimeConfiguration(value,fingerprint(files.get('api-client.pem')),engineRoot)),value.engineUid,value.engineGid,versioned);
            await publish(join(value.apiDirectory,'configuration.json'),
                json(apiConfiguration(value,manifest.generationKey,apiRoot)),value.apiUid,value.apiGid,versioned);
            return {generationKey:manifest.generationKey,certificateNotAfter:new X509Certificate(files.get('ldap.pem')).validTo};
        }finally{for(const bytes of files.values())bytes.fill(0);}
    });
}

async function applyRuntimeLimits(input){
    if(process.platform!=='linux' || process.getuid()!==0)fail('ROOT_REQUIRED');
    process.umask(0o077);
    const value=await configuration(input);
    const chunks=[];
    let size=0;
    let limits;
    try{
        for await(const chunk of process.stdin){
            size+=chunk.length;
            if(size>1024)fail('INVALID_LIMITS');
            chunks.push(chunk);
        }
        limits=validateManagedLimits(JSON.parse(Buffer.concat(chunks)));
    }catch{fail('INVALID_LIMITS');}
    await privateDirectory(value.authorityDirectory,0,0);
    await withAuthorityLock(value.authorityDirectory,async()=>{
        await privateFile(join(value.authorityDirectory,'current.json'),0);
        await privateDirectory(value.engineDirectory,value.engineUid,value.engineGid);
        await privateFile(join(value.engineDirectory,'runtime.json'),value.engineUid);
        await publish(join(value.engineDirectory,'limits.json'),json(limits),value.engineUid,value.engineGid,true);
    });
    return limits;
}

async function readInputJson(maximum) {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > maximum) fail('INVALID_ARGUMENTS');
        chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks)); }
    catch { fail('INVALID_ARGUMENTS'); }
}

async function issueClientCertificate(value, manifest, requestPem) {
    if (typeof requestPem !== 'string' || !/^-----BEGIN CERTIFICATE REQUEST-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE REQUEST-----\r?\n?$/u.test(requestPem)) {
        fail('INVALID_CERTIFICATE_REQUEST');
    }
    const directory = await mkdtemp('/tmp/sph-ldap-client-');
    try {
        const request = join(directory, 'client.csr');
        const extensions = join(directory, 'client.ext');
        const output = join(directory, 'client.pem');
        await writeFile(request, requestPem, {mode:0o600, flag:'wx'});
        let publicKey;
        try {
            const pem = execFileSync('openssl',['req','-verify','-pubkey','-noout','-in',request],
                {stdio:['ignore','pipe','ignore'],timeout:10000,maxBuffer:16384});
            publicKey = createPublicKey(pem);
        } catch { fail('INVALID_CERTIFICATE_REQUEST'); }
        const {asymmetricKeyType:type, asymmetricKeyDetails:details} = publicKey;
        if (type !== 'ed25519' &&
            !(type === 'rsa' && details.modulusLength >= 2048 && details.modulusLength <= 8192) &&
            !(type === 'ec' && ['prime256v1','secp384r1','secp521r1'].includes(details.namedCurve))) {
            fail('INVALID_CERTIFICATE_REQUEST');
        }
        const files = await readGeneration(value, manifest, true);
        try {
            const ca = new X509Certificate(files.get('ca.pem'));
            const days = Math.min(90, Math.floor((ca.validToDate.getTime() - Date.now()) / 86400000));
            if (days < 1) fail('CERTIFICATE_INVALID');
            const certificateAuthority = join(directory, 'ca.pem');
            const signingKey = join(directory, 'ca.key');
            await writeFile(certificateAuthority, files.get('ca.pem'), {mode:0o600, flag:'wx'});
            await writeFile(signingKey, files.get('ca.key'), {mode:0o600, flag:'wx'});
            await writeFile(extensions, 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n',
                {mode:0o600,flag:'wx'});
            const registrationId = randomUUID();
            openssl(['x509','-req','-in',request,'-subj','/CN=sph-ldap-client-'+registrationId,'-copy_extensions','none',
                '-CA',certificateAuthority,'-CAkey',signingKey,'-set_serial','0x'+randomBytes(16).toString('hex'),
                '-days',String(days),'-sha256','-extfile',extensions,'-out',output]);
            const certificate = new X509Certificate(await readFile(output));
            if (certificate.subject !== 'CN=sph-ldap-client-'+registrationId || certificate.ca ||
                !certificate.verify(ca.publicKey) || !certificate.publicKey.equals(publicKey)) fail('CERTIFICATE_INVALID');
            return {registrationId, certificate:certificate.toString(), expiresAt:certificate.validToDate.toISOString()};
        } finally {
            for (const bytes of files.values()) bytes.fill(0);
        }
    } finally { await rm(directory,{recursive:true,force:true}); }
}

async function manageExternalCertificates(input, operation) {
    if (process.platform !== 'linux' || process.getuid() !== 0) fail('ROOT_REQUIRED');
    process.umask(0o077);
    const value = await configuration(input);
    const request = operation === '--list-client-certificates' ? null : await readInputJson(16386);
    await privateDirectory(value.authorityDirectory,0,0);
    return withAuthorityLock(value.authorityDirectory,async()=>{
        const manifest = JSON.parse(await privateFile(join(value.authorityDirectory,'current.json'),0));
        await privateDirectory(value.engineDirectory,value.engineUid,value.engineGid);
        await privateFile(join(value.engineDirectory,'runtime.json'),value.engineUid);
        const profile = join(value.engineDirectory, 'external-certificates.json');
        const mappings = await readExternalCertificateMappings(profile, value.engineUid);
        if (operation === '--list-client-certificates') return mappings;

        if (operation === '--revoke-client-certificate') {
            if (!request || Object.keys(request).length !== 1 || !externalCertificateIdentifier(request.registrationId)) fail('INVALID_ARGUMENTS');
            const retained = mappings.filter(mapping=>mapping.registrationId!==request.registrationId);
            if (retained.length !== mappings.length)
                await publish(profile,json({version:1,mappings:retained}),value.engineUid,value.engineGid,true);
            return {registrationId:request.registrationId};
        }

        if (!request || Object.keys(request).length !== 2 || !externalCertificateIdentifier(request.directoryKey)) fail('INVALID_ARGUMENTS');
        if (mappings.length >= externalCertificateMaximum) fail('EXTERNAL_CERTIFICATE_LIMIT');
        const issued = await issueClientCertificate(value, manifest, request.certificateRequest);
        mappings.push({registrationId:issued.registrationId, directoryKey:request.directoryKey});
        await publish(profile,json({version:1,mappings}),value.engineUid,value.engineGid,true);
        return issued;
    });
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    try {
        const operation=process.argv[2];
        const externalOperations = ['--issue-client-certificate','--list-client-certificates','--revoke-client-certificate'];
        if(process.argv.length>3 || operation!==undefined &&
            !['--renew-certificates','--apply-runtime-limits',...externalOperations].includes(operation))fail('INVALID_ARGUMENTS');
        const input={};
        if(process.env.SPH_LDAP_INITIALIZATION_FILE)Object.assign(input,JSON.parse(await privateFile(path(process.env.SPH_LDAP_INITIALIZATION_FILE),0)));
        if(process.env.SPH_LDAP_BASE_DN)input.baseDn=process.env.SPH_LDAP_BASE_DN;
        if(process.env.SPH_LDAP_HOSTNAME)input.hostname=process.env.SPH_LDAP_HOSTNAME;
        if(externalOperations.includes(operation))console.log(JSON.stringify(await manageExternalCertificates(input,operation)));
        else if(operation==='--apply-runtime-limits')console.log(JSON.stringify(await applyRuntimeLimits(input)));
        else {
            const result=await initializeLdapInstallation(input,{renewCertificates:operation==='--renew-certificates'});
            console.log('LDAP installation initialized. '+result.generationKey);
        }
    } catch(error){
        const code=error instanceof InitializationError?error.code:'UNAVAILABLE';
        console.error('LDAP installation initialization failed. '+code);process.exitCode=1;
    }
}
