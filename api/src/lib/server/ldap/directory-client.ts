import { internalLdapRequest } from './credential-store-client.js';
import { CredentialOperationError } from './credential-operations.js';

export type DirectoryProjection = {
	subjectKey: string;
	dn: string;
	version: string;
	kind: 'employee' | 'service_account' | 'group' | 'posix_group';
	deleted: boolean;
	attributes: Record<string,string[]>;
};
export type DirectoryStore = {
	normalize(dns: string[]): Promise<string[]>;
	apply(projection: DirectoryProjection): Promise<{version: string;dn: string}>;
	collision(uid: string,subjectKey: string): Promise<{collision: boolean}>;
};

export function directoryStoreClient(): DirectoryStore {
	return {
		async normalize(dns) {
			const normalized:string[]=[];
			let batch:string[]=[];
			const emptyBodyBytes=Buffer.byteLength('{"dns":[]}');
			let bytes=emptyBodyBytes;
			const requestBatch=async () => {
				const response=await internalLdapRequest('/v1/ldap-directory-identifiers',{dns:batch}) as {dns?:unknown}|null;
				if (!response || !Array.isArray(response.dns) || response.dns.length!==batch.length ||
					response.dns.some(value=>typeof value!=='string' || !value.length || value.length>4096)) throw new CredentialOperationError('STORE_UNAVAILABLE');
				normalized.push(...response.dns);
			};
			for (const dn of dns) {
				const itemBytes=Buffer.byteLength(JSON.stringify(dn));
				if (itemBytes+emptyBodyBytes>16384) throw new CredentialOperationError('DIRECTORY_INVALID_DN');
				if (batch.length===100 || (batch.length && bytes+1+itemBytes>16384)) {
					await requestBatch();
					batch=[];
					bytes=emptyBodyBytes;
				}
				bytes+=itemBytes+(batch.length?1:0);
				batch.push(dn);
			}
			if (batch.length) await requestBatch();
			return normalized;
		},
		async apply(projection) {
			const response=await internalLdapRequest('/v1/ldap-directory-projections',projection) as {version?:unknown;dn?:unknown}|null;
			if(!response || typeof response.version!=='string' || !/^[1-9][0-9]{0,18}$/.test(response.version) || BigInt(response.version)>9223372036854775807n
				|| typeof response.dn!=='string' || !response.dn.length || response.dn.length>4096)throw new CredentialOperationError('STORE_UNAVAILABLE');
			return {version:response.version,dn:response.dn};
		},
		async collision(uid,subjectKey) {
			const response=await internalLdapRequest('/v1/ldap-directory-collisions',{uid,subjectKey}) as {collision?:unknown}|null;
			if(!response || typeof response.collision!=='boolean')throw new CredentialOperationError('STORE_UNAVAILABLE');
			return {collision:response.collision};
		}
	};
}
