<script lang="ts">
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import { page } from '$app/state';
	import { beforeNavigate, goto } from '$app/navigation';
	import { applyListDensity, listDensities, listDensityOrDefault, type ListDensity } from '#lib/themes/list-density.js';
	import { themes, DEFAULT_THEME_ID, setThemeId, normalizeAppearance, type ThemeId } from '#lib/themes/appearance.js';
	import { apiData } from '#lib/api.js';
	import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
	import AvatarEditor from '#lib/components/AvatarEditor.svelte';
	import DatePicker from '#lib/components/DatePicker.svelte';
	import FormSection from '#lib/components/FormSection.svelte';
	import MasterPageHeader from '#lib/components/MasterPageHeader.svelte';
	import ApiKeys from '#lib/components/personal-settings/ApiKeys.svelte';
	import PageTabs from '#lib/components/PageTabs.svelte';
	import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
	import SearchSelect from '#lib/components/SearchSelect.svelte';
	import SocialLinkIcon from '#lib/components/SocialLinkIcon.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';
	import PostalLookup from '#lib/components/PostalLookup.svelte';
	import { addressLabels, validPostalCode, type AddressCountry, type PostalCandidate } from '#lib/postal-address.js';
	import { socialLinkPlatforms, type EmployeeProfile, type EmployeeSocialLink, type SocialLinkPlatform } from '#lib/employees.js';
	import { currencyOptions, type FinancialCurrency } from '#lib/financial-currency.js';
	import { localization as appliedLocalization, applyLocalization, DEFAULT_LOCALIZATION, displayLanguageOptions, genderOptions, personNameFields, type DisplayLanguage, type LocalizationSettings } from '#lib/localization.js';

	import { localeMessages } from '#lib/locale-messages.js';
	import { settingsFieldError, settingsSaveError } from '#lib/settings-messages.js';
	const text = $derived(localeMessages[$appliedLocalization.displayLanguage].settings);
	const nameFields = $derived(personNameFields($appliedLocalization));
	const fieldError = (reason: string) => settingsFieldError(reason, $appliedLocalization.displayLanguage);
	type ApiErrorPayload = { error?: { code?: string; message?: string; details?: Array<{ field?: string; reason: string }> } };
	type ProfileForm = Omit<EmployeeProfile, 'id' | 'birthDate'> & { birthDate: string };
	type ProfileField = keyof ProfileForm;
	type SocialLinkValues = Record<SocialLinkPlatform, string>;
	type PersonalSettings = LocalizationSettings & { themeId: ThemeId; listDensity: ListDensity };
	const bloodTypes = ['A', 'B', 'AB', 'O'].map((value) => ({ value, label: value }));
	const languageOptions = displayLanguageOptions();
	const fallbackTimeZones = ['Asia/Tokyo', 'UTC', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Paris'];
	const supportedValuesOf = (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf;
	const timeZoneOptions = (supportedValuesOf?.('timeZone') ?? fallbackTimeZones).map((value) => ({ value, label: value.replaceAll('_', ' '), searchTerms: [value] }));
	const blankProfile = (): ProfileForm => ({ firstName: '', middleName: null, lastName: '', nameKana: null, birthDate: '', gender: '', bloodType: null, countryCode: 'JP', postalCode: null, prefecture: null, city: null, streetAddress: null, buildingName: null, mobilePhone: null, email: '' });
	const profileForm = (saved: EmployeeProfile): ProfileForm => { const { id: _id, birthDate, ...fields } = saved; return { ...fields, birthDate: birthDate.slice(0, 10) }; };
	const blankSocialLinks = (): SocialLinkValues => Object.fromEntries(socialLinkPlatforms.map(({ value }) => [value, ''])) as SocialLinkValues;

	let loading = $state(true);
	let loadError = $state('');
	let loadErrorDismissed = $state(false);
	let profile = $state(blankProfile());
	let addressText = $derived(addressLabels(profile.countryCode, $appliedLocalization.displayLanguage));
	let profileSaving = $state(false);
	let profileMessage = $state('');
	let profileErrors = $state<Record<string, string>>({});
	let birthDateOpen = $state(false);
	let localization = $state<LocalizationSettings>({ ...DEFAULT_LOCALIZATION });
	let genders = $derived(genderOptions($appliedLocalization));
	let localizationSaving = $state(false);
	let localizationMessage = $state('');
	let localizationErrors = $state<Record<string, string>>({});
	let socialLinks = $state<SocialLinkValues>(blankSocialLinks());
	let socialLinksSaving = $state(false);
	let socialLinksMessage = $state('');
	let socialLinkErrors = $state<Partial<Record<SocialLinkPlatform, string>>>({});
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmation = $state('');
	let passwordSaving = $state(false);
	let passwordMessage = $state('');
	let migrationPasswordResetRequired = $state(false);
	let passwordErrors = $state<Record<string, string>>({});
	let currentPasswordInput = $state<HTMLInputElement>();
	let activeSection = $state('profile');
	$effect(() => {
		if (page.state.command !== 'appearance' || loading) return;
		activeSection = 'appearance';
		void goto(page.url.href, {shallow:true, replace:true, reset:false, state:{...page.state, command:undefined}});
	});
	let savedLocalization = $state<LocalizationSettings>({ ...DEFAULT_LOCALIZATION });
	let savedDensity = $state<ListDensity>('standard');
	let selectedDensity = $state<ListDensity>('standard');
	let savedTheme = $state<ThemeId>(DEFAULT_THEME_ID);
	let selectedTheme = $state<ThemeId>(DEFAULT_THEME_ID);
	let appearanceSaving = $state(false);
	let appearanceMessage = $state('');
	let appearanceFailed = $state(false);
	let preferencesLoaded = false;
	const appearanceText = $derived($appliedLocalization.displayLanguage === 'ja'
		? { title: '外観', density: '一覧の表示密度', options: { compact: 'コンパクト', standard: '標準', comfortable: 'ゆったり' }, preview: 'プレビュー', rows: ['総務部', '営業部', '開発部'], theme: 'テーマ', themes: { slate: 'デフォルト', default: 'ダーク2026', warm: '暖色2026' }, save: '保存', cancel: 'キャンセル', saved: '外観を保存しました。', failed: '外観を保存できませんでした。もう一度お試しください。' }
		: { title: 'Appearance', density: 'List density', options: { compact: 'Compact', standard: 'Standard', comfortable: 'Comfortable' }, preview: 'Preview', rows: ['Administration', 'Sales', 'Engineering'], theme: 'Theme', themes: { slate: 'Default', default: 'Dark2026', warm: 'Warm2026' }, save: 'Save', cancel: 'Cancel', saved: 'Appearance saved.', failed: 'Unable to save appearance settings. Please try again.' });
	function cancelTheme() {
		if (!preferencesLoaded) return;
		selectedDensity = savedDensity;
		selectedTheme = savedTheme;
		setThemeId(savedTheme);
		appearanceMessage = '';
	}
	function previewTheme(value: string) {
		selectedTheme = normalizeAppearance({ themeId: value }).themeId;
		setThemeId(selectedTheme);
		appearanceMessage = '';
	}
	$effect(() => { if (activeSection !== 'appearance') untrack(cancelTheme); });
	beforeNavigate(({ cancel }) => { if (appearanceSaving) cancel(); });
	onDestroy(cancelTheme);
	async function saveAppearance() {
		if (appearanceSaving) return;
		appearanceSaving = true;
		appearanceMessage = '';
		appearanceFailed = false;
		try {
			const response = await fetch('/v1/personal-settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...savedLocalization, themeId: selectedTheme, listDensity: selectedDensity }) });
			if (!response.ok) throw new Error('Theme save failed');
			const saved = await apiData<PersonalSettings>(response);
			savedDensity = listDensityOrDefault(saved.listDensity);
			selectedDensity = savedDensity;
			applyListDensity(savedDensity);
			savedTheme = normalizeAppearance(saved).themeId;
			selectedTheme = savedTheme;
			setThemeId(savedTheme);
			appearanceMessage = appearanceText.saved;
		} catch { appearanceFailed = true; appearanceMessage = appearanceText.failed; }
		finally { appearanceSaving = false; }
	}

	const passwordRules = $derived([
		{ text: text.ruleLength, met: newPassword.length >= 12 },
		{ text: text.ruleUpper, met: /[A-Z]/.test(newPassword) },
		{ text: text.ruleLower, met: /[a-z]/.test(newPassword) },
		{ text: text.ruleNumber, met: /\d/.test(newPassword) }
	]);

	function nullable(value: string | null) { const trimmed = value?.trim() ?? ''; return trimmed || null; }
	function profilePayload() {
		return { ...profile, firstName: profile.firstName.trim(), middleName: nullable(profile.middleName), lastName: profile.lastName.trim(), nameKana: nullable(profile.nameKana), bloodType: nullable(profile.bloodType), postalCode: nullable(profile.postalCode), prefecture: nullable(profile.prefecture), city: nullable(profile.city), streetAddress: nullable(profile.streetAddress), buildingName: nullable(profile.buildingName), mobilePhone: nullable(profile.mobilePhone), email: profile.email.trim() };
	}
	function setApiErrors(body: ApiErrorPayload | null) { return Object.fromEntries((body?.error?.details ?? []).flatMap((detail) => detail.field ? [[detail.field, detail.reason]] : [])); }
	function clearProfileError(field: ProfileField) { if (!profileErrors[field]) return; const next = { ...profileErrors }; delete next[field]; profileErrors = next; }
	function updateProfile(field: Exclude<ProfileField, 'countryCode'>, value: string) { profile[field] = value; clearProfileError(field); profileMessage = ''; }
	function selectCountry(country: AddressCountry) { if (profile.countryCode === country) return; profile.countryCode = country; profile.postalCode = null; profile.prefecture = null; profile.city = null; profile.streetAddress = null; profileMessage = ''; profileErrors = {}; }
	function selectAddress(candidate: PostalCandidate) { profile.prefecture = candidate.prefecture; profile.city = candidate.city; if (profile.countryCode === 'JP') profile.streetAddress = candidate.streetAddress; for (const field of ['prefecture', 'city', 'streetAddress']) clearProfileError(field as ProfileField); }
	function focusProfile(field: string) {
		window.setTimeout(() => {
			const input = document.querySelector<HTMLElement>(field === 'birthDate' ? '[data-field="birthDate"] .date-trigger' : field === 'gender' || field === 'bloodType' ? `[data-field="${field}"] .form-select-trigger` : `[name="${field}"]`);
			input?.focus({ preventScroll: true });
			input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		}, 50);
	}
	async function load() {
		try {
			const [profileResponse, settingsResponse, socialLinksResponse] = await Promise.all([fetch('/v1/employees/me'), fetch('/v1/personal-settings'), fetch('/v1/personal-settings/social-links')]);
			if ([profileResponse, settingsResponse, socialLinksResponse].some((response) => response.status === 401)) { window.location.assign('/'); return; }
			if (!profileResponse.ok || !settingsResponse.ok || !socialLinksResponse.ok) throw new Error();
			const savedProfile = await apiData<EmployeeProfile>(profileResponse);
			profile = profileForm(savedProfile);
			const settings = await apiData<PersonalSettings>(settingsResponse);
			localization = { timeZone: settings.timeZone, displayLanguage: settings.displayLanguage, displayCurrency: settings.displayCurrency };
			savedLocalization = { ...localization };
			savedDensity = listDensityOrDefault(settings.listDensity);
			selectedDensity = savedDensity;
			applyListDensity(savedDensity);
			savedTheme = normalizeAppearance(settings).themeId;
			selectedTheme = savedTheme;
			preferencesLoaded = true;
			setThemeId(savedTheme);
			const savedLinks = await apiData<EmployeeSocialLink[]>(socialLinksResponse);
			socialLinks = { ...blankSocialLinks(), ...Object.fromEntries(savedLinks.map(({ platform, url }) => [platform, url])) };
			await applyLocalization(localization);
		} catch { loadError = 'loadFailed'; }
		finally { loading = false; }
	}

	async function saveProfile() {
		profileMessage = ''; profileErrors = {};
		if (!profile.firstName.trim()) profileErrors.firstName = 'firstNameRequired';
		if (!profile.lastName.trim()) profileErrors.lastName = 'lastNameRequired';
		if (!profile.birthDate) profileErrors.birthDate = 'birthDateRequired';
		if (!profile.gender) profileErrors.gender = 'genderRequired';
		const postalCode = profile.postalCode?.trim() ?? '';
		if (postalCode && !validPostalCode(profile.countryCode, postalCode)) profileErrors.postalCode = 'postalCodeInvalid';
		const mobilePhone = profile.mobilePhone?.trim() ?? '';
		if (mobilePhone && !/^[+0-9][0-9 ()-]{6,31}$/.test(mobilePhone)) profileErrors.mobilePhone = 'phoneInvalid';
		const email = profile.email.trim();
		if (!email) profileErrors.email = 'emailRequired';
		else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) profileErrors.email = 'emailInvalid';
		const firstError = Object.keys(profileErrors)[0];
		if (firstError) { await tick(); focusProfile(firstError); return; }
		profileSaving = true;
		try {
			const response = await fetch('/v1/employees/me', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profilePayload()) });
			if (!response.ok) {
				const body = await response.json().catch(() => null) as ApiErrorPayload | null;
				const errors = setApiErrors(body);
				profileErrors = errors; profileMessage = settingsSaveError(body?.error?.code, response.status, 'profileFailed');
				const field = Object.keys(errors)[0]; if (field) { await tick(); focusProfile(field); }
				return;
			}
			const saved = await apiData<EmployeeProfile>(response);
			profile = profileForm(saved);
			window.dispatchEvent(new CustomEvent('profile-updated', { detail: { firstName: saved.firstName, middleName: saved.middleName, lastName: saved.lastName } }));
			profileMessage = 'profileSaved';
		} catch { profileMessage = 'profileConnectionFailed'; }
		finally { profileSaving = false; }
	}

	async function saveLocalization() {
		localizationMessage = ''; localizationErrors = {}; localizationSaving = true;
		try {
			const response = await fetch('/v1/personal-settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(localization) });
			if (!response.ok) { const body = await response.json().catch(() => null) as ApiErrorPayload | null; localizationErrors = setApiErrors(body); localizationMessage = settingsSaveError(body?.error?.code, response.status, 'localizationFailed'); return; }
			const saved = await apiData<PersonalSettings>(response);
			localization = { timeZone: saved.timeZone, displayLanguage: saved.displayLanguage, displayCurrency: saved.displayCurrency };
			savedLocalization = { ...localization };
			await applyLocalization(localization); localizationMessage = 'localizationSaved';
		} catch { localizationMessage = 'localizationConnectionFailed'; }
		finally { localizationSaving = false; }
	}

	function updateSocialLink(platform: SocialLinkPlatform, value: string) {
		socialLinks[platform] = value;
		if (socialLinkErrors[platform]) { const next = { ...socialLinkErrors }; delete next[platform]; socialLinkErrors = next; }
		socialLinksMessage = '';
	}

	async function saveSocialLinks() {
		socialLinksMessage = ''; socialLinkErrors = {};
		const links = socialLinkPlatforms.flatMap(({ value: platform }) => {
			const url = socialLinks[platform].trim();
			if (!url) return [];
			try {
				const parsed = new URL(url);
				if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) throw new Error();
			} catch { socialLinkErrors[platform] = 'urlInvalid'; }
			return [{ platform, url }];
		});
		if (Object.keys(socialLinkErrors).length) { await tick(); document.querySelector<HTMLInputElement>('.social-links-grid input[aria-invalid="true"]')?.focus(); return; }
		socialLinksSaving = true;
		try {
			const response = await fetch('/v1/personal-settings/social-links', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ links }) });
			if (!response.ok) {
				const body = await response.json().catch(() => null) as ApiErrorPayload | null;
				for (const detail of body?.error?.details ?? []) {
					const match = detail.field?.match(/^links\.(\d+)\.url$/);
					const platform = match ? links[Number(match[1])]?.platform : undefined;
					if (platform) socialLinkErrors[platform] = detail.reason;
				}
				socialLinksMessage = settingsSaveError(body?.error?.code, response.status, 'socialFailed');
				return;
			}
			const saved = await apiData<EmployeeSocialLink[]>(response);
			socialLinks = { ...blankSocialLinks(), ...Object.fromEntries(saved.map(({ platform, url }) => [platform, url])) };
			socialLinksMessage = 'socialSaved';
		} catch { socialLinksMessage = 'socialConnectionFailed'; }
		finally { socialLinksSaving = false; }
	}

	function clearPasswordError(field: string) { if (passwordErrors[field]) { const next = { ...passwordErrors }; delete next[field]; passwordErrors = next; } passwordMessage = ''; }
	async function changePassword() {
		if (passwordSaving) return;
		passwordMessage = ''; passwordErrors = {};
		if (!currentPassword) passwordErrors.currentPassword = 'currentPasswordRequired';
		if (!passwordRules.every((rule) => rule.met)) passwordErrors.newPassword = 'passwordRequirementsUnmet';
		if (confirmation !== newPassword) passwordErrors.confirmation = 'passwordMismatch';
		if (Object.keys(passwordErrors).length) { await tick(); (passwordErrors.currentPassword ? currentPasswordInput : document.querySelector<HTMLInputElement>(passwordErrors.newPassword ? '[name="newPassword"]' : '[name="confirmation"]'))?.focus(); return; }
		passwordSaving = true;
		try {
			const response = await fetch('/v1/auth/password', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword, newPassword, confirmation }) });
			if (!response.ok) { const body = await response.json().catch(() => null) as ApiErrorPayload | null; passwordErrors = setApiErrors(body); passwordMessage = settingsSaveError(body?.error?.code, response.status, 'passwordFailed'); const field = Object.keys(passwordErrors)[0]; await tick(); document.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus(); return; }
			currentPassword = ''; newPassword = ''; confirmation = ''; passwordMessage = 'passwordChanged'; window.setTimeout(() => window.location.assign('/'), 900);
		} catch { passwordMessage = 'passwordConnectionFailed'; }
		finally { passwordSaving = false; }
	}

	onMount(() => {
		const location = new URL(window.location.href);
		migrationPasswordResetRequired = location.searchParams.get('credential-reset') === 'required';
		if (migrationPasswordResetRequired) {
			location.searchParams.delete('credential-reset');
			window.history.replaceState(window.history.state, '', location);
		}
		void load();
	});
</script>


<AssetManagementShell title={text.title}>
	<div class="settings-page">
		<MasterPageHeader title={text.title} />
		{#if loading}<div class="page-state"><LoadingSpinner label={text.loading} /></div>
		{:else if loadError}{#if !loadErrorDismissed}<StatusNotice message={fieldError(loadError)} tone="error" onDismiss={() => loadErrorDismissed = true} />{/if}
		{:else}
			<div class="settings-layout">
				<div inert={appearanceSaving}><PageTabs bind:active={activeSection} label={text.sections} idPrefix="personal-setting" panelPrefix="" storageKey="personal-settings-tab" tabs={[{id:'profile',label:text.profile},{id:'social-links',label:text.socialLinks},{id:'localization',label:text.localization},{id:'appearance',label:appearanceText.title},{id:'password',label:text.password},{id:'api-keys',label:text.apiKeys.tab}]}  /></div>
				<div class="settings-content">
					<div id="profile" class="settings-card" role="tabpanel" aria-labelledby="personal-setting-profile-tab" hidden={activeSection !== 'profile'} tabindex="0">
						<header><p>{text.profileDescription}</p></header>
						<AvatarEditor {text} />
						<form novalidate onsubmit={(event) => { event.preventDefault(); void saveProfile(); }}>
							<div class="form-body profile-form-body">
								{#if profileMessage}<StatusNotice message={fieldError(profileMessage)} tone={profileMessage === 'profileSaved' ? 'success' : 'error'} onDismiss={() => profileMessage = ''} />{/if}
								<FormSection title={text.basic} framed columns={2}>
									{#each nameFields as field (field)}
										<label><span>{text[field]} {#if field !== 'middleName'}<i>*</i>{/if}</span><input name={field} value={profile[field] ?? ''} maxlength="128" placeholder={text[`${field}Example`]} aria-invalid={!!profileErrors[field]} aria-describedby={profileErrors[field] ? `${field}-error` : undefined} oninput={(event) => updateProfile(field, event.currentTarget.value)} />{#if profileErrors[field]}<small id={`${field}-error`}>{fieldError(profileErrors[field])}</small>{/if}</label>
									{/each}
									<label><span>{text.nameKana}</span><input name="nameKana" value={profile.nameKana ?? ''} maxlength="255" placeholder={text.nameKanaExample} aria-invalid={!!profileErrors.nameKana} aria-describedby={profileErrors.nameKana ? 'nameKana-error' : undefined} oninput={(event) => updateProfile('nameKana', event.currentTarget.value)} />{#if profileErrors.nameKana}<small id="nameKana-error">{fieldError(profileErrors.nameKana)}</small>{/if}</label>
									<DatePicker label={text.birthDate} field="birthDate" value={profile.birthDate} required error={profileErrors.birthDate ? fieldError(profileErrors.birthDate) : ''} open={birthDateOpen} onToggle={() => birthDateOpen = !birthDateOpen} onSelect={(value) => { updateProfile('birthDate', value); birthDateOpen = false; }} />
									<SearchSelect label={text.gender} field="gender" value={profile.gender} options={genders} required error={profileErrors.gender ? fieldError(profileErrors.gender) : ''} onSelect={(value) => updateProfile('gender', value)} />
									<SearchSelect label={text.bloodType} field="bloodType" value={profile.bloodType ?? ''} options={[{ value: '', label: '-' }, ...bloodTypes]} error={profileErrors.bloodType ? fieldError(profileErrors.bloodType) : ''} onSelect={(value) => updateProfile('bloodType', value)} />
								</FormSection>
								<FormSection title={text.contact} framed columns={2}>
									<SearchSelect label={addressText.country} field="countryCode" name="countryCode" value={profile.countryCode} options={[{ value: 'JP', label: $appliedLocalization.displayLanguage === 'ja' ? '日本' : 'Japan' }, { value: 'US', label: $appliedLocalization.displayLanguage === 'ja' ? '米国' : 'United States' }]} error={profileErrors.countryCode ? fieldError(profileErrors.countryCode) : ''} onSelect={(value) => selectCountry(value as AddressCountry)} />
									<label><span>{addressText.postal}</span><input name="postalCode" value={profile.postalCode ?? ''} maxlength="10" placeholder={addressText.postalExample} aria-invalid={!!profileErrors.postalCode} aria-describedby={profileErrors.postalCode ? 'postalCode-error' : undefined} oninput={(event) => updateProfile('postalCode', event.currentTarget.value)} />{#if profileErrors.postalCode}<small id="postalCode-error" class="field-error">{addressText.postalInvalid}</small>{/if}</label>
									<label><span>{addressText.region}</span><input name="prefecture" value={profile.prefecture ?? ''} maxlength="64" placeholder={addressText.regionExample} aria-invalid={!!profileErrors.prefecture} aria-describedby={`prefecture-hint${profileErrors.prefecture ? ' prefecture-error' : ''}`} oninput={(event) => updateProfile('prefecture', event.currentTarget.value)} /><small id="prefecture-hint" class="field-hint">{text.prefectureHint}</small>{#if profileErrors.prefecture}<small id="prefecture-error" class="field-error">{fieldError(profileErrors.prefecture)}</small>{/if}</label>
									<label><span>{text.city}</span><input name="city" value={profile.city ?? ''} maxlength="128" placeholder={text.cityExample} aria-invalid={!!profileErrors.city} aria-describedby={`city-hint${profileErrors.city ? ' city-error' : ''}`} oninput={(event) => updateProfile('city', event.currentTarget.value)} /><small id="city-hint" class="field-hint">{text.cityHint}</small>{#if profileErrors.city}<small id="city-error" class="field-error">{fieldError(profileErrors.city)}</small>{/if}</label>
									<label><span>{text.streetAddress}</span><input name="streetAddress" value={profile.streetAddress ?? ''} maxlength="255" placeholder={text.streetExample} aria-invalid={!!profileErrors.streetAddress} aria-describedby={`streetAddress-hint${profileErrors.streetAddress ? ' streetAddress-error' : ''}`} oninput={(event) => updateProfile('streetAddress', event.currentTarget.value)} /><small id="streetAddress-hint" class="field-hint">{text.addressHint}</small>{#if profileErrors.streetAddress}<small id="streetAddress-error" class="field-error">{fieldError(profileErrors.streetAddress)}</small>{/if}</label>
									<label><span>{text.buildingName}</span><input name="buildingName" value={profile.buildingName ?? ''} maxlength="255" placeholder={text.buildingExample} aria-invalid={!!profileErrors.buildingName} aria-describedby={`buildingName-hint${profileErrors.buildingName ? ' buildingName-error' : ''}`} oninput={(event) => updateProfile('buildingName', event.currentTarget.value)} /><small id="buildingName-hint" class="field-hint">{text.addressHint}</small>{#if profileErrors.buildingName}<small id="buildingName-error" class="field-error">{fieldError(profileErrors.buildingName)}</small>{/if}</label>
									<label><span>{text.mobilePhone}</span><input name="mobilePhone" value={profile.mobilePhone ?? ''} maxlength="32" type="tel" placeholder={text.phoneExample} aria-invalid={!!profileErrors.mobilePhone} aria-describedby={`mobilePhone-hint${profileErrors.mobilePhone ? ' mobilePhone-error' : ''}`} oninput={(event) => updateProfile('mobilePhone', event.currentTarget.value)} /><small id="mobilePhone-hint" class="field-hint">{text.phoneHint}</small>{#if profileErrors.mobilePhone}<small id="mobilePhone-error" class="field-error">{fieldError(profileErrors.mobilePhone)}</small>{/if}</label>
									<label class="wide"><span>{text.email} <i>*</i></span><input name="email" value={profile.email} maxlength="254" type="email" placeholder={text.emailExample} aria-invalid={!!profileErrors.email} aria-describedby={`email-hint${profileErrors.email ? ' email-error' : ''}`} oninput={(event) => updateProfile('email', event.currentTarget.value)} /><small id="email-hint" class="field-hint">{text.emailHint}</small>{#if profileErrors.email}<small id="email-error" class="field-error">{fieldError(profileErrors.email)}</small>{/if}</label>
									<PostalLookup countryCode={profile.countryCode} postalCode={profile.postalCode ?? ''} language={$appliedLocalization.displayLanguage} onSelect={selectAddress} />
								</FormSection>
							</div>
							<footer><ModalActionButton class="app-primary-action" type="submit" disabled={profileSaving} variant="primary" data-button-scope="button-c83417162b">{profileSaving ? text.saving : text.saveProfile}</ModalActionButton></footer>
						</form>
</div>

					<div id="social-links" class="settings-card" role="tabpanel" aria-labelledby="personal-setting-social-links-tab" hidden={activeSection !== 'social-links'} tabindex="0">
						<header><p>{text.socialDescription}</p></header>
						<form novalidate onsubmit={(event) => { event.preventDefault(); void saveSocialLinks(); }}><div class="form-body social-links-grid">
							{#if socialLinksMessage}<StatusNotice message={fieldError(socialLinksMessage)} tone={socialLinksMessage === 'socialSaved' ? 'success' : 'error'} onDismiss={() => socialLinksMessage = ''} />{/if}
							{#each socialLinkPlatforms as site}
								<label><span class="social-link-label"><SocialLinkIcon platform={site.value} size={17} />{site.label}</span><input name={`socialLink-${site.value}`} value={socialLinks[site.value]} maxlength="2048" type="url" inputmode="url" autocomplete="url" placeholder="https://" aria-invalid={!!socialLinkErrors[site.value]} aria-describedby={socialLinkErrors[site.value] ? `socialLink-${site.value}-error` : undefined} oninput={(event) => updateSocialLink(site.value, event.currentTarget.value)} />{#if socialLinkErrors[site.value]}<small id={`socialLink-${site.value}-error`}>{fieldError(socialLinkErrors[site.value] ?? '')}</small>{/if}</label>
							{/each}
						</div><footer><ModalActionButton class="app-primary-action" type="submit" disabled={socialLinksSaving} variant="primary" data-button-scope="button-c83417162b">{socialLinksSaving ? text.saving : text.saveSocialLinks}</ModalActionButton></footer></form>
					</div>

					<div id="localization" class="settings-card localization-card" role="tabpanel" aria-labelledby="personal-setting-localization-tab" hidden={activeSection !== 'localization'} tabindex="0">
						{#snippet localizationHelp()}{text.localizationDescription}{/snippet}
						<form novalidate onsubmit={(event) => { event.preventDefault(); void saveLocalization(); }}><div class="form-body compact-grid">
							{#if localizationMessage}<StatusNotice message={fieldError(localizationMessage)} tone={localizationMessage === 'localizationSaved' ? 'success' : 'error'} onDismiss={() => localizationMessage = ''} />{/if}
							<SearchSelect help={localizationHelp} label={text.timeZone} field="timeZone" value={localization.timeZone} options={timeZoneOptions} required error={localizationErrors.timeZone ? fieldError(localizationErrors.timeZone) : ''} onSelect={(value) => { localization.timeZone = value; localizationMessage = ''; }} />
							<SearchSelect label={text.displayLanguage} field="displayLanguage" value={localization.displayLanguage} options={languageOptions} required error={localizationErrors.displayLanguage ? fieldError(localizationErrors.displayLanguage) : ''} onSelect={(value) => { localization.displayLanguage = value as DisplayLanguage; localizationMessage = ''; }} />
							<SearchSelect label={text.displayCurrency} field="displayCurrency" value={localization.displayCurrency} options={currencyOptions} searchable={false} required error={localizationErrors.displayCurrency ? fieldError(localizationErrors.displayCurrency) : ''} onSelect={(value) => { localization.displayCurrency = value as FinancialCurrency; localizationMessage = ''; }} />
						</div><footer><ModalActionButton class="app-primary-action" type="submit" disabled={localizationSaving} variant="primary" data-button-scope="button-c83417162b">{localizationSaving ? text.saving : text.saveLocalization}</ModalActionButton></footer></form>
					</div>

					<div id="appearance" class="settings-card" role="tabpanel" aria-labelledby="personal-setting-appearance-tab" hidden={activeSection !== 'appearance'} tabindex="0">
						{#if appearanceMessage}<StatusNotice message={appearanceMessage} tone={appearanceFailed ? 'error' : 'success'} onDismiss={() => appearanceMessage = ''} />{/if}
						<form onsubmit={(event) => { event.preventDefault(); void saveAppearance(); }}>
							<div class="form-body"><fieldset disabled={appearanceSaving} class="theme-options"><legend>{appearanceText.theme}</legend>
								{#each themes as theme}<label class="theme-option"><input type="radio" name="themeId" value={theme.id} checked={selectedTheme === theme.id} onchange={() => previewTheme(theme.id)} /><span class="palette" aria-hidden="true" data-palette={theme.id}></span><span>{appearanceText.themes[theme.id]}</span></label>{/each}
							</fieldset>
							<fieldset disabled={appearanceSaving} class="theme-options">
								<legend>{appearanceText.density}</legend>
								{#each listDensities as density}
									<label class="theme-option"><input type="radio" name="listDensity" value={density} bind:group={selectedDensity} onchange={() => appearanceMessage = ''} /><span>{appearanceText.options[density]}</span></label>
								{/each}
							</fieldset>
							<div class="density-preview" data-list-density={selectedDensity}>
								<strong>{appearanceText.preview}</strong>
								{#each appearanceText.rows as row}<div>{row}</div>{/each}
							</div></div>
							<footer class="appearance-actions"><ModalActionButton variant="secondary" disabled={appearanceSaving} onclick={cancelTheme}>{appearanceText.cancel}</ModalActionButton><ModalActionButton type="submit" disabled={appearanceSaving || (selectedTheme === savedTheme && selectedDensity === savedDensity)}>{appearanceSaving ? text.saving : appearanceText.save}</ModalActionButton></footer>
						</form>
					</div>
					<div id="api-keys" role="tabpanel" aria-labelledby="personal-setting-api-keys-tab" hidden={activeSection !== 'api-keys'} tabindex="0">
						{#if activeSection === 'api-keys'}<ApiKeys />{/if}
					</div>
					<div id="password" class="settings-card" role="tabpanel" aria-labelledby="personal-setting-password-tab" hidden={activeSection !== 'password'} tabindex="0">
						<header><p>{text.passwordDescription}</p></header>
						<form novalidate onsubmit={(event) => { event.preventDefault(); void changePassword(); }}><div class="form-body password-grid">
							{#if migrationPasswordResetRequired}<StatusNotice message={text.commonAuthenticationPasswordReset} tone="info" onDismiss={() => migrationPasswordResetRequired = false} />{/if}
							{#if passwordMessage}<StatusNotice message={fieldError(passwordMessage)} tone={passwordMessage === 'passwordChanged' ? 'success' : 'error'} onDismiss={() => passwordMessage = ''} />{/if}
							<label><span>{text.currentPassword} <i>*</i></span><input bind:this={currentPasswordInput} name="currentPassword" bind:value={currentPassword} type="password" autocomplete="current-password" aria-invalid={!!passwordErrors.currentPassword} aria-describedby={passwordErrors.currentPassword ? 'currentPassword-error' : undefined} oninput={() => clearPasswordError('currentPassword')} />{#if passwordErrors.currentPassword}<small id="currentPassword-error">{fieldError(passwordErrors.currentPassword)}</small>{/if}</label>
							<label><span>{text.newPassword} <i>*</i></span><input name="newPassword" bind:value={newPassword} type="password" autocomplete="new-password" aria-invalid={!!passwordErrors.newPassword} aria-describedby="password-requirements newPassword-error" oninput={() => clearPasswordError('newPassword')} />{#if passwordErrors.newPassword}<small id="newPassword-error">{fieldError(passwordErrors.newPassword)}</small>{/if}</label>
							<label><span>{text.confirmation} <i>*</i></span><input name="confirmation" bind:value={confirmation} type="password" autocomplete="new-password" aria-invalid={!!passwordErrors.confirmation} aria-describedby={passwordErrors.confirmation ? 'confirmation-error' : undefined} oninput={() => clearPasswordError('confirmation')} />{#if passwordErrors.confirmation}<small id="confirmation-error">{fieldError(passwordErrors.confirmation)}</small>{/if}</label>
							<div id="password-requirements" class="password-requirements"><strong>{text.passwordRequirements}</strong><ul>{#each passwordRules as rule}<li class:met={rule.met}><span aria-hidden="true">{rule.met ? '✓' : '○'}</span><span>{rule.text}</span><span class="sr-only">: {rule.met ? text.met : text.notMet}</span></li>{/each}</ul></div>
						</div><footer><ModalActionButton class="app-primary-action" type="submit" disabled={passwordSaving} variant="primary" data-button-scope="button-c83417162b">{passwordSaving ? text.changing : text.changePassword}</ModalActionButton></footer></form>
					</div>
				</div>
			</div>
		{/if}
	</div>
</AssetManagementShell>

<style>
	.density-preview{max-width:32rem;background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px)}
	.density-preview strong,.density-preview div{display:flex;align-items:center;padding:var(--sph-space-4px) var(--sph-space-16px)}
	.density-preview strong{min-height:36px;color:var(--text-secondary);font-weight:var(--sph-weight-500)}
	.density-preview div{min-height:var(--list-row-height);border-top:1px solid var(--border-light)}
	.theme-options{display:flex;flex-wrap:wrap;gap:var(--sph-space-16px);margin:0;padding:0;border:0}.theme-options legend{margin-bottom:var(--sph-space-12px);font-size:var(--font-size-body);font-weight:var(--sph-weight-500)}.theme-options .theme-option{display:flex;align-items:center;width:auto;min-height:44px;gap:var(--sph-space-8px);cursor:pointer}.theme-options .theme-option input{width:18px;height:18px;accent-color:var(--sph-color-accent)}.settings-card footer.appearance-actions{gap:var(--sph-space-12px)}
	.settings-page{width:100%}.settings-layout{min-width:0}.settings-content{display:flex;min-width:0;flex-direction:column;gap:var(--sph-space-20px);isolation:isolate;container:settings-content / inline-size}.settings-card{position:relative;scroll-margin-top:72px;background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--shadow)}.localization-card{z-index:2}.settings-card>header{padding:var(--sph-space-14px) var(--sph-space-16px);border-bottom:1px solid var(--border-light);border-radius:var(--sph-radius-6px) var(--sph-radius-6px) 0 0}.settings-card header p{margin:0;color:var(--muted);font-size:var(--font-size-support)}.form-body{display:grid;gap:var(--sph-space-16px);padding:var(--sph-space-16px);background:var(--bg)}.form-body :global(.app-form-section-grid){grid-template-columns:repeat(5,minmax(0,1fr));gap:var(--sph-space-14px)}.form-body label{display:grid;width:100%;max-width:480px;gap:var(--sph-space-6px);min-width:0;color:var(--text);font-size:var(--font-size-support);font-weight:var(--sph-weight-500)}.form-body label span i{color:var(--danger);font-style:normal}.form-body input{width:100%;max-width:480px;height:36px;padding:0 var(--sph-space-12px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-4px);font-size:var(--font-size-body)}.form-body :global(.form-select-field),.form-body :global(.custom-date){width:100%;max-width:480px}.form-body :global(.form-select-options){visibility:hidden}.form-body input::placeholder{color:var(--sph-color-placeholder-light)}.form-body input:hover{border-color:var(--text-secondary)}.form-body input:focus{outline:0;border-color:var(--sph-color-accent);box-shadow:var(--sph-shadow-focus)}.form-body input[aria-invalid='true']{border-color:var(--danger);box-shadow:var(--sph-shadow-invalid-border)}.form-body label small{color:var(--danger);font-size:var(--font-size-support);font-weight:var(--sph-weight-400);line-height:var(--sph-leading-1-6)}.form-body label .field-hint{color:var(--muted)}.form-body label .field-error{font-weight:var(--sph-weight-500)}.wide{grid-column:auto}.compact-grid,.social-links-grid,.password-grid{grid-template-columns:repeat(5,minmax(0,1fr))}.social-link-label{display:flex;align-items:center;gap:var(--sph-space-7px)}.social-link-label :global(.social-link-icon){color:var(--text-secondary)}.password-grid{align-items:start}.settings-card footer{display:flex;justify-content:flex-end;padding:var(--sph-space-14px) var(--sph-space-16px);background:var(--surface);border-top:1px solid var(--border-light);border-radius:0 0 var(--sph-radius-6px) var(--sph-radius-6px)}.password-requirements{grid-row:auto;grid-column:auto;padding:var(--sph-space-12px);background:var(--surface-secondary);border:1px solid var(--border);border-radius:var(--sph-radius-5px)}.password-requirements strong{font-size:var(--font-size-support)}.password-requirements ul{display:grid;gap:var(--sph-space-6px);margin:var(--sph-space-9px) 0 0;padding:0;list-style:none}.password-requirements li{display:flex;gap:var(--sph-space-7px);color:var(--muted);font-size:var(--font-size-support)}.password-requirements li.met{color:var(--sph-color-success-text)}.page-state{padding:var(--sph-space-24px);background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px);color:var(--muted)}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
	.settings-card footer :global(.app-primary-action[data-button-scope="button-c83417162b"]){width:auto}
	.password-requirements{display:grid;grid-template-columns:1fr;grid-column:1/-1;align-items:start;gap:var(--sph-space-6px);padding:0;background:transparent;border:0;border-radius:0}.password-requirements strong{font-weight:var(--sph-weight-500)}.password-requirements ul{grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--sph-space-6px) var(--sph-space-16px);margin:0;padding:var(--sph-space-10px) var(--sph-space-12px);background:var(--surface-secondary);border:1px solid var(--border);border-radius:var(--sph-radius-5px)}.password-requirements li{align-items:center}
	:global(html[data-theme='dark']) .form-body input::placeholder{color:var(--sph-color-placeholder-dark)}
	@container settings-content (max-width:1200px){.form-body :global(.app-form-section-grid),.compact-grid,.social-links-grid,.password-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
	@container settings-content (max-width:960px){.form-body :global(.app-form-section-grid),.compact-grid,.social-links-grid,.password-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.password-requirements ul{grid-template-columns:repeat(2,minmax(0,1fr))}}
	@container settings-content (max-width:720px){.form-body :global(.app-form-section-grid),.compact-grid,.social-links-grid,.password-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
	@container settings-content (max-width:480px){.form-body :global(.app-form-section-grid),.compact-grid,.social-links-grid,.password-grid{grid-template-columns:minmax(0,1fr)}.password-requirements{grid-template-columns:1fr}.password-requirements ul{grid-template-columns:1fr}}
	@media(max-width:900px){.settings-layout{min-width:0}}
	@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.settings-layout{min-width:0}.settings-card>header,.form-body,.settings-card footer{padding-left:var(--sph-space-16px);padding-right:var(--sph-space-16px)}}
@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.settings-layout{min-width:0}.form-body :global(input),.form-body :global(.form-select-trigger),.form-body :global(.date-trigger){min-height:44px}.settings-card footer :global(button[data-button-scope="button-c83417162b"]){min-height:44px}}
	.profile-form-body :global(.app-form-section-grid){display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--sph-space-14px)}
	.profile-form-body :global(.app-form-section-grid > *){flex:0 1 var(--profile-field-width,128px);width:var(--profile-field-width,128px);max-width:100%;min-width:0}
	.profile-form-body :global(.app-form-section-grid > :has([name='nameKana'])){--profile-field-width:176px}
	.profile-form-body :global(.app-form-section-grid > .custom-date){--profile-field-width:160px}
	.profile-form-body :global(.app-form-section-grid > :has(.form-select-picker[data-field='bloodType'])){--profile-field-width:112px}
	.profile-form-body :global(.app-form-section-grid > :has([name='prefecture'])){--profile-field-width:144px}
	.profile-form-body :global(.app-form-section-grid > :has([name='city'])),.profile-form-body :global(.app-form-section-grid > :has([name='mobilePhone'])){--profile-field-width:176px}
	.profile-form-body :global(.app-form-section-grid > :has([name='streetAddress'])){--profile-field-width:240px}
	.profile-form-body :global(.app-form-section-grid > :has([name='buildingName'])){--profile-field-width:200px}
	.profile-form-body :global(.app-form-section-grid > :has([name='email'])){--profile-field-width:272px}
	.profile-form-body :global(.app-form-section-grid > .postal-lookup){flex-basis:100%;width:100%}
[role='tabpanel']:focus-visible{outline:2px solid var(--primary);outline-offset:-2px}

 #appearance,#localization,#password,#social-links{max-width:56rem}
 .settings-card :is(.compact-grid,.social-links-grid,.password-grid){grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))}
 .palette{width:64px;height:40px;flex:none;box-sizing:border-box;border:1px solid var(--border);border-left:14px solid var(--sidebar);border-radius:var(--sph-radius-4px);background:var(--bg);display:grid;align-content:center;gap:var(--sph-space-4px);padding:var(--sph-space-6px)}
 .palette::before,.palette::after{content:'';background:var(--surface);height:8px}
 .palette::after{background:var(--primary);width:55%}
 .palette[data-palette="default"]{--sidebar:#1a2332;--bg:var(--sph-color-page-light);--surface:white;--primary:#1abb9c}
 :global(html[data-theme='dark']) .palette[data-palette="default"]{--bg:#0f1623;--surface:#1a2332}
</style>
