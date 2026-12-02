import { request } from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import type { CredentialStore } from './credential-operations.js';
import { CredentialOperationError } from './credential-operations.js';

export type CommonCredentialStore = CredentialStore;

export function commonCredentialStoreConfigured() {
	return Boolean(process.env.SPH_LDAP_CREDENTIAL_ORIGIN);
}

export async function internalLdapRequest(path: string, input: unknown,timeoutMs=20000) {
		// Match the native DN output cap (64 KiB), allowing sixfold JSON escaping
		// and 1 KiB for the response envelope and delimiters for up to 100 DNs.
		const responseLimit = path === '/v1/ldap-directory-identifiers' ? 385 * 1024 : 4096;
		let origin: URL;
		try {
			origin=new URL(process.env.SPH_LDAP_CREDENTIAL_ORIGIN ?? '');
			if (origin.protocol!=='https:' || origin.username || origin.password || origin.pathname!=='/' || origin.search || origin.hash) throw new Error();
		} catch { throw new CredentialOperationError('STORE_UNAVAILABLE'); }
		const paths=[process.env.SPH_LDAP_CREDENTIAL_CA_FILE,process.env.SPH_LDAP_CREDENTIAL_CERTIFICATE_FILE,process.env.SPH_LDAP_CREDENTIAL_KEY_FILE];
		const files: Buffer[]=[];
		try {
			for (const [index,path] of paths.entries()) {
				if (!path) throw new Error();
				const metadata=await stat(path);
				if (!metadata.isFile() || metadata.size>65536 || index===2 && process.platform!=='win32' && ((metadata.mode&0o077)!==0 || metadata.uid!==process.getuid!())) throw new Error();
				files.push(await readFile(path));
			}
		} catch {for(const file of files)file.fill(0);throw new CredentialOperationError('STORE_UNAVAILABLE');}
		const body=Buffer.from(JSON.stringify(input));
		try {
			return await new Promise<unknown>((resolve,reject)=>{
				const fail=()=>reject(new CredentialOperationError('STORE_UNAVAILABLE'));
				const outgoing=request(new URL(path,origin),{
					method:'POST',agent:false,ca:files[0],cert:files[1],key:files[2],minVersion:'TLSv1.3',rejectUnauthorized:true,
					headers:{'content-type':'application/json','content-length':body.length},timeout:timeoutMs
				},incoming=>{
					let length=0;
					const chunks: Buffer[]=[];
					incoming.on('error',fail);
					incoming.on('data',(chunk:Buffer)=>{
						length+=chunk.length;
						if(length>responseLimit){incoming.destroy();fail();return;}
						chunks.push(chunk);
					});
					incoming.on('end',()=>{
						try {
							const envelope=JSON.parse(Buffer.concat(chunks).toString('utf8'));
							if(incoming.statusCode===200 && envelope.status==='success' && envelope.responseCode===200) {resolve(envelope.data);return;}
							const code=envelope.error?.code;
							if([400,409].includes(incoming.statusCode??0) && ['STORE_INVALID_REQUEST','PASSWORD_WEAK','PASSWORD_REUSED','PASSWORD_INCORRECT','PASSWORD_UNSUPPORTED','STORE_CONFLICT','OPERATION_INPUT_MISMATCH','DIRECTORY_INVALID_DN','DIRECTORY_NAME_COLLISION','DIRECTORY_DUPLICATE_IDENTITY'].includes(code)) {
								reject(new CredentialOperationError(code));return;
							}
							fail();
						} catch {fail();}
					});
				});
				const deadline=setTimeout(()=>outgoing.destroy(),timeoutMs);
				outgoing.once('close',()=>clearTimeout(deadline));
				outgoing.on('timeout',()=>outgoing.destroy());
				outgoing.on('error',fail);
				outgoing.end(body);
			});
		} finally {body.fill(0);for(const file of files)file.fill(0);}
	}

export function commonCredentialStore(): CommonCredentialStore {

	async function marker(path: string,input: unknown) {
		const value=await internalLdapRequest(path,input) as { version?:unknown;operationKey?:unknown } | null;
		if (!value || !Number.isSafeInteger(value.version) || Number(value.version)<0 || Number(value.version)>2147483647
			|| value.operationKey!==null && (typeof value.operationKey!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.operationKey))) throw new CredentialOperationError('STORE_UNAVAILABLE');
		return {version:Number(value.version),operationKey:value.operationKey as string|null};
	}
	return {
		inspect:subject=>marker('/v1/ldap-credential-observations',subject),
		apply:input=>marker('/v1/ldap-credential-operations',input),
		async verify(input) {
			const value=await internalLdapRequest('/v1/ldap-credential-verifications',input) as { valid?:unknown } | null;
			if (!value || typeof value.valid!=='boolean') throw new CredentialOperationError('STORE_UNAVAILABLE');
			return {valid:value.valid};
		}
	};
}

export async function observeCommonCredentialStore() {
	const value=await internalLdapRequest('/v1/ldap-store-status',{},3000) as Record<string,unknown>|null;
	if(!value || value.ready!==true || value.configurationVersion!==1 || typeof value.baseDn!=='string' || !value.baseDn || value.baseDn.length>1024
		|| typeof value.certificateNotAfter!=='string' || !Number.isFinite(Date.parse(value.certificateNotAfter)))throw new CredentialOperationError('STORE_UNAVAILABLE');
	const limits=['searchSizeLimit','searchTimeLimitSeconds','connectionLimit','pageSizeLimit'] as const;
	if(limits.some(key=>!Number.isInteger(value[key]) || Number(value[key])<1 || Number(value[key])>1000000))throw new CredentialOperationError('STORE_UNAVAILABLE');
	let externalKerberos: {realm:string; servicePrincipal:string} | null | undefined;
	if (value.externalKerberos === null) externalKerberos = null;
	else if (value.externalKerberos !== undefined) {
		const profile = value.externalKerberos as Record<string, unknown>;
		if (typeof profile.realm !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/u.test(profile.realm) ||
			typeof profile.servicePrincipal !== 'string' || profile.servicePrincipal.length > 514 ||
			!/^ldap\/[a-z0-9.-]+@[A-Za-z0-9._-]+$/u.test(profile.servicePrincipal) || !profile.servicePrincipal.endsWith('@' + profile.realm)) {
			throw new CredentialOperationError('STORE_UNAVAILABLE');
		}
		externalKerberos = {realm:profile.realm, servicePrincipal:profile.servicePrincipal};
	}
	return {baseDn:value.baseDn,certificateNotAfter:new Date(value.certificateNotAfter).toISOString(),
		searchSizeLimit:Number(value.searchSizeLimit),searchTimeLimitSeconds:Number(value.searchTimeLimitSeconds),connectionLimit:Number(value.connectionLimit),pageSizeLimit:Number(value.pageSizeLimit),
		...(externalKerberos !== undefined ? {externalKerberos} : {})};
}
