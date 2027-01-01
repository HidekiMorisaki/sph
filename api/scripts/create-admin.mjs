import { randomBytes, scryptSync } from 'node:crypto';
import { Client } from 'pg';
import { assertSampleDatabaseEmpty, catalogFor, initializeRequiredData, installRequiredItAssetMasters, installSamples } from './install-data.mjs';
import {seedDefaultWorkflowTemplates} from './workflow-defaults.mjs';
import {loadLdapApiEnvironment} from '../../ldap/api-environment.mjs';

await loadLdapApiEnvironment();

const input = {
	username: process.env.INITIAL_ADMIN_USERNAME?.trim(),
	password: process.env.INITIAL_ADMIN_PASSWORD,
	employeeCode: process.env.INITIAL_ADMIN_EMPLOYEE_CODE?.trim(),
	firstName: process.env.INITIAL_ADMIN_FIRST_NAME?.trim(),
	lastName: process.env.INITIAL_ADMIN_LAST_NAME?.trim(),
	birthDate: process.env.INITIAL_ADMIN_BIRTH_DATE?.trim(),
	gender: process.env.INITIAL_ADMIN_GENDER?.trim(),
	email: process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase(),
	hiredAt: process.env.INITIAL_ADMIN_HIRED_AT?.trim(),
	employmentType: process.env.INITIAL_ADMIN_EMPLOYMENT_TYPE?.trim(),
	branch: process.env.INITIAL_ADMIN_BRANCH?.trim(),
	displayLanguage: process.env.INITIAL_ADMIN_DISPLAY_LANGUAGE?.trim() || 'en'
};

const validDate = (value) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
	const date = new Date(`${value}T00:00:00.000Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
if (!process.env.DATABASE_URL) throw new Error('The database connection is required.');
const client = new Client({ connectionString: process.env.DATABASE_URL });
const useCommonCredentials=Boolean(process.env.SPH_LDAP_CREDENTIAL_ORIGIN);
let bootstrap;
let failedHolidayCountries = [];
let failedBooks = { lookup: [], cover: [] };

try {
	await client.connect();
	await client.query('SELECT pg_advisory_lock($1)', [814_623_507]);
	const configuredBaseDn = useCommonCredentials ? process.env.SPH_LDAP_BASE_DN || undefined : undefined;
	if (configuredBaseDn) {
		const {initializeLdapSettings}=await import('./generated/ldap-bootstrap.mjs');
		await initializeLdapSettings();
	}
	await client.query('BEGIN');
	bootstrap=(await client.query("SELECT employee_id,operation_key FROM initial_account_bootstraps WHERE bootstrap_key='primary' AND completed_at IS NULL AND deleted_at IS NULL")).rows[0];
	if (bootstrap && (!useCommonCredentials || typeof input.password!=='string' || !input.password)) throw new Error('The pending common initial administrator requires its configured credential store and password.');
	const accounts = await client.query("SELECT count(*)::int AS count FROM employees WHERE account_status <> 'unprovisioned' AND deleted_at IS NULL");
	if (accounts.rows[0].count === 0 && !bootstrap) {
		if (Object.values(input).some((value) => !value)) throw new Error('The initial administrator profile is required.');
		if (!/^[A-Za-z0-9]{10,64}$/.test(input.employeeCode) || input.username.length > 64 ||
			input.password.length < 12 || input.password.length > 1024 || /[\x00-\x1f\x7f]/.test(input.password) || !/[a-z]/.test(input.password) || !/[A-Z]/.test(input.password) || !/[0-9]/.test(input.password) ||
			!validDate(input.birthDate) || !validDate(input.hiredAt) || !['female', 'male', 'unspecified'].includes(input.gender) || !['en', 'ja'].includes(input.displayLanguage) ||
			!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
			throw new Error('The initial administrator profile does not meet the requirements.');
		}
		const samples = process.env.INITIAL_ADMIN_SAMPLE_DATA ?? 'no';
		if (!['no', 'yes'].includes(samples)) throw new Error('Invalid sample data selection.');
		if (samples === 'yes') await assertSampleDatabaseEmpty(client, configuredBaseDn);
		const catalog = catalogFor(input.displayLanguage);
		const employmentTypeId = await initializeRequiredData(client, catalog, input);
		if (samples === 'no') await installRequiredItAssetMasters(client, catalog, input.displayLanguage);
		const salt = randomBytes(16).toString('base64url');
		const passwordHash = useCommonCredentials ? null : `scrypt$${salt}$${scryptSync(input.password, salt, 64).toString('base64url')}`;
		const role = await client.query(`SELECT DISTINCT r.id FROM roles r
			JOIN role_permissions rp ON rp.role_id = r.id AND rp.deleted_at IS NULL
			JOIN permissions p ON p.id = rp.permission_id AND p.deleted_at IS NULL
			JOIN permission_operations po ON po.permission_id = p.id AND po.operation = 'system.manage' AND po.deleted_at IS NULL
			WHERE r.deleted_at IS NULL`);
		if (role.rowCount !== 1) throw new Error('The initial administrator master data is unavailable or ambiguous.');
		// Reuse an active branch when provisioning an existing database. Never revive a deleted branch.
		let branch = await client.query('SELECT id FROM branches WHERE name = $1 AND deleted_at IS NULL', [input.branch]);
		if (branch.rowCount === 0) branch = await client.query('INSERT INTO branches (name) VALUES ($1) RETURNING id', [input.branch]);
		const created = await client.query(
			`INSERT INTO employees (employee_code, first_name, last_name, birth_date, gender, email, hired_at, employment_type_id, branch_id, username, password_hash, account_status)
			 VALUES ($1, $2, $3, $4::date, $5, $6, $7::date, $8, $9, $10, $11, $12::"AccountStatus") RETURNING id`,
			[input.employeeCode, input.firstName, input.lastName, input.birthDate, input.gender, input.email, input.hiredAt, employmentTypeId, branch.rows[0].id, input.username, passwordHash, useCommonCredentials?'unprovisioned':'active']
		);
		if (useCommonCredentials)bootstrap=(await client.query('INSERT INTO initial_account_bootstraps(employee_id) VALUES ($1) RETURNING employee_id,operation_key',[created.rows[0].id])).rows[0];
		await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1, $2)', [created.rows[0].id, role.rows[0].id]);
		await client.query('INSERT INTO employee_settings (employee_id, display_language, display_currency, my_page_preferences) VALUES ($1, $2, $3, $4)', [created.rows[0].id, input.displayLanguage, input.displayLanguage === 'ja' ? 'JPY' : 'USD', { schemaVersion: 1, revision: 0, initial: true, cards: [] }]);
		if (samples === 'yes') ({ failedHolidayCountries, failedBooks } = await installSamples(client, catalog, { adminId: created.rows[0].id, branchId: branch.rows[0].id, displayLanguage: input.displayLanguage }));
	}
	const workflowLanguage=accounts.rows[0].count===0?input.displayLanguage:(await client.query('SELECT display_language FROM employee_settings WHERE deleted_at IS NULL ORDER BY employee_id LIMIT 1')).rows[0]?.display_language??input.displayLanguage;
	await seedDefaultWorkflowTemplates(client,workflowLanguage);
	await client.query('COMMIT');
	if (bootstrap) {
		try {
			const {completeInitialAdministrator}=await import('./generated/ldap-bootstrap.mjs');
			await completeInitialAdministrator(bootstrap.employee_id,bootstrap.operation_key,input.password);
		} catch {throw new Error('Common initial administrator provisioning could not complete. Retry the migration job with its original credentials.');}
	}
	for (const countryCode of failedHolidayCountries) console.log(`SPH_SAMPLE_HOLIDAY_WARNING=${countryCode}`);
	for (const kind of ['lookup', 'cover']) {
		if (failedBooks[kind].length) console.log(`SPH_SAMPLE_BOOK_WARNING=${kind}`);
		for (const isbn of failedBooks[kind]) console.log(`SPH_SAMPLE_BOOK_${kind.toUpperCase()}_WARNING_ISBN=${isbn}`);
	}
} catch (error) {
	await client.query('ROLLBACK').catch(() => undefined);
	throw error;
} finally {
	await client.end();
}
