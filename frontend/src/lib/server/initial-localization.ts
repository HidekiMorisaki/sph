import { listDensityOrDefault, type ListDensity } from '#lib/themes/list-density.js';
import type { LocalizationSettings } from '#lib/localization.js';
import { normalizeAppearance, type ThemeId } from '#lib/themes/appearance.js';

// Only the session cookie is forwarded to the configured REST API host.
export async function readInitialSession(sessionCookie: string | undefined, apiOrigin: string, fetcher: typeof fetch = fetch): Promise<(LocalizationSettings & { canManageSystemSettings: boolean; themeId: ThemeId; listDensity: ListDensity }) | null> {
	if (!sessionCookie) return null;
	const response = await fetcher(new URL('/v1/auth/session', apiOrigin), {
		headers: { cookie: `equipment_session=${encodeURIComponent(sessionCookie)}` },
		cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
	});
	if (response.status === 401) return null;
	if (!response.ok) throw new Error('Unable to load display settings.');
	const payload = await response.json();
	const user = payload?.data?.user;
	if (payload?.status !== 'success' || payload?.responseCode !== 200 || !user ||
		(user.displayLanguage !== 'en' && user.displayLanguage !== 'ja') ||
		(user.displayCurrency !== 'JPY' && user.displayCurrency !== 'USD') || typeof user.timeZone !== 'string') {
		throw new Error('Invalid display settings.');
	}
	try { new Intl.DateTimeFormat('en', { timeZone: user.timeZone }); }
	catch { throw new Error('Invalid display settings.'); }
	return { listDensity: listDensityOrDefault(user.listDensity), timeZone: user.timeZone, displayLanguage: user.displayLanguage, displayCurrency: user.displayCurrency, themeId: normalizeAppearance({ themeId: user.themeId }).themeId, canManageSystemSettings: user.capabilities?.canManageSystemSettings === true };
}
