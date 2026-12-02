import { accountIsEligible } from '#lib/server/auth/account-eligibility.js';
import type { Prisma } from '#lib/server/generated/prisma/client.js';

export type LdapAuthorizationInput = {
	subjectKey: string;
	operation: string;
	purpose: 'application' | 'credential_store';
	credentialVersion: number;
	targetKey?: string;
	policy?: boolean;
};

const READ_OPERATIONS = new Set(['bind', 'search', 'compare', 'whoami', 'abandon', 'cancel', 'extended']);
const DENIED = { allowed: false } as const;
const employeeSelection = {
	id: true, dn: true, deletedAt: true, credentialState: true, credentialVersion: true,
	credentialOperations: { where: { deletedAt: null, state: { in: ['prepared','applied','needs_input'] } }, select: { id: true }, take: 1 },
	employee: { select: {
		accountStatus: true, credentialProvider: true, deletedAt: true, retiredAt: true, deletionScheduledOn: true,
		roleGrants: { where: { deletedAt: null, role: { deletedAt: null } }, select: { scopeType: true } }
	} }
} satisfies Prisma.LdapIdentitySelect;

function canAuthenticateEmployee(identity: Prisma.LdapIdentityGetPayload<{ select: typeof employeeSelection }>) {
	return !identity.deletedAt && identity.credentialState === 'ready' && identity.credentialVersion > 0 &&
		!identity.credentialOperations.length && identity.employee.credentialProvider === 'ldap' &&
		accountIsEligible(identity.employee);
}

export async function ldapAuthorization(database: Prisma.TransactionClient, input: LdapAuthorizationInput) {
	const settings = await database.ldapSettings.findUnique({ where: { settingsKey: 'primary' } });
	if (!settings || settings.deletedAt || input.purpose === 'application' && !settings.publicEnabled) return DENIED;
	const policy={directoryBaseDn:settings.baseDn,maximumAttributes:settings.publicAttributes,policyRevision:String(settings.revision)};
	if (input.purpose === 'credential_store' && input.operation !== 'bind') return DENIED;
	const delegation = input.operation === 'proxy';
	if (delegation) {
		if (!input.targetKey || input.targetKey === input.subjectKey || input.purpose !== 'application' || input.policy) return DENIED;
	} else if (!READ_OPERATIONS.has(input.operation) && input.operation !== 'password_modify') return DENIED;
	if (input.operation === 'password_modify' && input.targetKey !== input.subjectKey) return DENIED;
	const [identity, service] = await Promise.all([
		database.ldapIdentity.findUnique({ where: { directoryKey: input.subjectKey }, select: employeeSelection }),
		database.ldapServiceAccount.findUnique({ where: { accountKey: input.subjectKey }, select: {
			id: true, dn: true, deletedAt: true, enabled: true, credentialVersion: true,
			sourceVersion: true, appliedVersion: true, searchBaseDn: true, publicAttributes: true, proxyTargetKeys: true,
			credentialOperations: { where: { deletedAt: null, state: { in: ['prepared','applied','needs_input'] } }, select: { id: true }, take: 1 }
		} })
	]);
	if (identity && service) return DENIED;
	if (identity) {
		if (delegation || identity.credentialVersion !== input.credentialVersion || !canAuthenticateEmployee(identity)) return DENIED;
		return { ...policy,allowed: true, kind: 'employee', dn: identity.dn, credentialVersion: identity.credentialVersion, searchBaseDn: settings.baseDn, publicAttributes: settings.publicAttributes };
	}
	if (service && !service.deletedAt && service.enabled && service.credentialVersion === input.credentialVersion && !service.credentialOperations.length
		&& service.sourceVersion === service.appliedVersion && input.purpose === 'application') {
		if (delegation && input.targetKey) {
			if (!service.proxyTargetKeys.includes(input.targetKey)) return DENIED;
			const target = await database.ldapIdentity.findUnique({ where: { directoryKey: input.targetKey }, select: employeeSelection });
			return target && canAuthenticateEmployee(target) ? { allowed: true } : DENIED;
		}
		if (!READ_OPERATIONS.has(input.operation)) return DENIED;
		return { ...policy,policyRevision:policy.policyRevision+'/'+service.sourceVersion,allowed: true, kind: 'service_account', dn: service.dn, credentialVersion: service.credentialVersion, searchBaseDn: service.searchBaseDn, publicAttributes: service.publicAttributes };
	}
	return DENIED;
}
