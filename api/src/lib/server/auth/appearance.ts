export const themeIds = ['default', 'slate', 'warm'] as const;
export type ThemeId = (typeof themeIds)[number];
export const DEFAULT_THEME_ID: ThemeId = 'slate';

export function isThemeId(value: unknown): value is ThemeId {
	return themeIds.some(id => id === value);
}

export function themeIdOrDefault(value: unknown): ThemeId {
	return isThemeId(value) ? value : DEFAULT_THEME_ID;
}

export const listDensities = ['compact', 'standard', 'comfortable'] as const;
export type ListDensity = (typeof listDensities)[number];

export function isListDensity(value: unknown): value is ListDensity {
	return listDensities.some(density => density === value);
}

export function listDensityOrDefault(value: unknown): ListDensity {
	return isListDensity(value) ? value : 'standard';
}
