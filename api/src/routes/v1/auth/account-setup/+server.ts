import { employeeReferenceDate } from '#lib/server/api/employee-derived.js';
import { hashPassword } from '#lib/server/auth/session.js';
import { isStrongPassword } from '#lib/server/auth/password.js';
import { invitationHash, readInvitationToken } from '#lib/server/auth/invitation.js';
import { writeAuditLog } from '#lib/server/api/admin.js';
import { failure, success } from '#lib/server/api/response.js';
import { getPrisma } from '#lib/server/prisma.js';
import { activateCommonAccount } from '#lib/server/auth/common-activation.js';
import { commonCredentialStore, commonCredentialStoreConfigured } from '#lib/server/ldap/credential-store-client.js';
import { CredentialOperationError } from '#lib/server/ldap/credential-operations.js';
import { accountIsEligible } from '#lib/server/auth/account-eligibility.js';

const invalid = () => failure(400, 'INVALID_INVITATION', 'This invitation is invalid or has expired.');

export async function POST({ request }: import('./$types').RequestEvent) {
	const token = readInvitationToken(request.headers);
	if (!token) return invalid();
	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	const password = body && typeof body === 'object' && !Array.isArray(body) ? body.password : null;
	if (typeof password !== 'string' || password.length > 1024 || password.includes('\0') || !isStrongPassword(password)) {
		return failure(400, 'INVALID_PASSWORD', 'Choose a password of at least 12 characters with uppercase, lowercase, and numbers.');
	}
	const tokenHash = invitationHash(token);
	const candidate = await getPrisma().$queryRaw<Array<{ id: number; employeeId:number; credentialProvider:string }>>`
		SELECT invitation.id,employee.id AS "employeeId",employee.credential_provider AS "credentialProvider"
		FROM account_invitations invitation JOIN employees employee ON employee.id=invitation.employee_id
		WHERE invitation.token_hash=${tokenHash} AND invitation.used_at IS NULL AND invitation.deleted_at IS NULL AND invitation.expires_at>clock_timestamp() LIMIT 1`;
	if (!candidate.length) return invalid();
	if (commonCredentialStoreConfigured() || candidate[0].credentialProvider==='ldap') {
		try {await activateCommonAccount(getPrisma(),commonCredentialStore(),tokenHash,password);}
		catch(error) {
			if(error instanceof CredentialOperationError && ['INVITATION_INVALID','ACCOUNT_UNAVAILABLE'].includes(error.code))return invalid();
			if(error instanceof CredentialOperationError && ['PASSWORD_WEAK','PASSWORD_UNSUPPORTED','PASSWORD_REUSED','INVALID_REQUEST'].includes(error.code))return failure(400,'INVALID_PASSWORD','Choose a different password.');
			const response=failure(503,'SERVICE_UNAVAILABLE','The common credential service is not ready.');
			response.headers.set('Retry-After','2');return response;
		}
		const response=success({accountActivated:true});response.headers.set('Cache-Control','no-store');return response;
	}
	const passwordHash = await hashPassword(password);
	const activated = await getPrisma().$transaction(async tx => {
		await tx.$queryRaw`SELECT id FROM employees WHERE id=${candidate[0].employeeId} FOR UPDATE`;
		const locked = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM account_invitations WHERE token_hash = ${tokenHash} AND used_at IS NULL AND deleted_at IS NULL AND expires_at > CURRENT_TIMESTAMP FOR UPDATE`;
		if (!locked.length) return false;
		const invitation = await tx.accountInvitation.findFirst({ where: {
			id: locked[0].id, tokenHash, usedAt: null, deletedAt: null, expiresAt: { gt: new Date() },
			employee: {
				deletedAt: null, accountStatus: 'unprovisioned',
				AND: [{OR: [{ retiredAt: null }, { retiredAt: { gt: employeeReferenceDate() } }]},{OR:[{deletionScheduledOn:null},{deletionScheduledOn:{gt:employeeReferenceDate()}}]}],
				roleGrants: { some: { deletedAt: null, scopeType: { in: ['global', 'own_branch'] }, role: { deletedAt: null } } }
			}
		}, select: { id: true, employeeId: true, emailAtIssue: true, employee: { select: {
			email:true,accountStatus:true,deletedAt:true,retiredAt:true,deletionScheduledOn:true,
			roleGrants:{where:{deletedAt:null,role:{deletedAt:null}},select:{scopeType:true}}
		} } } });
		if (!invitation || invitation.emailAtIssue !== invitation.employee.email || !accountIsEligible(invitation.employee,true)) return false;
		const updated = await tx.employee.updateMany({ where: {
			id: invitation.employeeId, email: invitation.emailAtIssue, deletedAt: null, accountStatus: 'unprovisioned'
		}, data: { passwordHash, accountStatus: 'active' } });
		if (updated.count !== 1) return false;
		await tx.accountInvitation.update({ where: { id: invitation.id }, data: { usedAt: new Date() } });
		await tx.accountInvitation.updateMany({ where: {
			employeeId: invitation.employeeId, id: { not: invitation.id }, usedAt: null, deletedAt: null
		}, data: { deletedAt: new Date() } });
		await tx.session.updateMany({ where: { employeeId: invitation.employeeId, deletedAt: null }, data: { deletedAt: new Date() } });
		await writeAuditLog(tx, invitation.employeeId, 'activate_account', 'employee', invitation.employeeId);
		return true;
	}, { isolationLevel: 'ReadCommitted' });
	if (!activated) return invalid();
	const response = success({ accountActivated: true });
	response.headers.set('Cache-Control', 'no-store');
	return response;
}
