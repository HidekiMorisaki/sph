import { workforceFilters } from './workforce-filters';
import { avatarThumbnailDataUrl } from './avatar-image';
import { requireScopedOperationApi } from './branch-access';
import { employeeReferenceDate } from './employee-derived';
import { employeeOutput, employeeSafeSelect } from './employee-output';
import { permissionOperations } from '#lib/server/auth/permissions.js';
import { listMeta, parseListQuery } from './query';
import { containsPattern, parseVisibleSearch } from './visible-list-search';
import { success, throwApiError } from './response';
import { Prisma } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import type { AuthenticatedUser } from '#lib/server/auth/types.js';

const sortFields = ['id', 'employee', 'employeeCode', 'firstName', 'lastName', 'age', 'lengthOfService', 'department', 'group', 'teams', 'position', 'employmentType', 'branch', 'roles', 'hiredAt', 'createdAt', 'updatedAt'] as const;

const employeeColumnKeys: Record<string, string> = {
	id: 'id',
	employee_code: 'employeeCode',
	first_name: 'firstName',
	middle_name: 'middleName',
	last_name: 'lastName',
	name_kana: 'nameKana',
	birth_date: 'birthDate',
	gender: 'gender',
	blood_type: 'bloodType',
	postal_code: 'postalCode',
	prefecture: 'prefecture',
	city: 'city',
	street_address: 'streetAddress',
	building_name: 'buildingName',
	mobile_phone: 'mobilePhone',
	email: 'email',
	hired_at: 'hiredAt',
	group_id: 'groupId',
	employment_type_id: 'employmentTypeId',
	branch_id: 'branchId',
	retired_at: 'retiredAt',
	notes: 'notes',
	created_at: 'createdAt',
	updated_at: 'updatedAt',
	deleted_at: 'deletedAt'
};

type EmployeeSortField = (typeof sortFields)[number];
const visibleSearchKeys = ['name', 'employeeCode', 'employmentStatus', 'age', 'lengthOfService', 'department', 'group', 'teams', 'position', 'employmentType', 'roles'] as const;
type DatabaseColumn = { columnName: string; comment: string | null };

function parseSearch(url: URL, maximum = 200) {
	const search = url.searchParams.get('search')?.trim() ?? '';
	if (search.length > maximum) {
		throwApiError(422, 'INVALID_SEARCH', 'search must be 200 characters or fewer.', [
			{ field: 'search', reason: 'TOO_LONG' }
		]);
	}
	return search;
}

function parseBooleanQuery(url: URL, name: string, errorCode: string) {
	const value = url.searchParams.get(name);
	if (value === null || value === 'false') return false;
	if (value === 'true') return true;
	throwApiError(422, errorCode, `${name} must be true or false.`, [
		{ field: name, reason: 'UNSUPPORTED_VALUE' }
	]);
}

function parseBranchIds(url: URL): number[] {
	const raw = url.searchParams.get('branchIds');
	if (raw === null) return [];
	const values = raw.split(',');
	if (url.searchParams.getAll('branchIds').length !== 1 || !values.length || values.length > 500 || values.some((value) => !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) || new Set(values.map(Number)).size !== values.length) {
		throwApiError(422, 'INVALID_BRANCH_IDS', 'branchIds must contain distinct positive integer IDs.', [{ field: 'branchIds', reason: 'INVALID_VALUE' }]);
	}
	return values.map(Number);
}

function parseTeamIdsQuery(url: URL): number[] {
 const raw = url.searchParams.get('teamIds');
 if (raw === null) return [];
 const values = raw.split(',');
 if (url.searchParams.getAll('teamIds').length !== 1 || values.length > 500 || values.some(value => !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) || new Set(values.map(Number)).size !== values.length) throwApiError(422, 'INVALID_TEAM_IDS', 'Invalid team IDs.');
 return values.map(Number);
}

type EmployeeVisibility = { includeRetired: boolean; includeDeleted: boolean; referenceDate: Date; branchIds: number[]; teamIds: number[]; canReadTeams: boolean; workforce: ReturnType<typeof workforceFilters>; advanced?: Prisma.Sql };

type ListQuery = Pick<Prisma.EmployeeFindManyArgs, 'where' | 'orderBy' | 'skip' | 'take'>;
async function listEmployees(tx: Prisma.TransactionClient, visibility: EmployeeVisibility, query: ListQuery) {
	if (visibility.canReadTeams) return tx.employee.findMany({ ...query, select: employeeSafeSelect });
	const { teamAssignments, ...select } = employeeSafeSelect;
	const records = await tx.employee.findMany({ ...query, select });
	return records.map(record => ({ ...record, teamAssignments: [] }));
}

function employeeWhere(search: string, visibility: EmployeeVisibility): Prisma.EmployeeWhereInput {
	const visibleEmployees: Prisma.EmployeeWhereInput[] = [{
		deletedAt: null,
		...(visibility.includeRetired ? {} : { OR: [{ retiredAt: null }, { retiredAt: { gt: visibility.referenceDate } }] })
	}];
	if (visibility.includeDeleted) visibleEmployees.push({ deletedAt: { not: null } });
	const filters: Prisma.EmployeeWhereInput[] = [{ OR: visibleEmployees }];
	if (visibility.branchIds.length) filters.push({ branchId: { in: visibility.branchIds } });
	filters.push(visibility.workforce.where);
	if (visibility.teamIds.length) filters.push({ teamAssignments: { some: { deletedAt: null, teamId: { in: visibility.teamIds }, team: { deletedAt: null } } } });
	if (!search) return { AND: filters };
	const contains = { contains: search, mode: 'insensitive' as const };
	return {
		AND: [
			...filters,
			{ OR: [
				{ employeeCode: contains },
				{ firstName: contains },
				{ middleName: contains },
				{ lastName: contains },
				{ nameKana: contains },
				{ postalCode: contains },
				{ prefecture: contains },
				{ city: contains },
				{ streetAddress: contains },
				{ buildingName: contains },
				{ mobilePhone: contains },
				{ email: contains },
				{ notes: contains },
				{ departmentAssignments: { some: { deletedAt: null, department: { deletedAt: null, name: contains } } } },
				{ group: { name: contains } },
				...(visibility.canReadTeams ? [{ teamAssignments: { some: { deletedAt: null, team: { deletedAt: null, OR: [{ name: contains }] } } } }] : []),
				{ positionAssignments: { some: { deletedAt: null, position: { deletedAt: null, name: contains } } } },
				{ employmentType: { name: contains } }
			] }
		]
	};
}

function employeeOrderBy(sortBy: EmployeeSortField, sortOrder: 'asc' | 'desc'): Prisma.EmployeeOrderByWithRelationInput[] {
	switch (sortBy) {
		case 'employee': return [{ lastName: sortOrder }, { firstName: sortOrder }, { id: 'asc' }];
		case 'age': return [{ birthDate: sortOrder === 'asc' ? 'desc' : 'asc' }, { id: 'asc' }];
		case 'department': return [{ departmentAssignments: { _count: sortOrder } }, { id: 'asc' }];
		case 'group': return [{ group: { name: sortOrder } }, { id: 'asc' }];
		case 'position': return [{ positionAssignments: { _count: sortOrder } }, { id: 'asc' }];
		case 'employmentType': return [{ employmentType: { name: sortOrder } }, { id: 'asc' }];
		case 'branch': return [{ branch: { name: sortOrder } }, { id: 'asc' }];
		case 'teams': return [{ id: 'asc' }];
		case 'roles': return [{ id: 'asc' }];
		case 'lengthOfService': return [{ id: 'asc' }];
		case 'id': return [{ id: sortOrder }];
		default: return [{ [sortBy]: sortOrder }, { id: 'asc' }];
	}
}

function employeeSqlSearchClause(search: string, canReadTeams: boolean) {
	if (!search) return Prisma.empty;
	const pattern = containsPattern(search);
	return Prisma.sql`
		AND (
			employee.employee_code ILIKE ${pattern}
			OR employee.first_name ILIKE ${pattern}
			OR employee.middle_name ILIKE ${pattern}
			OR employee.last_name ILIKE ${pattern}
			OR employee.name_kana ILIKE ${pattern}
			OR employee.postal_code ILIKE ${pattern}
			OR employee.prefecture ILIKE ${pattern}
			OR employee.city ILIKE ${pattern}
			OR employee.street_address ILIKE ${pattern}
			OR employee.building_name ILIKE ${pattern}
			OR employee.mobile_phone ILIKE ${pattern}
			OR employee.email ILIKE ${pattern}
			OR employee.notes ILIKE ${pattern}
			OR department_values.names ILIKE ${pattern}
			OR employee_group.name ILIKE ${pattern}
			OR (${canReadTeams} AND EXISTS (SELECT 1 FROM employee_teams et JOIN teams t ON t.id=et.team_id AND t.deleted_at IS NULL WHERE et.employee_id=employee.id AND et.deleted_at IS NULL AND t.name ILIKE ${pattern}))
			OR position_values.names ILIKE ${pattern}
			OR employment_type.name ILIKE ${pattern}
		)
	`;
}

function employeeSqlBranchClause(visibility: EmployeeVisibility) {
	return Prisma.sql`${visibility.advanced ? Prisma.sql`AND (${visibility.advanced})` : Prisma.empty} ${visibility.workforce.sql} ${visibility.branchIds.length ? Prisma.sql`AND employee.branch_id IN (${Prisma.join(visibility.branchIds)})` : Prisma.empty}
	${visibility.teamIds.length ? Prisma.sql`AND EXISTS (SELECT 1 FROM employee_teams et JOIN teams t ON t.id=et.team_id AND t.deleted_at IS NULL WHERE et.employee_id=employee.id AND et.deleted_at IS NULL AND et.team_id IN (${Prisma.join(visibility.teamIds)}))` : Prisma.empty}`;
}

function employeeSqlVisibilityClause(visibility: EmployeeVisibility) {
	const referenceDateIso = visibility.referenceDate.toISOString().slice(0, 10);
	if (visibility.includeRetired && visibility.includeDeleted) return Prisma.empty;
	if (visibility.includeRetired) return Prisma.sql`AND employee.deleted_at IS NULL`;
	if (visibility.includeDeleted) return Prisma.sql`
		AND (
			employee.deleted_at IS NOT NULL
			OR employee.retired_at IS NULL
			OR employee.retired_at > CAST(${referenceDateIso} AS date)
		)
	`;
	return Prisma.sql`
		AND employee.deleted_at IS NULL
		AND (employee.retired_at IS NULL OR employee.retired_at > CAST(${referenceDateIso} AS date))
	`;
}

async function visibleEmployeePage(
	tx: Prisma.TransactionClient,
	search: string,
	keys: string[],
	locale: 'en' | 'ja',
	visibility: EmployeeVisibility,
	sortBy: EmployeeSortField,
	sortOrder: 'asc' | 'desc',
	offset: number,
	limit: number
) {
	const pattern = containsPattern(search);
	const referenceDateIso = visibility.referenceDate.toISOString().slice(0, 10);
	const referenceDate = Prisma.sql`CAST(${referenceDateIso} AS date)`;
	const ageMonths = Prisma.sql`GREATEST(0, (EXTRACT(YEAR FROM ${referenceDate})::int - EXTRACT(YEAR FROM employee.birth_date)::int) * 12
		+ EXTRACT(MONTH FROM ${referenceDate})::int - EXTRACT(MONTH FROM employee.birth_date)::int
		- CASE WHEN EXTRACT(DAY FROM ${referenceDate}) < EXTRACT(DAY FROM employee.birth_date) THEN 1 ELSE 0 END)`;
	const serviceEnd = Prisma.sql`LEAST(COALESCE(employee.retired_at, ${referenceDate}), ${referenceDate})`;
	const serviceMonths = Prisma.sql`GREATEST(0, (EXTRACT(YEAR FROM ${serviceEnd})::int - EXTRACT(YEAR FROM employee.hired_at)::int) * 12
		+ EXTRACT(MONTH FROM ${serviceEnd})::int - EXTRACT(MONTH FROM employee.hired_at)::int
		- CASE WHEN EXTRACT(DAY FROM ${serviceEnd}) < EXTRACT(DAY FROM employee.hired_at) THEN 1 ELSE 0 END)`;
	const years = Prisma.sql`(${serviceMonths}) / 12`;
	const months = Prisma.sql`(${serviceMonths}) % 12`;
	const serviceText = locale === 'ja'
		? Prisma.sql`concat(${years}, '年', ${months}, 'か月')`
		: Prisma.sql`concat(${years}, CASE WHEN ${years} = 1 THEN ' year' ELSE ' years' END, ' ', ${months}, CASE WHEN ${months} = 1 THEN ' month' ELSE ' months' END)`;
	const fields: Record<(typeof visibleSearchKeys)[number], Prisma.Sql> = {
		name: Prisma.sql`(employee.first_name ILIKE ${pattern} OR employee.middle_name ILIKE ${pattern} OR employee.last_name ILIKE ${pattern}
			OR concat_ws(' ', employee.first_name, employee.middle_name, employee.last_name) ILIKE ${pattern}
			OR concat_ws(' ', employee.last_name, employee.middle_name, employee.first_name) ILIKE ${pattern})`,
		employeeCode: Prisma.sql`employee.employee_code ILIKE ${pattern}`,
		employmentStatus: Prisma.sql`(CASE WHEN employee.deleted_at IS NOT NULL THEN ${locale === 'ja' ? '削除済み' : 'Deleted'}
			WHEN employee.retired_at <= ${referenceDate} THEN ${locale === 'ja' ? '退職済み' : 'Retired'} ELSE '' END) ILIKE ${pattern}`,
		age: Prisma.sql`((${ageMonths}) / 12)::text ILIKE ${pattern}`,
		lengthOfService: Prisma.sql`${serviceText} ILIKE ${pattern}`,
		department: Prisma.sql`EXISTS (SELECT 1 FROM employee_departments assignment JOIN employment_departments department
			ON department.id = assignment.department_id AND department.deleted_at IS NULL
			WHERE assignment.employee_id = employee.id AND assignment.deleted_at IS NULL AND department.name ILIKE ${pattern})`,
		teams: visibility.canReadTeams ? Prisma.sql`EXISTS (SELECT 1 FROM employee_teams et JOIN teams t ON t.id=et.team_id AND t.deleted_at IS NULL WHERE et.employee_id=employee.id AND et.deleted_at IS NULL AND t.name ILIKE ${pattern})` : Prisma.sql`false`,
		group: Prisma.sql`employee_group.name ILIKE ${pattern}`,
		position: Prisma.sql`EXISTS (SELECT 1 FROM employee_positions assignment JOIN employment_positions position
			ON position.id = assignment.position_id AND position.deleted_at IS NULL
			WHERE assignment.employee_id = employee.id AND assignment.deleted_at IS NULL AND position.name ILIKE ${pattern})`,
		employmentType: Prisma.sql`employment_type.name ILIKE ${pattern}`,
		roles: Prisma.sql`EXISTS (SELECT 1 FROM employee_roles role_grant JOIN roles role ON role.id = role_grant.role_id AND role.deleted_at IS NULL
			WHERE role_grant.employee_id = employee.id AND role_grant.scope_type = 'global' AND role_grant.deleted_at IS NULL AND role.name ILIKE ${pattern})`
	};
	const match = !search ? Prisma.sql`true` : keys.length ? Prisma.sql`(${Prisma.join(keys.map((key) => fields[key as keyof typeof fields]), ' OR ')})` : Prisma.sql`true ${employeeSqlSearchClause(search, visibility.canReadTeams)}`;
	const visibilityClause = employeeSqlVisibilityClause(visibility);
	const branchClause = employeeSqlBranchClause(visibility);
	const from = Prisma.sql`FROM employees employee
		LEFT JOIN employee_groups employee_group ON employee_group.id = employee.group_id
		LEFT JOIN employment_types employment_type ON employment_type.id = employee.employment_type_id
		LEFT JOIN branches branch ON branch.id = employee.branch_id
 LEFT JOIN LATERAL (SELECT string_agg(d.name, '|') names FROM employee_departments m JOIN employment_departments d ON d.id=m.department_id AND d.deleted_at IS NULL WHERE m.employee_id=employee.id AND m.deleted_at IS NULL) department_values ON true
 LEFT JOIN LATERAL (SELECT string_agg(p.name, '|') names FROM employee_positions m JOIN employment_positions p ON p.id=m.position_id AND p.deleted_at IS NULL WHERE m.employee_id=employee.id AND m.deleted_at IS NULL) position_values ON true`;
	const count = await tx.$queryRaw<Array<{ total: number }>>(Prisma.sql`SELECT count(*)::int AS total ${from} WHERE true ${visibilityClause} ${branchClause} AND ${match}`);
	const orderFields: Record<EmployeeSortField, Prisma.Sql> = {
		id: Prisma.sql`employee.id`, employee: Prisma.sql`employee.last_name`, employeeCode: Prisma.sql`employee.employee_code`,
		firstName: Prisma.sql`employee.first_name`, lastName: Prisma.sql`employee.last_name`,
		age: Prisma.sql`employee.birth_date`, lengthOfService: serviceMonths,
		department: Prisma.sql`(SELECT string_agg(department.name, '|' ORDER BY assignment.is_primary DESC, department.sort_order, department.name)
			FROM employee_departments assignment JOIN employment_departments department ON department.id = assignment.department_id AND department.deleted_at IS NULL
			WHERE assignment.employee_id = employee.id AND assignment.deleted_at IS NULL)`,
		teams: Prisma.sql`(SELECT string_agg(t.name, '|' ORDER BY t.name,t.id) FROM employee_teams et JOIN teams t ON t.id=et.team_id AND t.deleted_at IS NULL WHERE et.employee_id=employee.id AND et.deleted_at IS NULL)`,
		group: Prisma.sql`employee_group.name`,
		position: Prisma.sql`(SELECT string_agg(position.name, '|' ORDER BY assignment.is_primary DESC, position.sort_order, position.name)
			FROM employee_positions assignment JOIN employment_positions position ON position.id = assignment.position_id AND position.deleted_at IS NULL
			WHERE assignment.employee_id = employee.id AND assignment.deleted_at IS NULL)`,
		employmentType: Prisma.sql`employment_type.name`, branch: Prisma.sql`branch.name`,
		roles: Prisma.sql`(SELECT string_agg(role.name, '|' ORDER BY role.name) FROM employee_roles role_grant
			JOIN roles role ON role.id = role_grant.role_id AND role.deleted_at IS NULL
			WHERE role_grant.employee_id = employee.id AND role_grant.scope_type = 'global' AND role_grant.deleted_at IS NULL)`,
		hiredAt: Prisma.sql`employee.hired_at`, createdAt: Prisma.sql`employee.created_at`, updatedAt: Prisma.sql`employee.updated_at`
	};
	const direction = (sortBy === 'age' ? sortOrder === 'asc' : sortOrder === 'desc') ? Prisma.sql`DESC` : Prisma.sql`ASC`;
	const ordering = sortBy === 'employee'
		? Prisma.sql`employee.last_name ${direction}, employee.first_name ${direction}`
		: Prisma.sql`${orderFields[sortBy]} ${direction} NULLS LAST`;
	const ordered = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`
		SELECT employee.id ${from} WHERE true ${visibilityClause} ${branchClause} AND ${match}
		ORDER BY ${ordering}, employee.id ASC OFFSET ${offset} LIMIT ${limit}`);
	const ids = ordered.map((row) => row.id);
	const records = await listEmployees(tx, visibility, { where: { id: { in: ids } } });
	const byId = new Map(records.map((record) => [record.id, record]));
	return { total: count[0]?.total ?? 0, items: ids.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []) };
}

async function roleSortedEmployeeIds(
	tx: Prisma.TransactionClient,
	search: string,
	visibility: EmployeeVisibility,
	sortOrder: 'asc' | 'desc',
	offset: number,
	limit: number
): Promise<number[]> {
	const direction = sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
	const searchClause = employeeSqlSearchClause(search, visibility.canReadTeams);
	const visibilityClause = employeeSqlVisibilityClause(visibility);
	const branchClause = employeeSqlBranchClause(visibility);
	const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
		SELECT employee.id
		FROM employees AS employee
		LEFT JOIN LATERAL (
			SELECT string_agg(department.name, '|' ORDER BY employee_department.is_primary DESC, department.sort_order, department.name, department.id) AS names
			FROM employee_departments AS employee_department
			JOIN employment_departments AS department ON department.id = employee_department.department_id AND department.deleted_at IS NULL
			WHERE employee_department.employee_id = employee.id AND employee_department.deleted_at IS NULL
		) AS department_values ON true
		LEFT JOIN employee_groups AS employee_group ON employee_group.id = employee.group_id
		LEFT JOIN LATERAL (
			SELECT string_agg(position.name, '|' ORDER BY employee_position.is_primary DESC, position.sort_order, position.name, position.id) AS names
			FROM employee_positions AS employee_position
			JOIN employment_positions AS position ON position.id = employee_position.position_id AND position.deleted_at IS NULL
			WHERE employee_position.employee_id = employee.id AND employee_position.deleted_at IS NULL
		) AS position_values ON true
		LEFT JOIN employment_types AS employment_type ON employment_type.id = employee.employment_type_id
		LEFT JOIN branches AS branch ON branch.id = employee.branch_id
		LEFT JOIN LATERAL (
			SELECT string_agg(role.name, '|' ORDER BY role.name ASC) AS sort_key
			FROM employee_roles AS employee_role
			JOIN roles AS role ON role.id = employee_role.role_id AND role.deleted_at IS NULL
			WHERE employee_role.employee_id = employee.id
				AND employee_role.scope_type = 'global'
				AND employee_role.deleted_at IS NULL
		) AS role_values ON true
		WHERE true
		${visibilityClause}
		${branchClause}
		${searchClause}
		ORDER BY role_values.sort_key ${direction}, employee.id ASC
		OFFSET ${offset}
		LIMIT ${limit}
	`);
	return rows.map((row) => row.id);
}

async function assignmentSortedEmployeeIds(
	tx: Prisma.TransactionClient,
	search: string,
	visibility: EmployeeVisibility,
	sortBy: 'department' | 'position' | 'teams',
	sortOrder: 'asc' | 'desc',
	offset: number,
	limit: number
): Promise<number[]> {
	const direction = sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
	const sortKey = sortBy === 'teams' ? Prisma.sql`(SELECT string_agg(t.name, '|' ORDER BY t.name,t.id) FROM employee_teams et JOIN teams t ON t.id=et.team_id AND t.deleted_at IS NULL WHERE et.employee_id=employee.id AND et.deleted_at IS NULL)` : sortBy === 'department' ? Prisma.sql`department_values.names` : Prisma.sql`position_values.names`;
	const searchClause = employeeSqlSearchClause(search, visibility.canReadTeams);
	const visibilityClause = employeeSqlVisibilityClause(visibility);
	const branchClause = employeeSqlBranchClause(visibility);
	const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
		SELECT employee.id
		FROM employees AS employee
		LEFT JOIN employee_groups AS employee_group ON employee_group.id = employee.group_id
		LEFT JOIN LATERAL (
			SELECT string_agg(department.name, '|' ORDER BY employee_department.is_primary DESC, department.sort_order, department.name, department.id) AS names
			FROM employee_departments AS employee_department
			JOIN employment_departments AS department ON department.id = employee_department.department_id AND department.deleted_at IS NULL
			WHERE employee_department.employee_id = employee.id AND employee_department.deleted_at IS NULL
		) AS department_values ON true
		LEFT JOIN LATERAL (
			SELECT string_agg(position.name, '|' ORDER BY employee_position.is_primary DESC, position.sort_order, position.name, position.id) AS names
			FROM employee_positions AS employee_position
			JOIN employment_positions AS position ON position.id = employee_position.position_id AND position.deleted_at IS NULL
			WHERE employee_position.employee_id = employee.id AND employee_position.deleted_at IS NULL
		) AS position_values ON true
		LEFT JOIN employment_types AS employment_type ON employment_type.id = employee.employment_type_id
		LEFT JOIN branches AS branch ON branch.id = employee.branch_id
		WHERE true
		${visibilityClause}
		${branchClause}
		${searchClause}
		ORDER BY ${sortKey} ${direction} NULLS LAST, employee.id ASC
		OFFSET ${offset}
		LIMIT ${limit}
	`);
	return rows.map((row) => row.id);
}

async function lengthOfServiceSortedEmployeeIds(
	tx: Prisma.TransactionClient,
	search: string,
	visibility: EmployeeVisibility,
	sortOrder: 'asc' | 'desc',
	offset: number,
	limit: number,
	referenceDate: Date
): Promise<number[]> {
	const direction = sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
	const referenceDateIso = referenceDate.toISOString().slice(0, 10);
	const searchClause = employeeSqlSearchClause(search, visibility.canReadTeams);
	const visibilityClause = employeeSqlVisibilityClause(visibility);
	const branchClause = employeeSqlBranchClause(visibility);
	const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
		SELECT employee.id
		FROM employees AS employee
		LEFT JOIN LATERAL (
			SELECT string_agg(department.name, '|' ORDER BY employee_department.is_primary DESC, department.sort_order, department.name, department.id) AS names
			FROM employee_departments AS employee_department
			JOIN employment_departments AS department ON department.id = employee_department.department_id AND department.deleted_at IS NULL
			WHERE employee_department.employee_id = employee.id AND employee_department.deleted_at IS NULL
		) AS department_values ON true
		LEFT JOIN employee_groups AS employee_group ON employee_group.id = employee.group_id
		LEFT JOIN LATERAL (
			SELECT string_agg(position.name, '|' ORDER BY employee_position.is_primary DESC, position.sort_order, position.name, position.id) AS names
			FROM employee_positions AS employee_position
			JOIN employment_positions AS position ON position.id = employee_position.position_id AND position.deleted_at IS NULL
			WHERE employee_position.employee_id = employee.id AND employee_position.deleted_at IS NULL
		) AS position_values ON true
		LEFT JOIN employment_types AS employment_type ON employment_type.id = employee.employment_type_id
		LEFT JOIN branches AS branch ON branch.id = employee.branch_id
		WHERE true
		${visibilityClause}
		${branchClause}
		${searchClause}
		ORDER BY GREATEST(
			0,
			EXTRACT(YEAR FROM age(LEAST(COALESCE(employee.retired_at, CAST(${referenceDateIso} AS date)), CAST(${referenceDateIso} AS date)), employee.hired_at)) * 12
			+ EXTRACT(MONTH FROM age(LEAST(COALESCE(employee.retired_at, CAST(${referenceDateIso} AS date)), CAST(${referenceDateIso} AS date)), employee.hired_at))
		) ${direction}, employee.id ASC
		OFFSET ${offset}
		LIMIT ${limit}
	`);
	return rows.map((row) => row.id);
}

async function employeeColumns() {
	const columns = await getPrisma().$queryRaw<DatabaseColumn[]>`
		SELECT
			attribute.attname AS "columnName",
			col_description(attribute.attrelid, attribute.attnum) AS "comment"
		FROM pg_attribute AS attribute
		WHERE attribute.attrelid = 'public.employees'::regclass
			AND attribute.attnum > 0
			AND NOT attribute.attisdropped
		ORDER BY attribute.attnum
	`;
	const databaseColumns = columns.flatMap((column) => {
		const key = employeeColumnKeys[column.columnName];
		return key ? [{ key, columnName: column.columnName, comment: column.comment }] : [];
	});
	return [...databaseColumns, { key: 'departmentNames', columnName: 'departments', comment: 'Departments' }, { key: 'positionNames', columnName: 'positions', comment: 'Positions' }, { key: 'teamNames', columnName: 'teams', comment: 'Teams' }];
}

export async function employeeList(user: AuthenticatedUser | null, url: URL, advanced?: Prisma.Sql) {
	const { actor: viewer, branchId: readerBranchId } = requireScopedOperationApi(user, permissionOperations.employeeRead);
	const query = parseListQuery(url, sortFields, 'employeeCode');
	const search = parseSearch(url, advanced ? 500 : 200);
	const visibleSearch = parseVisibleSearch(url, visibleSearchKeys);
	const withColumns = parseBooleanQuery(url, 'includeColumns', 'INVALID_INCLUDE_COLUMNS');
	const withAvatars = parseBooleanQuery(url, 'includeAvatar', 'INVALID_INCLUDE_AVATAR');
	if (withColumns) requireScopedOperationApi(viewer, permissionOperations.employeeManagement);
	const referenceDate = employeeReferenceDate();
	const visibility = {
		includeRetired: parseBooleanQuery(url, 'includeRetired', 'INVALID_INCLUDE_RETIRED'),
		includeDeleted: parseBooleanQuery(url, 'includeDeleted', 'INVALID_INCLUDE_DELETED'),
		branchIds: parseBranchIds(url),
		teamIds: parseTeamIdsQuery(url),
		workforce: workforceFilters(url,referenceDate),
		canReadTeams: viewer.permissionOperations.includes('teams.read'),
		referenceDate, advanced
	};
	if (readerBranchId !== null) {
		if (visibility.branchIds.length && !visibility.branchIds.includes(readerBranchId)) throwApiError(403, 'BRANCH_ACCESS_DENIED', 'Branch access is required.');
		visibility.branchIds = [readerBranchId];
	}
	if (!visibility.canReadTeams && (visibility.teamIds.length || query.sortBy === 'teams')) throwApiError(403, 'PERMISSION_REQUIRED', 'Permission is required.');
	const where = employeeWhere(search, visibility);
	const { total, items, avatars } = await getPrisma().$transaction(async (tx) => {
		let page: { total: number; items: Array<Prisma.EmployeeGetPayload<{ select: typeof employeeSafeSelect }>> };
		if (advanced || (visibleSearch && search)) {
			page = await visibleEmployeePage(tx, search, visibleSearch?.keys ?? [], visibleSearch?.locale ?? (viewer.displayLanguage === 'ja' ? 'ja' : 'en'), visibility, query.sortBy, query.sortOrder, query.offset, query.limit);
		} else {
			const total = await tx.employee.count({ where });
			if (!['roles', 'lengthOfService', 'department', 'position', 'teams'].includes(query.sortBy)) {
				const items = await listEmployees(tx, visibility, { where, orderBy: employeeOrderBy(query.sortBy, query.sortOrder), skip: query.offset, take: query.limit });
				page = { total, items };
			} else {
				const ids = query.sortBy === 'roles'
					? await roleSortedEmployeeIds(tx, search, visibility, query.sortOrder, query.offset, query.limit)
					: query.sortBy === 'lengthOfService'
						? await lengthOfServiceSortedEmployeeIds(tx, search, visibility, query.sortOrder, query.offset, query.limit, referenceDate)
						: await assignmentSortedEmployeeIds(tx, search, visibility, query.sortBy as 'department' | 'position' | 'teams', query.sortOrder, query.offset, query.limit);
				const records = await listEmployees(tx, visibility, { where: { id: { in: ids } } });
				const recordById = new Map(records.map((record) => [record.id, record]));
				page = { total, items: ids.flatMap((id) => { const record = recordById.get(id); return record ? [record] : []; }) };
			}
		}
		const avatarIds = withAvatars ? page.items.filter((item) => item.deletedAt === null).map((item) => item.id) : [];
		const avatars = avatarIds.length ? await tx.employeeAvatar.findMany({
			where: { employeeId: { in: avatarIds }, deletedAt: null },
			select: { employeeId: true, image: true }
		}) : [];
		return { ...page, avatars };
	}, { isolationLevel: 'RepeatableRead' });
	const columns = withColumns ? await employeeColumns() : undefined;
	const avatarByEmployeeId = new Map(avatars.map((avatar) => [avatar.employeeId, avatar.image]));
	return success(items.map((item) => ({
		...employeeOutput(item, referenceDate, viewer.permissionOperations.includes('teams.read')),
		...(withAvatars ? { avatar: item.deletedAt === null && avatarByEmployeeId.has(item.id)
			? avatarThumbnailDataUrl(avatarByEmployeeId.get(item.id)!) : null } : {})
	})), 200, { ...listMeta(query, items.length, total), search, calculatedAsOf: referenceDate.toISOString().slice(0, 10), includeRetired: visibility.includeRetired, includeDeleted: visibility.includeDeleted, branchIds: visibility.branchIds, ...(columns ? { columns } : {}) });
}
