import type { Prisma } from '#lib/server/generated/prisma/client.js';
import { employeeReferenceDate } from '#lib/server/api/employee-derived.js';
import { listDensityOrDefault, themeIdOrDefault } from './appearance.js';
import { DEFAULT_DISPLAY_CURRENCY, DEFAULT_DISPLAY_LANGUAGE, DEFAULT_TIME_ZONE, isDisplayCurrency, isDisplayLanguage, isTimeZone } from './localization.js';
import { branchGlobalOperations, ownBranchOperations } from './permissions.js';
import type { AuthenticatedUser } from './types.js';

export function eligibleEmployeeWhere(): Prisma.EmployeeWhereInput {
	const date = employeeReferenceDate();
	return {
		deletedAt: null,
		accountStatus: 'active',
		AND: [
			{ OR: [{ retiredAt: null }, { retiredAt: { gt: date } }] },
			{ OR: [{ deletionScheduledOn: null }, { deletionScheduledOn: { gt: date } }] }
		]
	};
}

export const employeeActorSelect = {
	id: true, username: true, email: true, firstName: true, middleName: true, lastName: true, branchId: true,
	settings: { select: { timeZone: true, displayLanguage: true, displayCurrency: true, themeId: true, listDensity: true, deletedAt: true } },
	roleGrants: {
		where: { deletedAt: null, scopeType: { in: ['global', 'own_branch'] }, role: { deletedAt: null } },
		select: {
			scopeType: true,
			role: { select: {
				id: true, name: true, defaultKey: true,
				permissions: {
					where: { deletedAt: null, permission: { deletedAt: null } },
					select: { scopeType: true, permission: { select: { identifier: true, operations: { where: { deletedAt: null }, select: { operation: true } } } } }
				}
			} }
		}
	}
} satisfies Prisma.EmployeeSelect;

type EmployeeActorRecord = Prisma.EmployeeGetPayload<{ select: typeof employeeActorSelect }>;

export function employeeActor(employee: EmployeeActorRecord): AuthenticatedUser | null {
	const roles = employee.roleGrants.map((grant) => ({ id: grant.role.id, name: grant.role.name })).sort((left, right) => left.name.localeCompare(right.name, 'en'));
	if (roles.length !== 1) return null;
	const grants = employee.roleGrants;
	const permissionIdentifiers = [...new Set(grants.filter((grant) => grant.scopeType === 'global').flatMap((grant) => grant.role.permissions.filter((entry) => entry.scopeType === 'global').map((entry) => entry.permission.identifier)))];
	const grantedOperations = [...new Set(grants.flatMap((grant) => grant.scopeType === 'global' ? grant.role.permissions.filter((entry) => entry.scopeType === 'global').flatMap((entry) => entry.permission.operations.map((operation) => operation.operation)) : []))];
	// These approved operations have no branch scope. Saved filters remain owner-only
	// in their service; target-resource reads still use their existing scope checks.
	// Every operation requires an active global DB permission grant.
	for (const grant of grants.filter(grant => grant.scopeType === 'own_branch' && grant.role.defaultKey === 'branch_administrator')) {
		for (const entry of grant.role.permissions.filter(entry => entry.scopeType === 'global')) {
			for (const { operation } of entry.permission.operations) if (branchGlobalOperations.has(operation) && !grantedOperations.includes(operation)) grantedOperations.push(operation);
		}
	}
	const ownBranchPermissionOperations = [...new Set(grants.flatMap(grant => grant.role.permissions.flatMap(entry => entry.permission.operations.filter(({ operation }) => ownBranchOperations.has(operation) && (entry.scopeType === 'own_branch' || grant.scopeType === 'own_branch' && !branchGlobalOperations.has(operation))).map(({ operation }) => operation))))];
	const settings = employee.settings?.deletedAt == null ? employee.settings : null;
	const displayLanguage = isDisplayLanguage(settings?.displayLanguage) ? settings.displayLanguage : DEFAULT_DISPLAY_LANGUAGE;

	return {
		id: employee.id,
		username: employee.username ?? employee.email,
		email: employee.email,
		firstName: employee.firstName,
		middleName: employee.middleName,
		lastName: employee.lastName,
		roles,
		permissionIdentifiers,
		permissionOperations: grantedOperations,
		branchId: employee.branchId,
		ownBranchPermissionOperations,
		timeZone: isTimeZone(settings?.timeZone) ? settings.timeZone : DEFAULT_TIME_ZONE,
		displayLanguage,
		listDensity: listDensityOrDefault(settings?.listDensity),
		themeId: themeIdOrDefault(settings?.themeId),
		displayCurrency: isDisplayCurrency(settings?.displayCurrency) ? settings.displayCurrency : DEFAULT_DISPLAY_CURRENCY
	};
}
