import { employeeReferenceDate } from '#lib/server/api/employee-derived.js';

type Account = {
	accountStatus: string;
	deletedAt: Date | null;
	retiredAt: Date | null;
	deletionScheduledOn: Date | null;
	roleGrants: Array<{ scopeType: string }>;
};

export function accountIsEligible(account: Account, allowUnprovisioned=false) {
	const date=employeeReferenceDate();
	return !account.deletedAt
		&& (account.accountStatus==='active' || allowUnprovisioned && account.accountStatus==='unprovisioned')
		&& (!account.retiredAt || account.retiredAt>date)
		&& (!account.deletionScheduledOn || account.deletionScheduledOn>date)
		&& account.roleGrants.length===1
		&& ['global','own_branch'].includes(account.roleGrants[0].scopeType);
}
