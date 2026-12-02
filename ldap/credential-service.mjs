import { CredentialStoreError } from './credential-store.mjs';
import { createMutualTlsService } from './mutual-tls-service.mjs';

const PUBLIC_ERRORS=new Map([
	['STORE_INVALID_REQUEST',400],['PASSWORD_WEAK',400],['PASSWORD_REUSED',400],
	['PASSWORD_INCORRECT',400],['PASSWORD_UNSUPPORTED',400],['STORE_CONFLICT',409],['OPERATION_INPUT_MISMATCH',409],
	['DIRECTORY_INVALID_DN',400],['DIRECTORY_NAME_COLLISION',409],['DIRECTORY_DUPLICATE_IDENTITY',409]
]);

export async function createCredentialService(configuration,store,directory,status) {
	const resources={
		'/v1/ldap-credential-operations':{keys:['subjectKey','dn','operationKey','previousVersion','password','currentPassword'],execute:value=>store.apply(value)},
		'/v1/ldap-credential-observations':{keys:['subjectKey','dn'],execute:value=>store.inspect(value)},
		'/v1/ldap-credential-verifications':{keys:['subjectKey','dn','version','password'],execute:value=>store.verify(value)},
		...(status?{'/v1/ldap-store-status':{keys:[],execute:async()=>status()}}:{}),
		...(directory?{
			'/v1/ldap-directory-projections':{limit:1048576,keys:['subjectKey','dn','version','kind','deleted','attributes'],execute:value=>directory.apply(value)},
			'/v1/ldap-directory-identifiers':{keys:['dns'],execute:async value=>({dns:await directory.normalize(value.dns)})},
			'/v1/ldap-directory-collisions':{keys:['uid','subjectKey'],execute:value=>directory.collision(value.uid,value.subjectKey)}
		}:{})
	};
	return createMutualTlsService(configuration,resources,PUBLIC_ERRORS,error=>error instanceof CredentialStoreError?error.code:'STORE_UNAVAILABLE');
}
