import apiReasons from './employee-api-reasons.json';
import { localeMessages, formatLocaleTemplate, type MessageLanguage } from '#lib/locale-messages.js';

// Existing API reasons are English protocol values. Resolve them against the
// protocol mapping; display only the selected language's matching message.
export function employeeFieldError(reason: string, language: MessageLanguage): string {
	const translated = localeMessages[language].employees.errors;
	const key = (apiReasons as Record<string, keyof typeof translated>)[reason];
	if (key) return translated[key];
	const maximum = /^Enter (\d+) characters or fewer\.$/.exec(reason);
	return maximum ? formatLocaleTemplate(translated.maximum, maximum[1]) : translated.invalidField;
}

export function employeeSaveError(code: string | undefined, status: number, language: MessageLanguage): string {
	const text = localeMessages[language].employees;
	const codes: Record<string, string> = {
		ASSETS_NOT_RETURNED: text.departure.notReturned,
		ASSET_RETURN_PERMISSION_REQUIRED: text.departure.permission,
		DEPARTURE_CONFIRMATION_REQUIRED: text.departure.changed,
		INVALID_RETURN_DATE: text.departure.returnDateError,
		INVALID_DEPARTURE_DATE: text.departure.dateError,
		BRANCH_RESPONSIBILITY: text.departure.branchResponsibility,
		DELETION_DUE: text.departure.due,
		EMPLOYEE_DEPARTURE_PENDING: text.departure.pending,
		VALIDATION_ERROR: text.errors.validation,
		EMPLOYEE_FIELD_CONFLICT: text.errors.conflict,
		ROLE_ASSIGNMENT_FORBIDDEN: text.roleForbidden,
		SYSTEM_ADMINISTRATOR_PROTECTED: language === 'ja' ? 'この従業員を管理できるのはシステム管理者だけです。' : 'Only a system administrator can manage this employee.',
		CONCURRENT_CHANGE: language === 'ja' ? '情報が変更されました。再読み込みしてからやり直してください。' : 'The data changed. Reload and try again.',
		LAST_SYSTEM_ADMINISTRATOR: text.lastAdministrator,
		HTTPS_REQUIRED: text.errors.httpsRequired,
		INVALID_REQUEST: text.errors.invalidRequest
	};
	return codes[code ?? ''] ?? (status === 401 ? localeMessages[language].common.signInRequired : status === 403 ? text.errors.forbidden : status === 404 ? text.errors.notFound : text.saveFailed);
}
