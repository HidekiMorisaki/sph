<script lang="ts">
	import type { SessionUser } from '#lib/auth.js';
	import { formatDate, formatTimestamp, localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';
	import { personalNavigation } from '#lib/navigation-preferences.svelte.js';
	import { notificationLinks } from '#lib/notification-links.svelte.js';
	import { validSummary, type Summary, type Card, type Preferences } from '#lib/my-page-cards.js';
	import { destinations } from './commandDestinations.js';
	import ActionButton from './ActionButton.svelte';

	let { kind, user, preferences, onExpire, onRevoke }: {
		kind: Card; user: SessionUser; preferences: Preferences;
		onExpire: () => void; onRevoke: (kind: Card) => void;
	} = $props();
	const links = notificationLinks();
	const navigation = personalNavigation();
	const language = $derived($localization.displayLanguage);
	const t = $derived(localeMessages[language].myPage);
	const c = $derived(localeMessages[language].common);
	const pages = $derived(destinations(user, language).filter(entry => !entry.command));
	const history = $derived(navigation.recent.map(entry => entry.ref.screenId).join('/'));
	const clock = $derived(new Intl.DateTimeFormat(language, { timeZone: user.timeZone, timeStyle: 'short' }));
	const calendar = $derived(new Intl.DateTimeFormat('sv-SE', { timeZone: user.timeZone }));
	const dateTime = (value: string, date: string) => calendar.format(new Date(value)) === date ?
		clock.format(new Date(value)) : formatTimestamp(value, user);
	let data = $state.raw<Summary>();
	let failed = $state(false);
	let retry = $state(0);

	async function load(signal: AbortSignal) {
		data = undefined;
		failed = false;
		try {
			const response = await fetch('/v1/my-page-summaries/' + kind, { signal, cache: 'no-store' });
			if (signal.aborted) return;
			if (response.status === 401) return onExpire();
			if (response.status === 403) return onRevoke(kind);
			if (!response.ok) throw Error();
			const result = (await response.json()).data as Summary;
			if (signal.aborted) return;
			if (result.employeeId !== user.id) return onExpire();
			if (!validSummary(kind, result)) throw Error();
			data = result;
		} catch {
			if (!signal.aborted) failed = true;
		}
	}
	$effect(() => {
		// Revalidate only the affected summary on history or notification changes.
		void preferences;
		void retry;
		if (kind === 'recent') void history;
		if (kind === 'unread') void links.revision;
		const request = new AbortController();
		void load(request.signal);
		return () => request.abort();
	});
	function openRecent(event: MouseEvent, screenId: string) {
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		event.preventDefault();
		void navigation.open({ screenId }, 'recent');
	}
</script>

<article data-work-card={kind} aria-labelledby={'card-' + kind} aria-busy={!data && !failed}>
	<h2 id={'card-' + kind}>{t.names[kind]}{#if data && 'total' in data}<strong>{data.total}</strong>{/if}</h2>
	{#if failed}
		<p role="alert">{t.failed}</p>
		<ActionButton data-work-retry onclick={() => retry++}>{c.retryList}</ActionButton>
	{:else if !data}
		<p role="status">{c.loading}</p>
	{:else if data.kind === 'today'}
		{#each data.items as item}
			<a href={'/schedule?occurrence=' + encodeURIComponent(item.occurrenceKey)}>
				<span>{item.title}</span>
				<small>{item.allDay ? t.allDay : dateTime(item.startsAt,data.date) + ' – ' + dateTime(item.endsAt,data.date)}
					{#if item.meeting} · {t.meeting}{/if}{#each item.rooms as room} · {room}{/each}</small>
			</a>
		{:else}<p>{t.empty.today}</p>{/each}
	{:else if data.kind === 'approvals'}
		{#each data.items as item}
			<a href={'/workflows?request=' + encodeURIComponent(item.requestKey)}>
				<span>{item.title}</span><small>{formatTimestamp(item.updatedAt,user)}</small>
			</a>
		{:else}<p>{t.empty.approvals}</p>{/each}
	{:else if data.kind === 'tickets'}
		{#each ([[t.overdue,data.overdue],[t.dueToday,data.today],[t.thisWeek,data.thisWeek]] as const) as [label,group]}
			<h3>{label}<strong>{group.total}</strong></h3>
			{#each group.items as item}
				<a href={'/projects/tickets?ticket=' + encodeURIComponent(item.code)}>
					<span>{item.code} · {item.title}</span><small>{formatDate(item.dueDate,user)}</small>
				</a>
			{/each}
		{/each}
	{:else if data.kind === 'assets'}
		{#if data.books}
			<a href="/books">
				<span>{t.books}</span><small>{t.overdue} {data.books.overdue} · {t.withinWeek} {data.books.upcoming}</small>
				{#each data.books.items as item}<small>{formatDate(item.dueDate,user)} · {item.copyCode} · {item.title}</small>{/each}
			</a>
		{/if}
		{#if data.contracts}
			<a href="/licenses">
				<span>{t.contracts}</span><small>{t.overdue} {data.contracts.overdue} · {t.withinMonth} {data.contracts.upcoming}</small>
				{#each data.contracts.items as item}<small>{formatDate(item.dueDate,user)} · {item.productName}</small>{/each}
			</a>
		{/if}
		{#if data.assignments}
			<a href="/it-assets"><span>{t.unassignedAssets} · {data.assignments.unassigned}</span></a>
		{/if}
	{:else if data.kind === 'recent'}
		{#each data.recent as id}
			{@const page = pages.find(entry => entry.id === id)}
			{#if page}<a href={page.href} onclick={event => openRecent(event,id)}><span>{page.label}</span></a>{/if}
		{:else}<p>{t.empty.recent}</p>{/each}
	{:else if data.kind === 'unread'}
		{#each data.items as item}
			<a href={item.href} onclick={event => links.open?.(event,user.id,item)}>
				<span>{item.title}</span><small>{formatTimestamp(item.createdAt,user)}</small>
			</a>
		{:else}<p>{t.empty.unread}</p>{/each}
	{/if}
</article>

<style>
	article{min-width:0;overflow-wrap:anywhere;padding:var(--sph-space-16px);background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-7px);box-shadow:var(--shadow)}
	h2,h3{display:flex;justify-content:space-between;align-items:center;gap:var(--sph-space-8px);font-weight:var(--sph-weight-600);margin:0}
	h2{font-size:var(--font-size-subsection);margin-bottom:var(--sph-space-8px)}
	h3{font-size:var(--font-size-body);padding-block:var(--sph-space-8px)}
	strong{font-variant-numeric:tabular-nums}
	p{margin:var(--sph-space-8px) 0;color:var(--text-secondary)}
	a{display:flex;flex-direction:column;justify-content:center;min-height:44px;box-sizing:border-box;padding-block:var(--sph-space-8px);text-decoration:none;color:var(--text)}
	a+a,h3{border-top:1px solid var(--border)}
	a span{text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--muted)}
	a:hover{background:var(--surface-hover)}
	a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
	small{font-size:var(--font-size-support);color:var(--text-secondary)}
</style>
