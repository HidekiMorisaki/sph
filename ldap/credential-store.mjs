import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;
export const PASSWORD_HISTORY_LENGTH = 10;

export class CredentialStoreError extends Error {
	constructor(code) { super(code); this.code = code; }
}

function fail(code) { throw new CredentialStoreError(code); }

export async function executeNativeLdap(program, arguments_, input, environment) {
	return new Promise((resolve, reject) => {
		const child = spawn(program, arguments_, { env:environment,stdio:['pipe','pipe','ignore'] });
		const chunks = [];
		let length = 0;
		let exceeded = false;
		const deadline = setTimeout(() => { exceeded=true; child.kill('SIGKILL'); }, 15000);
		child.stdin.on('error', () => {});
		child.stdout.on('data', chunk => {
			length += chunk.length;
			if (length > 65536) { exceeded=true;child.kill('SIGKILL');return; }
			chunks.push(chunk);
		});
		child.once('error', () => { clearTimeout(deadline);reject(new CredentialStoreError('STORE_UNAVAILABLE')); });
		child.once('close', status => {
			clearTimeout(deadline);
			if (exceeded || status === null) { reject(new CredentialStoreError('STORE_UNAVAILABLE'));return; }
			resolve({ status,output:Buffer.concat(chunks) });
		});
		child.stdin.end(input);
	});
}
const execute=executeNativeLdap;

function privateAttributes(output) {
	const attributes = new Map();
	let entries = 0;
	for (const line of output.toString('utf8').split(/\r?\n/)) {
		if (!line || line.startsWith('#')) continue;
		const item = /^([A-Za-z][A-Za-z0-9]*)(::?) (.*)$/.exec(line);
		if (!item) fail('STORE_INVALID_RECORD');
		const name = item[1].toLowerCase();
		const value = item[2] === '::' ? Buffer.from(item[3],'base64').toString('utf8') : item[3];
		if (name === 'dn') entries++;
		attributes.set(name,[...(attributes.get(name) ?? []),value]);
	}
	if (entries !== 1) fail('STORE_INVALID_RECORD');
	return attributes;
}

function single(attributes, name, optional=false) {
	const values=attributes.get(name.toLowerCase()) ?? [];
	if (values.length !== 1 && !(optional && values.length===0)) fail('STORE_INVALID_RECORD');
	return values[0];
}

function metadata(attributes, subjectKey) {
	if (single(attributes,'sphDirectoryKey')!==subjectKey) fail('STORE_CONFLICT');
	const value=single(attributes,'sphCredentialVersion');
	const version=Number(value);
	const operationKey=single(attributes,'sphCredentialOperation',true) ?? null;
	if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(version) || version>2147483647
		|| operationKey && !UUID.test(operationKey)) fail('STORE_INVALID_RECORD');
	return { version,operationKey };
}

function history(attributes) {
	const values=attributes.get('sphpasswordhistory') ?? [];
	if (values.length>PASSWORD_HISTORY_LENGTH) fail('STORE_INVALID_RECORD');
	const records=values.map(value=>{
		const boundary=value.indexOf('$');
		const version=Number(value.slice(0,boundary));
		let hash=value.slice(boundary+1);
		const normalized=!hash.startsWith('raw$');
		if (hash.startsWith('raw$'))hash=hash.slice(4);
		if (boundary<1 || !Number.isSafeInteger(version) || version<1 || !HASH.test(hash)) fail('STORE_INVALID_RECORD');
		return {version,hash,value,normalized};
	});
	if (new Set(records.map(record=>record.version)).size!==records.length) fail('STORE_INVALID_RECORD');
	return records.sort((left,right)=>right.version-left.version);
}

async function matches(password, hashes, normalized, environment) {
	if (!hashes.length) return false;
	const bytes=Buffer.from(password,'utf8');
	const header=Buffer.alloc(4);header.writeUInt32BE(bytes.length);
	const frame=Buffer.concat([header,bytes,Buffer.from([0]),Buffer.from(hashes.join('\n')+'\n')]);
	bytes.fill(0);
	try {
		const result=await execute('/usr/local/bin/sph-credentials',[normalized?'--check-history':'--verify-password'],frame,environment);
		if (![0,1].includes(result.status)) fail(normalized?'PASSWORD_UNSUPPORTED':'STORE_INVALID_RECORD');
		return result.status===0;
	} finally {frame.fill(0);}
}

// Only a protected internal EXTERNAL client calls this adapter. Caller metadata
// comes from the credential journal, and never from an LDAP user's target DN.
export async function internalLdapConfiguration(configuration) {
	const uri=new URL(configuration.uri);
	if (uri.protocol!=='ldaps:' || uri.username || uri.password || uri.pathname && uri.pathname!=='/' || uri.search || uri.hash) fail('STORE_INVALID_CONFIGURATION');
	for (const path of [configuration.caFile,configuration.certificateFile,configuration.keyFile]) {
		if (typeof path!=='string' || !path.startsWith('/')) fail('STORE_INVALID_CONFIGURATION');
		const item=await stat(path);
		if (!item.isFile()) fail('STORE_INVALID_CONFIGURATION');
		if (path===configuration.keyFile && ((item.mode&0o077)!==0 || item.uid!==process.getuid())) fail('STORE_INVALID_CONFIGURATION');
	}
	const environment={...process.env,LDAPTLS_CACERT:configuration.caFile,LDAPTLS_CERT:configuration.certificateFile,LDAPTLS_KEY:configuration.keyFile,LDAPTLS_REQCERT:'demand',LDAPTLS_PROTOCOL_MIN:'3.4'};
	const common=['-Q','-Y','EXTERNAL','-H',uri.href,'-o','nettimeout=3'];
	return {environment,common};
}

export async function createCredentialStore(configuration) {
	const {environment,common}=await internalLdapConfiguration(configuration);
	async function read(subject) {
		if (!subject || !UUID.test(subject.subjectKey) || typeof subject.dn!=='string' || !subject.dn.length || subject.dn.length>1024 || /[\0\r\n]/.test(subject.dn)) fail('STORE_INVALID_REQUEST');
		const result=await execute('/usr/local/bin/ldapsearch',[...common,'-LLL','-o','ldif-wrap=no','-b',subject.dn,'-s','base','(objectClass=sphCredentials)',
			'sphDirectoryKey','sphCredentialVersion','sphCredentialOperation','sphPasswordHistory','userPassword'],'',environment);
		try {
			if (result.status!==0) fail('STORE_UNAVAILABLE');
			const attributes=privateAttributes(result.output);
			return {attributes,...metadata(attributes,subject.subjectKey)};
		} finally {result.output.fill(0);}
	}
	return {
		async verify(request) {
			if (typeof request.password!=='string' || !request.password.length || Buffer.byteLength(request.password)>4096 || request.password.includes('\0') || !Number.isSafeInteger(request.version) || request.version<1) fail('STORE_INVALID_REQUEST');
			const current=await read(request);
			if (current.version!==request.version) return {valid:false};
			const hash=single(current.attributes,'userPassword');
			if (!hash.startsWith('{ARGON2}') || !HASH.test(hash.slice(8))) fail('STORE_INVALID_RECORD');
			return {valid:await matches(request.password,[hash.slice(8)],false,environment)};
		},
		async inspect(subject) {
			const {version,operationKey}=await read(subject);
			return {version,operationKey};
		},
		async apply(request) {
			if (!UUID.test(request.operationKey) || !Number.isSafeInteger(request.previousVersion) || request.previousVersion<0 || request.previousVersion>=2147483647
				|| typeof request.password!=='string' || Buffer.byteLength(request.password,'utf8')>4096 || request.password.includes('\0')) fail('STORE_INVALID_REQUEST');
			const current=await read(request);
			const nextVersion=request.previousVersion+1;
			if (current.operationKey===request.operationKey && current.version===nextVersion) {
				const installed=single(current.attributes,'userPassword');
				if (!installed.startsWith('{ARGON2}') || !HASH.test(installed.slice(8))) fail('STORE_INVALID_RECORD');
				if (!await matches(request.password,[installed.slice(8)],false,environment)) fail('OPERATION_INPUT_MISMATCH');
				return {version:nextVersion,operationKey:request.operationKey};
			}
			if (current.version!==request.previousVersion) fail('STORE_CONFLICT');
			if (request.password.length<12 || !/[a-z]/.test(request.password) || !/[A-Z]/.test(request.password) || !/\d/.test(request.password)) fail('PASSWORD_WEAK');
			const records=history(current.attributes);
			if (records.some(record=>record.version>current.version)) fail('STORE_INVALID_RECORD');
			if (request.currentPassword!==undefined) {
				if (typeof request.currentPassword!=='string' || !request.currentPassword.length || Buffer.byteLength(request.currentPassword,'utf8')>4096 || request.currentPassword.includes('\0')) fail('STORE_INVALID_REQUEST');
				const hash=single(current.attributes,'userPassword');
				if (!hash.startsWith('{ARGON2}') || !HASH.test(hash.slice(8)) || !await matches(request.currentPassword,[hash.slice(8)],false,environment)) fail('PASSWORD_INCORRECT');
			}
			if (await matches(request.password,records.filter(record=>record.normalized).map(record=>record.hash),true,environment)
				|| await matches(request.password,records.filter(record=>!record.normalized).map(record=>record.hash),false,environment)) fail('PASSWORD_REUSED');
			// Legacy projections created before history tracking still reject their
			// current raw password. New entries retain normalization-aware history.
			const previousHash=single(current.attributes,'userPassword',true);
			if (previousHash && (!previousHash.startsWith('{ARGON2}') || !HASH.test(previousHash.slice(8)))) fail('STORE_INVALID_RECORD');
			if (previousHash && await matches(request.password,[previousHash.slice(8)],false,environment)) fail('PASSWORD_REUSED');
			if (previousHash && current.version>0 && !records.some(record=>record.version===current.version)) {
				records.unshift({version:current.version,hash:previousHash.slice(8),value:current.version+'$raw$'+previousHash.slice(8),normalized:false});
			}
			const password=Buffer.from(request.password,'utf8');
			let generated;
			try {generated=await execute('/usr/local/bin/sph-credentials',[],password,environment);}
			finally {password.fill(0);}
			let material;
			try {
				if (generated.status!==0) fail('PASSWORD_UNSUPPORTED');
				material=JSON.parse(generated.output.toString('utf8'));
				if (!HASH.test(material.historyHash) || !HASH.test(material.userPassword?.slice(8)) || material.scramVerifiers?.length!==2) fail('STORE_INVALID_RECORD');
			} finally {generated.output.fill(0);}
			const replace=(name,values)=>'replace: '+name+'\n'+values.map(value=>name+':: '+Buffer.from(String(value)).toString('base64')+'\n').join('')+'-\n';
			const update=Buffer.from('dn:: '+Buffer.from(request.dn).toString('base64')+'\nchangetype: modify\n'
				+replace('userPassword',[material.userPassword])+replace('sphScramVerifier',material.scramVerifiers)
				+replace('sphCredentialVersion',[nextVersion])+replace('sphCredentialOperation',[request.operationKey])
				+replace('sphPasswordHistory',[nextVersion+'$'+material.historyHash,...records.slice(0,PASSWORD_HISTORY_LENGTH-1).map(record=>record.value)])+'\n');
			let result;
			try {result=await execute('/usr/local/bin/ldapmodify',[...common,'-e','!assert=(&(sphDirectoryKey='+request.subjectKey+')(sphCredentialVersion='+request.previousVersion+'))'],update,environment);}
			finally {update.fill(0);}
			result.output.fill(0);
			if (result.status===122) fail('STORE_CONFLICT');
			if (result.status!==0) fail('STORE_UNAVAILABLE');
			return {version:nextVersion,operationKey:request.operationKey};
		}
	};
}
