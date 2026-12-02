import { executeNativeLdap, internalLdapConfiguration, CredentialStoreError } from './credential-store.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_VERSION=9223372036854775807n;
const EMPLOYEE_ATTRIBUTES=new Set(['uid','cn','givenName','sn','mail','employeeNumber','ou','o','title','description','uidNumber','gidNumber','homeDirectory','loginShell']);
const GROUP_ATTRIBUTES=new Set(['cn','description','member','gidNumber']);
const SERVICE_ATTRIBUTES=new Set(['uid','cn','description']);
const POSIX_GROUP_ATTRIBUTES=new Set(['cn','description','gidNumber','memberUid']);

function objectClasses(projection) {
	if(projection.kind==='group')return ['groupOfNames','sphCredentials'];
	if(projection.kind==='posix_group')return ['posixGroup','sphCredentials'];
	if(projection.kind==='service_account')return ['organizationalRole','sphCredentials'];
	const classes=['inetOrgPerson','sphCredentials'];
	if(projection.attributes.uidNumber?.length)classes.push('posixAccount');
	return classes;
}

function fail(code) {throw new CredentialStoreError(code);}
function ldif(name,values) {return values.map(value=>name+':: '+Buffer.from(String(value)).toString('base64')+'\n').join('');}
function filterValue(value) {return Buffer.from(value,'utf8').reduce((text,byte)=>text+'\\'+byte.toString(16).padStart(2,'0'),'');}
function splitDn(dn) {
	for(let index=0;index<dn.length;index++) {
		if(dn[index]==='\\'){index++;continue;}
		if(dn[index]===',')return [dn.slice(0,index),dn.slice(index+1)];
	}
	fail('DIRECTORY_INVALID_DN');
}
function belowBase(dn,baseDn) {
	for(let index=0;index<dn.length;index++) {
		if(dn[index]==='\\'){index++;continue;}
		if(dn[index]===',' && dn.slice(index+1)===baseDn)return true;
	}
	return false;
}
function version(value) {
	if(typeof value!=='string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value)>MAX_VERSION)fail('STORE_INVALID_REQUEST');
	return BigInt(value);
}
function parseEntries(output) {
	const entries=[];
	let current=null;
	for(const line of output.toString('utf8').split(/\r?\n/)) {
		if(!line || line.startsWith('#'))continue;
		const match=/^([A-Za-z][A-Za-z0-9]*)(::?) (.*)$/.exec(line);
		if(!match)fail('STORE_INVALID_RECORD');
		const name=match[1].toLowerCase();
		const value=match[2]==='::'?Buffer.from(match[3],'base64').toString('utf8'):match[3];
		if(name==='dn'){current=new Map();entries.push(current);}
		if(!current)fail('STORE_INVALID_RECORD');
		current.set(name,[...(current.get(name)??[]),value]);
	}
	return entries;
}

export async function normalizeDirectoryDns(dns) {
	if(!Array.isArray(dns) || dns.length<1 || dns.length>100 || dns.some(dn=>typeof dn!=='string' || !dn.length || Buffer.byteLength(dn)>4096 || /[\0\r\n]/.test(dn)))fail('STORE_INVALID_REQUEST');
	const result=await executeNativeLdap('/usr/local/sbin/slapdn',['-N','-f','/etc/openldap/normalization.conf','--',...dns],'',process.env);
	if(result.status!==0)fail('DIRECTORY_INVALID_DN');
	const normalized=result.output.toString('utf8').trimEnd().split('\n');
	if(normalized.length!==dns.length)fail('STORE_INVALID_RECORD');
	return normalized;
}

export async function createDirectoryStore(configuration) {
	const {environment,common}=await internalLdapConfiguration(configuration);
	const [baseDn]=await normalizeDirectoryDns([configuration.baseDn]);
	async function command(tool,args,input='') {
		const result=await executeNativeLdap('/usr/local/bin/'+tool,[...common,...args],input,environment);
		return result;
	}
	async function find(subjectKey) {
		const result=await command('ldapsearch',['-LLL','-o','ldif-wrap=no','-b',baseDn,'-s','sub','(sphDirectoryKey='+subjectKey+')','sphDirectoryKey','sphProjectionVersion','objectClass']);
		if(result.status!==0)fail('STORE_UNAVAILABLE');
		const entries=parseEntries(result.output);
		if(entries.length>1)fail('DIRECTORY_DUPLICATE_IDENTITY');
		return entries[0]??null;
	}
	async function modify(dn,changes,assertion) {
		const result=await command('ldapmodify',['-e','!assert='+assertion],ldif('dn',[dn])+'changetype: modify\n'+changes+'\n');
		if(result.status===122)fail('STORE_CONFLICT');
		if(result.status!==0)fail('STORE_UNAVAILABLE');
	}
	return {
		normalize:normalizeDirectoryDns,
		async apply(projection) {
			if(!projection || !UUID.test(projection.subjectKey) || !['employee','service_account','group','posix_group'].includes(projection.kind)
				|| typeof projection.deleted!=='boolean' || !projection.attributes || typeof projection.attributes!=='object' || Array.isArray(projection.attributes))fail('STORE_INVALID_REQUEST');
			const incoming=version(projection.version);
			const [dn]=await normalizeDirectoryDns([projection.dn]);
			if(!belowBase(dn,baseDn))fail('STORE_INVALID_REQUEST');
			const allowed=projection.kind==='group'?GROUP_ATTRIBUTES:projection.kind==='posix_group'?POSIX_GROUP_ATTRIBUTES:projection.kind==='service_account'?SERVICE_ATTRIBUTES:EMPLOYEE_ATTRIBUTES;
			for(const [attribute,values] of Object.entries(projection.attributes)) {
				if(!allowed.has(attribute) || !Array.isArray(values) || values.length>10000 || values.some(value=>typeof value!=='string' || Buffer.byteLength(value)>4096 || value.includes('\0')))fail('STORE_INVALID_REQUEST');
			}
			let entry=await find(projection.subjectKey);
			if(entry) {
				const expectedClass=projection.kind==='group'?'groupofnames':projection.kind==='posix_group'?'posixgroup':projection.kind==='service_account'?'organizationalrole':'inetorgperson';
				if(!entry.get('objectclass')?.some(value=>value.toLowerCase()===expectedClass))fail('STORE_CONFLICT');
				const stored=entry.get('sphprojectionversion')?.[0];
				if(!stored)fail('STORE_INVALID_RECORD');
				if(version(stored)>=incoming)return {version:stored,dn:entry.get('dn')[0]};
				const oldDn=entry.get('dn')[0];
				const expected='(&(sphDirectoryKey='+projection.subjectKey+')(sphProjectionVersion='+stored+'))';
				if(projection.deleted) {
					// Keep a versioned tombstone until coordinated retention permits
					// removal. An older retry can never recreate a deleted identity.
					const members=projection.kind==='group'?'replace: member\n'+ldif('member',[baseDn])+'-\n':projection.kind==='posix_group'?'replace: memberUid\n-\n':'';
					await modify(oldDn,members+'replace: sphProjectionVersion\nsphProjectionVersion: '+projection.version+'\n-\nreplace: sphDirectoryState\nsphDirectoryState: deleted\n-\n',expected);
					return {version:projection.version,dn:oldDn};
				}
				const [normalizedOld]=await normalizeDirectoryDns([oldDn]);
				if(normalizedOld!==dn) {
					const [rdn,parent]=splitDn(dn);
					// Callers serialize this account's jobs and credential operations.
					// LDAP applies the RDN change and its reference overlays natively.
					const result=await command('ldapmodify',['-e','!assert='+expected],ldif('dn',[oldDn])+'changetype: modrdn\n'+ldif('newrdn',[rdn])+'deleteoldrdn: 1\n'+ldif('newsuperior',[parent])+'\n');
					if(result.status===122)fail('STORE_CONFLICT');
					if(result.status!==0)fail(result.status===68?'DIRECTORY_NAME_COLLISION':'STORE_UNAVAILABLE');
				}
				const attributes={...projection.attributes};
				if(projection.kind==='group' && !attributes.member?.length)attributes.member=[baseDn];
				const changes='replace: objectClass\n'+ldif('objectClass',objectClasses(projection))+'-\n'
					+[...allowed].map(attribute=>'replace: '+attribute+'\n'+ldif(attribute,attributes[attribute]??[])+'-\n').join('')
					+'replace: sphProjectionVersion\nsphProjectionVersion: '+projection.version+'\n-\nreplace: sphDirectoryState\nsphDirectoryState: active\n-\n';
				await modify(dn,changes,expected);
				return {version:projection.version,dn};
			}
			const classes=objectClasses(projection);
			const attributes={...projection.attributes};
			if(projection.kind==='group' && (projection.deleted || !attributes.member?.length))attributes.member=[baseDn];
			const content=ldif('dn',[dn])+ldif('objectClass',classes)+ldif('sphDirectoryKey',[projection.subjectKey])
				+ldif('sphProjectionVersion',[projection.version])+ldif('sphDirectoryState',[projection.deleted?'deleted':'active'])+(['group','posix_group'].includes(projection.kind)?'':ldif('sphCredentialVersion',['0']))
				+Object.entries(attributes).map(([name,values])=>ldif(name,values)).join('')+'\n';
			const result=await command('ldapadd',[],content);
			if(result.status===68)fail('DIRECTORY_NAME_COLLISION');
			if(result.status!==0)fail('STORE_UNAVAILABLE');
			return {version:projection.version,dn};
		},
		async collision(uid,subjectKey) {
			if(typeof uid!=='string' || Buffer.byteLength(uid)>1024 || !UUID.test(subjectKey))fail('STORE_INVALID_REQUEST');
			const result=await command('ldapsearch',['-LLL','-o','ldif-wrap=no','-b',baseDn,'-s','sub','(&(uid='+filterValue(uid)+')(!(sphDirectoryKey='+subjectKey+')))','1.1']);
			if(result.status!==0)fail('STORE_UNAVAILABLE');
			return {collision:parseEntries(result.output).length>0};
		}
	};
}
