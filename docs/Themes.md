# Theme foundation

Personal settings provides three bundled palettes: Default (`slate`, gray), Dark2026 (`default`, the former SPH palette) and Warm2026 (`warm`), each with light and dark modes. Selecting a palette previews the whole application. Save confirms the choice; Cancel, switching settings tabs or leaving the page restores the saved choice. A failed save retains the draft for retry. Navigation and repeated submission are blocked while saving.

`GET/PATCH /v1/personal-settings` returns `themeId`. PATCH accepts it alongside the existing required localization fields; omitting it preserves the saved palette. Only the authenticated employee can update their settings. Migration `m0047` adds `employee_settings.theme_id` with a three-value constraint. Migration `m0048` sets the database default to `slate` and converts existing `default` settings to `slate`, recording their update timestamp. Accounts can subsequently select Dark2026 using the stable `default` ID. The session API supplies the palette for request-scoped SSR and prepaint application, including across browsers. Theme identity and the browser-persisted light/dark mode are separate preferences.

## Application and extension

- `frontend/src/lib/themes/appearance.ts` validates the allowed theme ID and `light` / `dark`, applying them through `html[data-ui-theme]` / `html[data-theme]`. Unknown values fall back to `slate` / `dark`.
- The top-right light/dark toggle retains the browser storage key `theme`. It restores the mode before the initial paint and still works when storage is unavailable. User-specific state is not written to a shared SSR store.
- `default.css` defines the existing semantic variables (`--text`, `--surface`, `--action-primary`, etc.) and additional `--sph-*` tokens. `tokens.json` records their values and consumers; `widget-token-names.json` is the allowlist passed to widget iframes.
- Bundled `presets.css` palettes override `:root[data-ui-theme="theme-id"]`, optionally combined with `[data-theme="dark"]`. Registration, types and validation must be updated together. Personal settings do not import arbitrary CSS or external URLs.
- Themes cover colors, radii, shadows, fonts and spacing. They must not change structure, breakpoints, table widths or minimum interaction areas. Preserve user-selected colors that carry data meaning. Review licenses before introducing fonts or other assets.

New UI uses the corresponding semantic variables and `--sph-*` tokens. Dimension tokens preserve the current appearance. Check all consumers when changing a value; introduce a semantic token when a separate meaning is needed.

## Widgets and installation

Iframes receive only defaults and allowlisted host tokens. SDK context retains the existing mode/color variables and adds `themeId` / `themeTokens`. Mode changes update context without recreating the Worker. Official 1.0.1 CSS includes fallbacks for older hosts.

For fresh installations, m0046 seeds exactly seven current official 1.0.1 releases. Initial master setup enables all seven. Old official definitions and their seed/placement migration blocks are not bundled. Existing catalogue updates follow the compatibility and permission-preservation rules in [Widgets](Widgets.md); fresh-install seed generation is not an existing-environment upgrade procedure.

Run `node scripts/build-widget-catalogue.mjs --check` and `node scripts/build-widget-seed.mjs --check` from the product root to check synchronization. Seed generation with `--write` changes only fresh-install SQL and does not connect to a database.

## List density

Appearance previews three minimum table row heights in the common MasterList. Compact uses 36px, Standard 48px and Comfortable 60px. Multi-line content can expand rows. Mobile cards keep their touch targets. Cancel or leave the tab to discard the preview.

Migration m0062 adds employee_settings.list_density (VARCHAR(16), non-null, default standard). Session-only GET and PATCH /v1/personal-settings return data.listDensity. PATCH requires timeZone, displayLanguage and displayCurrency. Omit listDensity to preserve it, or supply compact, standard or comfortable. Null and unknown values return 400 VALIDATION_ERROR. Only the signed-in employee can update this preference. The update and audit entry share a transaction. GET /v1/auth/session exposes data.user.listDensity for request-scoped SSR. Missing or invalid settings fall back to standard. Unauthenticated requests return 401. No browser storage or Widget SDK access is needed.
