<script lang="ts">
	import { getContext, onMount, tick, untrack } from 'svelte';
	import { canOperate, type SessionUser } from '#lib/auth.js';
	import { readSessionUser } from '#lib/client-session.js';
	import { viewerSignature } from '#lib/list-preferences.svelte.js';
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import { daySignature, validPreferences, type Card, type Preferences } from '#lib/my-page-cards.js';
	import DetailModal from './DetailModal.svelte';
	import ModalActionButton from './ModalActionButton.svelte';
	import IconActionButton from './IconActionButton.svelte';
	import ActionButton from './ActionButton.svelte';
	import StatusSwitch from './StatusSwitch.svelte';
	import MyPageSummary from './MyPageSummary.svelte';

	let { owner, onExpire }: { owner: number; onExpire: () => void } = $props();
	const viewer = getContext<() => SessionUser | null>('list-viewer');
	const endpoint = '/v1/personal-settings/my-page';
	const t = $derived(localeMessages[$localization.displayLanguage].myPage);
	const c = $derived(localeMessages[$localization.displayLanguage].common);
	const identity = $derived.by(() => {
		const user = viewer();
		return user && [viewerSignature(user), user.timeZone, user.displayLanguage, user.roles.map(role => role.id)].join('/');
	});
	let settings = $state.raw<Preferences>();
	let current = $state.raw<SessionUser>();
	let draft = $state.raw<Card[]>();
	let revision = 0;
	let trigger = $state<HTMLElement>();
	let pending = $state(false);
	let saving = $state(false);
	let failed = $state(false);
	let issue = $state<'conflict' | 'saveFailed' | 'unavailable'>();
	let controller: AbortController | undefined;
	let refreshAfterSave = false;
	let denied = new Set<Card>();
	const editable = $derived(canOperate(current, 'widgets.layout.update'));
	const options = $derived([...(draft ?? []), ...(settings?.available.filter(kind => !draft?.includes(kind)) ?? [])]);

	export function canConfigure() {
		return editable && !!settings?.available.length;
	}
	export function open(button: HTMLElement) {
		if (!settings || !canConfigure()) return;
		trigger = button;
		revision = settings.revision;
		draft = settings.suggested.length ? settings.suggested : settings.cards;
		issue = undefined;
	}
	function close() {
		draft = undefined;
		issue = undefined;
		void tick().then(() => trigger?.focus({ preventScroll: true }));
	}
	function clear() {
		controller?.abort();
		settings = current = draft = undefined;
		failed = saving = pending = refreshAfterSave = false;
		issue = undefined;
	}
	function expire() {
		clear();
		onExpire();
	}
	function apply(data: Preferences) {
		if (data.employeeId !== owner) return expire();
		if (!validPreferences(data)) throw Error();
		settings = { ...data, available: data.available.filter(kind => !denied.has(kind)),
			cards: data.cards.filter(kind => !denied.has(kind)), suggested: data.suggested.filter(kind => !denied.has(kind)) };
		if (!draft) return;
		if (!canConfigure()) return close();
		const allowed = settings.available;
		if (draft.some(kind => !allowed.includes(kind))) {
			draft = draft.filter(kind => allowed.includes(kind));
			issue = 'unavailable';
		}
		if (revision !== data.revision) issue = 'conflict';
	}
	async function refresh(checkSession = true, resetDenied = true) {
		if (saving) { refreshAfterSave = true; return; }
		controller?.abort();
		controller = new AbortController();
		const { signal } = controller;
		if (resetDenied) denied.clear();
		pending = true;
		failed = false;
		try {
			const user = checkSession ? await readSessionUser((url, init) => fetch(url, { ...init, signal })) : viewer();
			if (signal.aborted) return;
			if (!user || user.id !== owner) return expire();
			if (!canOperate(user, 'widgets.read')) return clear();
			current = user;
			if (!canOperate(user, 'widgets.layout.update')) draft = undefined;
			const response = await fetch(endpoint, { signal, cache: 'no-store' });
			if (signal.aborted) return;
			if (response.status === 401) return expire();
			if (response.status === 403) return clear();
			if (!response.ok) throw Error();
			const { data } = await response.json();
			if (!signal.aborted) apply(data);
		} catch {
			if (signal.aborted) return;
			settings = undefined;
			failed = true;
		} finally {
			if (!signal.aborted) pending = false;
		}
	}
	function revoke(kind: Card) {
		denied.add(kind);
		void refresh(true, false);
	}
	async function save() {
		if (!draft || !settings || saving || pending || !editable || issue === 'conflict') return;
		controller?.abort();
		controller = new AbortController();
		const { signal } = controller;
		saving = true;
		issue = undefined;
		try {
			const response = await fetch(endpoint, {
				method: 'PUT', signal, cache: 'no-store',
				headers: { 'Content-Type': 'application/json', 'X-Settings-Owner': String(owner) },
				body: JSON.stringify({ schemaVersion: 1, revision, cards: draft })
			});
			if (signal.aborted) return;
			if (response.status === 401) return expire();
			if (response.status === 403) {
				refreshAfterSave = true;
				issue = 'unavailable';
				return;
			}
			const result = await response.json();
			if (signal.aborted) return;
			if (response.status === 409) {
				if (result.error?.code === 'SETTINGS_OWNER_CHANGED') return expire();
				issue = 'conflict';
				return;
			}
			if (!response.ok || !validPreferences(result.data)) throw Error();
			close();
			apply(result.data);
		} catch {
			if (!signal.aborted) issue = 'saveFailed';
		} finally {
			if (!signal.aborted) {
				saving = false;
				if (refreshAfterSave) {
					refreshAfterSave = false;
					void refresh();
				}
			}
		}
	}
	function toggle(kind: Card) {
		if (!draft) return;
		draft = draft.includes(kind) ? draft.filter(value => value !== kind) : [...draft, kind];
	}
	async function move(kind: Card, by: number, button: HTMLElement) {
		if (!draft) return;
		const index = draft.indexOf(kind);
		if (index < 0 || !draft[index + by]) return;
		const next = [...draft];
		next.splice(index, 1);
		next.splice(index + by, 0, kind);
		draft = next;
		await tick();
		const fallback = button.parentElement?.querySelector<HTMLElement>('button:not(:disabled)');
		(button.matches(':disabled') ? fallback : button)?.focus();
	}
	$effect(() => {
		if (identity) untrack(() => void refresh(false));
		return clear;
	});
	onMount(() => {
		let lastDay = daySignature($localization.timeZone);
		let timer: ReturnType<typeof setTimeout>;
		function resume() {
			if (document.hidden) return;
			clearTimeout(timer);
			timer = setTimeout(() => void refresh(), 50);
		}
		const interval = setInterval(() => {
			const today = daySignature($localization.timeZone);
			if (lastDay !== today) { lastDay = today; resume(); }
		}, 15000);
		window.addEventListener('focus', resume);
		document.addEventListener('visibilitychange', resume);
		return () => {
			clearInterval(interval);
			clearTimeout(timer);
			window.removeEventListener('focus', resume);
			document.removeEventListener('visibilitychange', resume);
			clear();
		};
	});
</script>

{#snippet retry()}
	<div class="retry" role="alert">{t.settingsFailed}
		<ActionButton data-work-settings-retry onclick={() => refresh()}>{c.retryList}</ActionButton>
	</div>
{/snippet}
{#if failed && !draft}{@render retry()}{/if}
{#if !pending && settings?.cards.length && current}
	<section class="work-cards" aria-label={t.workCards}>
		{#each settings.cards as kind (kind)}
			<MyPageSummary {kind} user={current} onRevoke={revoke} onExpire={expire} preferences={settings} />
		{/each}
	</section>
{/if}
{#if draft}
	<DetailModal title={t.workCards} titleId="work-card-title" dialogClass="work-card-dialog"
		closeLabel={c.close} closeDisabled={saving} onClose={close} returnFocus={trigger} compact compactHeader>
		{#if failed}
			{@render retry()}
		{:else}
			{#if issue}
				<div role="alert" class="retry">{t[issue]}
					{#if issue === 'conflict'}
						<ActionButton data-work-reload disabled={pending} onclick={() => { if (confirm(t.discard)) { close(); void refresh(); } }}>{t.reload}</ActionButton>
					{/if}
				</div>
			{/if}
			{#each options as kind, i (kind)}
				{@const checked = draft.includes(kind)}
				<div class="option" data-work-option={kind}>
					<span>{t.names[kind]}</span>
					{#if checked}
						<IconActionButton size="small" data-work-up aria-label={c.moveUp + ' · ' + t.names[kind]} title={c.moveUp}
							disabled={saving || pending || !i} onclick={event => move(kind, -1, event.currentTarget)}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m5 12 7-7 7 7M12 5v15"/></svg>
						</IconActionButton>
						<IconActionButton size="small" data-work-down aria-label={c.moveDown + ' · ' + t.names[kind]} title={c.moveDown}
							disabled={saving || pending || i === draft.length - 1} onclick={event => move(kind, 1, event.currentTarget)}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m5 12 7 7 7-7M12 19V4"/></svg>
						</IconActionButton>
					{/if}
					<StatusSwitch {checked} label={t.names[kind]} disabled={saving || pending} onclick={() => toggle(kind)} />
				</div>
			{/each}
		{/if}
		{#snippet actions()}
			<ModalActionButton data-work-cancel variant="secondary" disabled={saving} onclick={close}>{c.cancel}</ModalActionButton>
			<ModalActionButton data-work-save disabled={saving || pending || failed || issue === 'conflict'} onclick={save}>{saving ? c.saving : c.saveChanges}</ModalActionButton>
		{/snippet}
	</DetailModal>
{/if}

<style>
	.work-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:var(--sph-space-12px);margin-bottom:var(--sph-space-16px);align-items:start}
	.option,.retry{display:flex;gap:var(--sph-space-8px);align-items:center;overflow-wrap:anywhere}
	.option{min-height:52px;padding-block:var(--sph-space-4px)}
	.option+.option{border-top:1px solid var(--border)}
	.option span{flex:1;min-width:0}
	.option :global(button.app-status-switch[role='switch']){border-color:var(--text-secondary);background:var(--surface-secondary)}
	.option :global(button.app-status-switch[role='switch']:hover:not(:disabled)){background:var(--surface);border-color:var(--text)}
	.option :global(.app-status-switch .app-status-switch__knob){border-color:var(--text-secondary);background:var(--text-secondary)}
	.option :global(button.app-status-switch[role='switch'].is-on){--track:color-mix(in srgb,var(--sph-color-accent) 65%,var(--text));border-color:var(--track);background:var(--track)}
	.option :global(button.app-status-switch[role='switch'].is-on:hover:not(:disabled)){--track:color-mix(in srgb,var(--sph-color-accent) 50%,var(--text));border-color:var(--track);background:var(--track)}
	.option :global(.app-status-switch.is-on .app-status-switch__knob){border-color:var(--surface);background:var(--surface)}
	.retry{flex-wrap:wrap;margin-bottom:var(--sph-space-12px)}
	@media(max-width:400px){.option{gap:var(--sph-space-4px)}}
</style>
