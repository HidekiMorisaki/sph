import { getPrisma } from '#lib/server/prisma.js';
import { success, throwApiError } from '#lib/server/api/response.js';
import { authenticateLdapMachine, signLdapMachineResponse, LDAP_MACHINE_WINDOW_MS } from '#lib/server/ldap/machine-auth.js';
import { ldapAuthorization, type LdapAuthorizationInput } from '#lib/server/ldap/authorization.js';

const SUBJECT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function POST({ request }: { request: Request }) {
	const authentication = await authenticateLdapMachine(request);
	try {
		let input: LdapAuthorizationInput;
		try {
			const value = JSON.parse(authentication.body.toString('utf8')) as Record<string, unknown>;
			if (!value || Array.isArray(value) || typeof value.subjectKey !== 'string' || !SUBJECT.test(value.subjectKey)
				|| typeof value.operation !== 'string' || value.operation.length > 32
				|| typeof value.credentialVersion !== 'number' || !Number.isSafeInteger(value.credentialVersion) || value.credentialVersion < 1 || value.credentialVersion > 2147483647
				|| typeof value.purpose !== 'string' || !['application','credential_store'].includes(value.purpose)
				|| value.targetKey !== undefined && (typeof value.targetKey !== 'string' || !SUBJECT.test(value.targetKey))
				|| value.policy !== undefined && typeof value.policy !== 'boolean'
				|| Object.keys(value).some(key => !['subjectKey','operation','purpose','targetKey','credentialVersion','policy'].includes(key))) throw new Error();
			input = value as LdapAuthorizationInput;
		} catch { return throwApiError(400, 'INVALID_REQUEST', 'The authorization request is invalid.'); }
		try {
			const result = await getPrisma().$transaction(async database => {
				const [{ now }] = await database.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
				if (Math.abs(now.getTime() - authentication.timestamp) > LDAP_MACHINE_WINDOW_MS) return null;
				await database.ldapMachineRequest.create({ data: {
					requestKey: authentication.requestKey, keyId: authentication.keyId,
					expiresAt: new Date(authentication.timestamp + LDAP_MACHINE_WINDOW_MS)
				} });
				return ldapAuthorization(database, input);
			});
			if (!result) return throwApiError(401, 'MACHINE_AUTHENTICATION_REQUIRED', 'Machine authentication is required.');
			return await signLdapMachineResponse(authentication, success(result));
		} catch (error) {
			if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
				return throwApiError(401, 'MACHINE_AUTHENTICATION_REQUIRED', 'Machine authentication is required.');
			}
			throw error;
		}
	} finally { authentication.replyKey.fill(0); }
}
