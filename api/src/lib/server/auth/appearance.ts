export const themeIds = ['default', 'slate', 'warm'] as const;
export type ThemeId = (typeof themeIds)[number];
export const DEFAULT_THEME_ID: ThemeId = 'slate';

export function isThemeId(value: unknown): value is ThemeId {
	return themeIds.some(id => id === value);
}

export function themeIdOrDefault(value: unknown): ThemeId {
	return isThemeId(value) ? value : DEFAULT_THEME_ID;
}
