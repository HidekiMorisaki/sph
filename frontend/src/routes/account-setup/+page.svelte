<script lang="ts">
 import '#lib/styles/account-entry.css';
 import InfoPopover from '#lib/components/InfoPopover.svelte';
 import ActionButton from '#lib/components/ActionButton.svelte';
	import { onMount, tick } from 'svelte';
	import PageTitle from '#lib/components/PageTitle.svelte';
	import StatusNotice from '#lib/components/StatusNotice.svelte';

	import ja from '#lib/locales/ja/login.json';
	import en from '#lib/locales/en/login.json';

	let language = $state<'ja' | 'en'>('en');
	const text = $derived(language === 'ja' ? ja.accountSetup : en.accountSetup);
	let token = $state('');
	let ready = $state(false);
	let password = $state('');
	let confirmPassword = $state('');
	let loading = $state(false);
	let completed = $state(false);
	let error = $state('');
	let passwordError=$state('');let confirmError=$state('');let passwordInput=$state<HTMLInputElement>();let confirmInput=$state<HTMLInputElement>();

	onMount(() => {
		language = /^ja(-|$)/i.test(navigator.language) ? 'ja' : 'en';
		token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
		window.history.replaceState(null, '', window.location.pathname + window.location.search);
		ready = true;
	});

	async function complete() {
		error = '';
		passwordError=password.length>=12&&/[a-z]/.test(password)&&/[A-Z]/.test(password)&&/\d/.test(password)?'':text.passwordRules;
		confirmError=!confirmPassword?text.confirmationRequired:password!==confirmPassword?text.mismatch:'';
		if(passwordError||confirmError){await tick();(passwordError?passwordInput:confirmInput)?.focus();return;}
		loading = true;
		try {
			const response = await fetch('/v1/auth/account-setup', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-account-invitation': token },
				body: JSON.stringify({ password })
			});
			if (!response.ok) { error = text.invitationInvalid; return; }
			completed = true;
			token = '';
			password = '';
			confirmPassword = '';
		} catch { error = text.setupFailed; }
		finally { loading = false; }
	}
</script>

<PageTitle title={text.setupTitle} />
<svelte:head><meta name="referrer" content="no-referrer" /></svelte:head>

<main lang={language} class="account-entry setup-page"><section class="entry-card setup-card">
	{#if !ready}<p>{text.checkingInvitation}</p>
	{:else if completed}<h1>{text.setupComplete}</h1><p>{text.setupSignIn}</p><a class="app-primary-action" href="/">{text.goToSignIn}</a>
	{:else if !token}<h1>{text.invitationUnavailable}</h1><p>{text.invitationHelp}</p><a class="app-primary-action" href="/">{text.goToSignIn}</a>
	{:else}<h1>{text.setupTitle}</h1><p>{text.setupHelp}</p>
		<form novalidate onsubmit={(event) => { event.preventDefault(); void complete(); }}>
			<div class="password-field">
				<div class="password-heading"><label for="setup-password">{text.newPassword}</label><InfoPopover label={text.newPassword}>{text.passwordRules}</InfoPopover></div>
				<input id="setup-password" bind:this={passwordInput} bind:value={password} type="password" autocomplete="new-password" minlength="12" maxlength="1024" aria-invalid={!!passwordError} aria-describedby={passwordError?'setup-password-error':undefined} oninput={()=>passwordError=''} />
				{#if passwordError}<small id="setup-password-error" class="field-error">{passwordError}</small>{/if}
			</div>
			<label>{text.confirmPassword}<input bind:this={confirmInput} bind:value={confirmPassword} type="password" autocomplete="new-password" minlength="12" maxlength="1024" aria-invalid={!!confirmError} aria-describedby={confirmError?'setup-confirm-error':undefined} oninput={()=>confirmError=''} />{#if confirmError}<small id="setup-confirm-error" class="field-error">{confirmError}</small>{/if}</label>
			{#if error}<StatusNotice message={error} tone="error" onDismiss={() => error = ''} />{/if}
			<ActionButton type="submit" disabled={loading} variant="primary" size="touch">{loading ? text.settingUp : text.setPassword}</ActionButton>
		</form>
	{/if}
</section></main>

<style>
 .password-heading{display:flex;align-items:center;gap:var(--sph-space-6px)}
 .password-field{display:grid;gap:var(--sph-space-6px);min-width:0}
 .setup-card a{min-height:44px;text-decoration:none}
</style>
