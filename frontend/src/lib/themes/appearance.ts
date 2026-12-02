import { browser } from '$app/env';
import { writable } from 'svelte/store';

export const themes = [
	{ id: 'slate', label: 'Default', colorModes: ['light', 'dark'] },
	{ id: 'default', label: 'Dark2026', colorModes: ['light', 'dark'] },
	{ id: 'warm', label: 'Warm2026', colorModes: ['light', 'dark'] }
] as const;
export type ThemeId = (typeof themes)[number]['id'];
export type ColorMode = 'light' | 'dark';
export type Appearance = { themeId: ThemeId; colorMode: ColorMode };
export const DEFAULT_THEME_ID: ThemeId = 'slate';
export const DEFAULT_APPEARANCE: Readonly<Appearance> = { themeId: DEFAULT_THEME_ID, colorMode: 'dark' };
const current = writable<Appearance>({ ...DEFAULT_APPEARANCE });
export const appearance = { subscribe: current.subscribe };

export function normalizeAppearance(value: { themeId?: unknown; colorMode?: unknown }): Appearance {
	return { themeId: themes.some(theme => theme.id === value.themeId) ? value.themeId as ThemeId : DEFAULT_THEME_ID, colorMode: value.colorMode === 'light' ? 'light' : 'dark' };
}

/** Server rendering normalizes request data without mutating the shared store. */
export function applyAppearance(value: { themeId?: unknown; colorMode?: unknown }, persist = false): Appearance {
	const next = normalizeAppearance(value);
	if (!browser) return next;
	document.documentElement.dataset.uiTheme = next.themeId;
	document.documentElement.dataset.theme = next.colorMode;
	const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
	if (scheme) scheme.content = next.colorMode;
	current.set(next);
	if (persist) {
		try { localStorage.setItem('theme', next.colorMode); } catch { /* Switching still works when storage is blocked. */ }
	}
	return next;
}

/** The head bootstrap already restored the legacy color-mode key before paint. */
export function initializeAppearance(): void {
	if (browser) applyAppearance({ themeId: document.documentElement.dataset.uiTheme, colorMode: document.documentElement.dataset.theme });
}

export function setColorMode(colorMode: ColorMode): void {
	if (browser) applyAppearance({ themeId: document.documentElement.dataset.uiTheme, colorMode }, true);
}

export function setThemeId(themeId: ThemeId): void {
	if (browser) applyAppearance({ themeId, colorMode: document.documentElement.dataset.theme });
}
