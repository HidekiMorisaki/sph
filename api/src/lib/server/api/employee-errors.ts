import { failure } from '#lib/server/api/response.js';
import { Prisma } from '#lib/server/generated/prisma/client.js';

export function employeeConflictResponse(error: unknown) {
	if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code)))) return failure(409, 'CONCURRENT_CHANGE', 'Reload and try again.');
	if (error instanceof Prisma.PrismaClientKnownRequestError && error.message.includes('POSIX login names must be compatible'))
		return failure(400, 'LDAP_POSIX_INCOMPATIBLE_NAMES', 'Use a POSIX-compatible employee login name.');
	if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null;
	const diagnostic = `${JSON.stringify(error.meta ?? {})} ${error.message}`;
	if (diagnostic.includes('employee_code') || diagnostic.includes('employeeCode')) {
		return failure(409, 'EMPLOYEE_FIELD_CONFLICT', 'An employee already uses this value.', [
			{ field: 'employeeCode', reason: 'This employee code is already in use.' }
		]);
	}
	if (diagnostic.includes('email')) {
		return failure(409, 'EMPLOYEE_FIELD_CONFLICT', 'An employee already uses this value.', [
			{ field: 'email', reason: 'This email address is already in use.' }
		]);
	}
	return failure(409, 'EMPLOYEE_FIELD_CONFLICT', 'An employee already uses this value.');
}
