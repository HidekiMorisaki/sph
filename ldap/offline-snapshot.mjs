// Offline filesystem snapshots for a coordinated PostgreSQL/LDAP checkpoint.
// The caller owns service shutdown and mounts only the checkpoint's volumes.
import {constants} from 'node:fs';
import {lstat,readdir,mkdir,open,chmod,chown} from 'node:fs/promises';
import {resolve,join,dirname,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const ROOT_NAMES=['ldapAuthority','ldapEngine','ldapApi','ldapData','database','gatewayData','gatewayConfig','applicationConfiguration'];
const MAX_ENTRIES=100000,MAX_FILE_BYTES=256*1024*1024*1024,MAX_MANIFEST_BYTES=32*1024*1024;
const HASH=/^[0-9a-f]{64}$/u,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function invalid(){throw new Error('The offline checkpoint is invalid or unavailable.');}
function absolutePath(value){
    if(typeof value!=='string' || !value.startsWith('/') || resolve(value)==='/' || /[\0\r\n\\]/u.test(value)
        || value.split('/').some(part=>part==='.' || part==='..'))invalid();
    return resolve(value);
}
function rootsConfiguration(roots,directory){
    if(process.platform!=='linux' || process.getuid()!==0 || !roots || typeof roots!=='object' || Array.isArray(roots))invalid();
    const names=Object.keys(roots).sort();
    if(!names.length || names.some(name=>!ROOT_NAMES.includes(name)))invalid();
    const paths=[absolutePath(directory),...names.map(name=>absolutePath(roots[name]))];
    if(new Set(paths).size!==paths.length || paths.some(path=>paths.some(other=>path!==other && path.startsWith(other+sep))))invalid();
    return names;
}
function safeRelative(value){
    if(typeof value!=='string' || value.length>4096 || /[\0\r\n\\]/u.test(value))invalid();
    if(value && value.split('/').some(part=>!part || part==='.' || part==='..' || Buffer.byteLength(part)>255))invalid();
    return value;
}
async function directoryMetadata(path){
    const metadata=await lstat(path);
    if(!metadata.isDirectory() || metadata.isSymbolicLink())invalid();
    return metadata;
}
async function syncDirectory(path){
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{await handle.sync();}finally{await handle.close();}
}
async function inspectFile(path){
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
        const metadata=await handle.stat();
        if(!metadata.isFile() || metadata.nlink!==1 || metadata.size>MAX_FILE_BYTES)invalid();
        const hash=createHash('sha256');
        for await(const chunk of handle.createReadStream({autoClose:false}))hash.update(chunk);
        const current=await handle.stat();
        if(current.size!==metadata.size || current.mtimeMs!==metadata.mtimeMs || current.ctimeMs!==metadata.ctimeMs)invalid();
        return {bytes:metadata.size,sha256:hash.digest('hex')};
    }finally{await handle.close();}
}
export async function transferCheckpointFile(source,destination,expected){
    const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    let output;
    try{
        const before=await input.stat();
        if(!before.isFile() || before.nlink!==1 || before.size>MAX_FILE_BYTES)invalid();
        output=await open(destination,'wx',0o600);
        const hash=createHash('sha256');let bytes=0;
        for await(const chunk of input.createReadStream({autoClose:false})){
            bytes+=chunk.length;
            if(bytes>MAX_FILE_BYTES)invalid();
            hash.update(chunk);await output.writeFile(chunk);
        }
        const after=await input.stat(),sha256=hash.digest('hex');
        if(before.size!==bytes || before.size!==after.size || before.mtimeMs!==after.mtimeMs || before.ctimeMs!==after.ctimeMs
            || expected && (expected.bytes!==bytes || expected.sha256!==sha256))invalid();
        await output.sync();
        return {bytes,sha256};
    }finally{await output?.close();await input.close();}
}
function metadataRecord(metadata){
    if((metadata.mode&0o7000)!==0)invalid();
    return {uid:metadata.uid,gid:metadata.gid,mode:metadata.mode&0o777};
}

export async function createOfflineSnapshot({roots,destination,checkpointId=randomUUID()}){
    const names=rootsConfiguration(roots,destination);
    if(!UUID.test(checkpointId))invalid();
    await mkdir(destination,{mode:0o700});
    const entries=[];
    async function visit(root,path){
        if(entries.length>=MAX_ENTRIES)invalid();
        safeRelative(path);
        const source=join(roots[root],path),metadata=await lstat(source);
        const record={root,path,...metadataRecord(metadata)};
        if(metadata.isDirectory()){
            entries.push({...record,type:'directory'});
            for(const name of (await readdir(source)).sort())await visit(root,path?path+'/'+name:name);
            const current=await lstat(source);
            if(current.mtimeMs!==metadata.mtimeMs || current.ctimeMs!==metadata.ctimeMs)invalid();
        }else if(metadata.isFile() && !metadata.isSymbolicLink()){
            const payload=String(entries.length).padStart(6,'0')+'.bin';
            const content=await transferCheckpointFile(source,join(destination,payload));
            entries.push({...record,type:'file',payload,...content});
        }else invalid();
    }
    for(const root of names)await visit(root,'');
    const bytes=Buffer.from(JSON.stringify({version:1,checkpointId,roots:names,entries})+'\n');
    if(bytes.length>MAX_MANIFEST_BYTES)invalid();
    const manifest=await open(join(destination,'snapshot.json'),'wx',0o600);
    try{await manifest.writeFile(bytes);await manifest.sync();}finally{await manifest.close();}
    await syncDirectory(destination);
    return {checkpointId,sha256:digest(bytes),files:entries.filter(entry=>entry.type==='file').length};
}

async function readManifest(file,requirePrivate){
    const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
        const metadata=await handle.stat();
        if(!metadata.isFile() || metadata.nlink!==1 || metadata.size>MAX_MANIFEST_BYTES
            || requirePrivate && (metadata.uid!==0 || (metadata.mode&0o077)!==0))invalid();
        const chunks=[];
        let length=0;
        for await(const chunk of handle.createReadStream({autoClose:false})){
            length+=chunk.length;
            if(length>MAX_MANIFEST_BYTES)invalid();
            chunks.push(chunk);
        }
        const current=await handle.stat();
        if(length!==metadata.size || current.size!==metadata.size
            || current.mtimeMs!==metadata.mtimeMs || current.ctimeMs!==metadata.ctimeMs)invalid();
        return Buffer.concat(chunks);
    }finally{await handle.close();}
}

async function verifySnapshot({roots,source,expectedManifestHash},requirePrivate){
    const names=rootsConfiguration(roots,source);
    if(!HASH.test(expectedManifestHash))invalid();
    const sourceMetadata=await directoryMetadata(source);
    if(requirePrivate && (sourceMetadata.uid!==0 || (sourceMetadata.mode&0o077)!==0))invalid();
    const bytes=await readManifest(join(source,'snapshot.json'),requirePrivate);
    if(digest(bytes)!==expectedManifestHash)invalid();
    const value=JSON.parse(bytes);
    if(!value || value.version!==1 || !UUID.test(value.checkpointId) || JSON.stringify(value.roots)!==JSON.stringify(names)
        || !Array.isArray(value.entries) || !value.entries.length || value.entries.length>MAX_ENTRIES)invalid();
    const paths=new Map(),payloads=new Set(['snapshot.json']);
    for(const entry of value.entries){
        if(!entry || !names.includes(entry.root) || !['directory','file'].includes(entry.type))invalid();
        safeRelative(entry.path);
        for(const field of ['uid','gid','mode'])if(!Number.isInteger(entry[field]) || entry[field]<0 || entry[field]>(field==='mode'?0o777:2147483647))invalid();
        const key=entry.root+'/'+entry.path;
        if(paths.has(key) || entry.path && paths.get(entry.root+'/'+(dirname(entry.path)==='.'?'':dirname(entry.path)))!=='directory')invalid();
        if(!entry.path && entry.type!=='directory')invalid();
        paths.set(key,entry.type);
        if(entry.type==='file'){
            if(!/^[0-9]{6}\.bin$/u.test(entry.payload) || payloads.has(entry.payload) || !HASH.test(entry.sha256)
                || !Number.isSafeInteger(entry.bytes) || entry.bytes<0 || entry.bytes>MAX_FILE_BYTES)invalid();
            payloads.add(entry.payload);
            const file=join(source,entry.payload),fileMetadata=await lstat(file);
            if(requirePrivate && (fileMetadata.uid!==0 || (fileMetadata.mode&0o077)!==0))invalid();
            const actual=await inspectFile(file);
            if(actual.bytes!==entry.bytes || actual.sha256!==entry.sha256)invalid();
        }
    }
    if(names.some(name=>paths.get(name+'/')!=='directory') || (await readdir(source)).some(name=>!payloads.has(name)))invalid();
    return {snapshot:value,manifestBytes:bytes};
}

export async function verifyOfflineSnapshot(configuration){
    return (await verifySnapshot(configuration,true)).snapshot;
}

export async function stageOfflineSnapshot({roots,source,destination,expectedManifestHash}, checkSnapshot=()=>{}){
    rootsConfiguration(roots,destination);
    const input=absolutePath(source),output=absolutePath(destination);
    if(input===output || input.startsWith(output+sep) || output.startsWith(input+sep))invalid();
    // Docker Desktop host files do not retain Linux uid/mode. Validate every
    // input byte and path before creating a private, root-owned Linux snapshot.
    const {snapshot,manifestBytes}=await verifySnapshot({roots,source,expectedManifestHash},false);
    checkSnapshot(snapshot);
    await mkdir(destination,{mode:0o700});
    for(const entry of snapshot.entries)if(entry.type==='file'){
        await transferCheckpointFile(join(source,entry.payload),join(destination,entry.payload),entry);
    }
    const manifest=await open(join(destination,'snapshot.json'),'wx',0o600);
    try{await manifest.writeFile(manifestBytes);await manifest.sync();}finally{await manifest.close();}
    await syncDirectory(destination);
    await verifyOfflineSnapshot({roots,source:destination,expectedManifestHash});
    return {checkpointId:snapshot.checkpointId,sha256:expectedManifestHash,
        files:snapshot.entries.filter(entry=>entry.type==='file').length};
}

export async function restoreOfflineSnapshot({roots,source,expectedManifestHash}){
    // Complete verification precedes destination writes. Restore into fresh
    // volumes, keeping the previous installation available for explicit recovery.
    const snapshot=await verifyOfflineSnapshot({roots,source,expectedManifestHash});
    for(const root of snapshot.roots){
        const metadata=await directoryMetadata(roots[root]);
        if(metadata.uid!==0 || (await readdir(roots[root])).length)invalid();
    }
    for(const entry of snapshot.entries){
        const destination=join(roots[entry.root],entry.path);
        if(entry.type==='directory'){
            if(entry.path)await mkdir(destination,{mode:0o700});
        }else{
            await transferCheckpointFile(join(source,entry.payload),destination,entry);
            await chmod(destination,entry.mode);await chown(destination,entry.uid,entry.gid);
            const handle=await open(destination,constants.O_RDONLY|constants.O_NOFOLLOW);
            try{await handle.sync();}finally{await handle.close();}
        }
    }
    for(const entry of [...snapshot.entries].reverse())if(entry.type==='directory'){
        const directory=join(roots[entry.root],entry.path);
        await chmod(directory,entry.mode);await chown(directory,entry.uid,entry.gid);await syncDirectory(directory);
    }
    return {checkpointId:snapshot.checkpointId};
}
