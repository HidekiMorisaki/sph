import { isIP } from 'node:net';
import { readFile,stat } from 'node:fs/promises';
import type { PrismaClient } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import { changeEmployeeCredential,CredentialOperationError,type CredentialStore } from './credential-operations.js';
import { commonCredentialStore,commonCredentialStoreConfigured } from './credential-store-client.js';
import { createMutualTlsService } from '../../../../../ldap/mutual-tls-service.mjs';

type Configuration=Parameters<typeof createMutualTlsService>[0];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SUBJECT=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ERRORS=new Map([
	['STORE_INVALID_REQUEST',400],['INVALID_REQUEST',400],['PASSWORD_INCORRECT',400],['PASSWORD_WEAK',400],
	['PASSWORD_UNSUPPORTED',400],['PASSWORD_REUSED',400],['BIND_PROOF_INVALID',409],['ACCOUNT_UNAVAILABLE',403],
	['OPERATION_INPUT_MISMATCH',409],['OPERATION_IN_PROGRESS',409],['OPERATION_CONFLICT',409]
]);

// The pinned mutual-TLS peer is the LDAP engine. A browser session and an LDAP
// application service account cannot assert a bound identity on this listener.
export async function createLdapPasswordService(configuration: Configuration,database: PrismaClient,store: CredentialStore) {
	return createMutualTlsService(configuration,{
		'/v1/ldap-password-operations':{keys:['subjectKey','credentialVersion','operationKey','password','currentPassword'],execute:async input=>{
			const {subjectKey,credentialVersion,operationKey,password,currentPassword}=input;
			if (typeof subjectKey!=='string' || !SUBJECT.test(subjectKey) || typeof credentialVersion!=='number' || !Number.isInteger(credentialVersion)
				|| credentialVersion<1 || credentialVersion>2147483647 || typeof operationKey!=='string' || !UUID.test(operationKey)
				|| typeof password!=='string' || !password.length || password.length>1024 || password.includes('\0')
				|| currentPassword!==undefined && (typeof currentPassword!=='string' || !currentPassword.length || currentPassword.length>1024 || currentPassword.includes('\0')))
				throw new CredentialOperationError('STORE_INVALID_REQUEST');
			const identity=await database.ldapIdentity.findUnique({where:{directoryKey:subjectKey},select:{employeeId:true,
				credentialOperations:{where:{deletedAt:null,state:{in:['prepared','applied','needs_input']}},select:{operationKey:true,kind:true,actorEmployeeId:true}}}});
			if (!identity)throw new CredentialOperationError('BIND_PROOF_INVALID');
			const pending=identity.credentialOperations;
			if (pending.length && (pending.length!==1 || pending[0].kind!=='password_change' || pending[0].actorEmployeeId!==identity.employeeId))
				throw new CredentialOperationError('OPERATION_IN_PROGRESS');
			return changeEmployeeCredential(database,store,{employeeId:identity.employeeId,actorId:identity.employeeId,kind:'password_change',password,
				...(typeof currentPassword==='string'?{currentPassword}:{}),operationKey:pending[0]?.operationKey??operationKey,bindingProof:{subjectKey,version:credentialVersion}});
		}}
	},ERRORS,error=>error instanceof CredentialOperationError?error.code:'STORE_UNAVAILABLE');
}

let starting:ReturnType<typeof createLdapPasswordService>|undefined;

export function startLdapPasswordService() {
	const configuredPort=process.env.SPH_LDAP_PASSWORD_PORT;
	if (!configuredPort)return;
	if (starting)return starting;
	starting=(async()=>{
		const port=Number(configuredPort),host=process.env.SPH_LDAP_PASSWORD_BIND_HOST??'';
		const fingerprintFile=process.env.SPH_LDAP_PASSWORD_CLIENT_FINGERPRINTS_FILE;
		if (!/^[0-9]+$/.test(configuredPort) || !Number.isInteger(port) || port<1 || port>65535 || !isIP(host)
			|| !fingerprintFile || !commonCredentialStoreConfigured())throw new Error('LDAP password service configuration is unavailable.');
		const metadata=await stat(fingerprintFile);
		if (!metadata.isFile() || metadata.size>4096 || process.platform!=='win32' && (metadata.uid!==process.getuid?.() || (metadata.mode&0o077)!==0))
			throw new Error('LDAP password client configuration is unavailable.');
		const clientFingerprints=JSON.parse(await readFile(fingerprintFile,'utf8')) as unknown;
		if (!Array.isArray(clientFingerprints) || clientFingerprints.some(value=>typeof value!=='string'))throw new Error('LDAP password client configuration is invalid.');
		const server=await createLdapPasswordService({
			caFile:process.env.SPH_LDAP_PASSWORD_CA_FILE??'',certificateFile:process.env.SPH_LDAP_PASSWORD_CERTIFICATE_FILE??'',
			keyFile:process.env.SPH_LDAP_PASSWORD_KEY_FILE??'',clientFingerprints
		},getPrisma(),commonCredentialStore());
		await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
		const close=()=>server.close();
		process.once('SIGTERM',close);process.once('SIGINT',close);
		return server;
	})();
	return starting;
}
