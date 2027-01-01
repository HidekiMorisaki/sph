// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			listDensity?: import('#lib/themes/list-density.js').ListDensity;
			themeId?: import('#lib/themes/appearance.js').ThemeId;
			canManageDevelopment?: boolean;
			displayLanguage?: 'en' | 'ja';
			initialLocalization?: import('#lib/localization.js').LocalizationSettings;
		}
		// interface PageData {}
		interface PageState { command?: 'addEmployee' | 'request' | 'pending' | 'appearance'; employeeSearch?: import('#lib/search.js').SearchDefinition; employeeSearchOwner?: number }
		// interface Platform {}
	}
}

export {};
