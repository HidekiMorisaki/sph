import { requireAuthenticatedApi, writeAuditLog } from '#lib/server/api/admin.js';
import { failure, success } from '#lib/server/api/response.js';
import { DEFAULT_DISPLAY_CURRENCY, DEFAULT_DISPLAY_LANGUAGE, DEFAULT_TIME_ZONE, isDisplayCurrency, isDisplayLanguage, isTimeZone, type DisplayCurrency, type DisplayLanguage } from '#lib/server/auth/localization.js';
import { getPrisma } from '#lib/server/prisma.js';
import { isListDensity, listDensityOrDefault, isThemeId, themeIdOrDefault, type ThemeId } from '#lib/server/auth/appearance.js';

function output(settings: { timeZone: string; displayLanguage: string; displayCurrency: string; themeId: string; listDensity: string } | null) {
	return {
		listDensity: listDensityOrDefault(settings?.listDensity),
		themeId: themeIdOrDefault(settings?.themeId),
		timeZone: settings?.timeZone ?? DEFAULT_TIME_ZONE,
		displayLanguage: isDisplayLanguage(settings?.displayLanguage) ? settings.displayLanguage : DEFAULT_DISPLAY_LANGUAGE,
		displayCurrency: isDisplayCurrency(settings?.displayCurrency) ? settings.displayCurrency : DEFAULT_DISPLAY_CURRENCY
	};
}

export async function GET({ locals }: import('./$types').RequestEvent) {
	const actor = requireAuthenticatedApi(locals.user);
	const settings = await getPrisma().employeeSettings.findFirst({
		where: { employeeId: actor.id, deletedAt: null },
		select: { timeZone: true, displayLanguage: true, displayCurrency: true, themeId: true, listDensity: true }
	});
	return success(output(settings));
}

export async function PATCH({ request, locals }: import('./$types').RequestEvent) {
	const actor = requireAuthenticatedApi(locals.user);
	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	const details = [
		...(body && Object.hasOwn(body, 'listDensity') && !isListDensity(body.listDensity) ? [{ field: 'listDensity', reason: 'Select a supported list density.' }] : []),
		...(body && Object.hasOwn(body, 'themeId') && !isThemeId(body.themeId) ? [{ field: 'themeId', reason: 'Select a supported theme.' }] : []),
		...(!isTimeZone(body?.timeZone) ? [{ field: 'timeZone', reason: 'Select a valid time zone.' }] : []),
		...(!isDisplayLanguage(body?.displayLanguage) ? [{ field: 'displayLanguage', reason: 'Select a supported display language.' }] : []),
		...(!isDisplayCurrency(body?.displayCurrency) ? [{ field: 'displayCurrency', reason: 'Select a supported display currency.' }] : [])
	];
	if (details.length || !body) return failure(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', details);

	const timeZone = body.timeZone as string;
	const displayLanguage = body.displayLanguage as DisplayLanguage;
	const displayCurrency = body.displayCurrency as DisplayCurrency;
	const appearance = {
		...(Object.hasOwn(body, 'themeId') ? { themeId: body.themeId as ThemeId } : {}),
		...(isListDensity(body.listDensity) ? { listDensity: body.listDensity } : {})
	};
	const saved = await getPrisma().$transaction(async (tx) => {
		const existing = await tx.employeeSettings.findUnique({ where: { employeeId: actor.id }, select: { id: true } });
		const item = existing
			? await tx.employeeSettings.update({ where: { id: existing.id }, data: { timeZone, displayLanguage, displayCurrency, ...appearance, deletedAt: null }, select: { id: true, timeZone: true, displayLanguage: true, displayCurrency: true, themeId: true, listDensity: true } })
			: await tx.employeeSettings.create({ data: { employeeId: actor.id, timeZone, displayLanguage, displayCurrency, ...appearance }, select: { id: true, timeZone: true, displayLanguage: true, displayCurrency: true, themeId: true, listDensity: true } });
		await writeAuditLog(tx, actor.id, Object.keys(appearance).length ? 'update_personal_settings' : 'update_localization_settings', 'employee_settings', item.id);
		return item;
	});
	return success(output(saved));
}
