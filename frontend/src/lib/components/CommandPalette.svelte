<script lang="ts">
	import {goto, beforeNavigate} from '$app/navigation';
	import {tick, onDestroy} from 'svelte';
	import type {SessionUser} from '#lib/auth.js';
	import {openHit, sameViewer, searchGroups, viewerKey, type Group, type Target} from '#lib/global-search.js';
	import {localeMessages} from '#lib/locale-messages.js';
	import {localization} from '#lib/localization.js';
	import IconActionButton from './IconActionButton.svelte';
	import ControlButton from './ControlButton.svelte';
	import PaginationButton from './PaginationButton.svelte';
	import PaginationIcon from './PaginationIcon.svelte';
	import {destinations, matches} from './commandDestinations';

	let {user}: {user: SessionUser} = $props();
	const id = $props.id();
	let mounted = $state(false);
	let dialog = $state<HTMLDialogElement>();
	let input = $state<HTMLInputElement>();
	let trigger = $state<HTMLButtonElement>();
	let origin: HTMLElement | null = null;
	let query = $state('');
	let active = $state(0);
	let composing = false;
	let language = $derived($localization.displayLanguage);
	let text = $derived(localeMessages[language].navigation.palette);
	let common = $derived(localeMessages[language].common);
	let pages = $derived(destinations(user, language));
	let owner = $state('');
	let currentViewer = $derived(viewerKey(user));
	let scope = $state<Target | null>(null);
	let groups = $state.raw<Group[]>([]);
	let loading = $state(false);
	let error = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let request: AbortController | undefined;
	let commands = $derived(scope ? [] : matches(pages, query));
	let sections = $derived.by(() => {
		let start = commands.length;
		return groups.map(group => {
			const more = !scope && group.total > group.items.length;
			const section = {group, start, more};
			start += group.items.length + Number(more);
			return section;
		});
	});
	let count = $derived(sections.reduce((n, s) => n + s.group.items.length + Number(s.more), commands.length));
	let number = $derived(new Intl.NumberFormat(language));

	$effect(() => {
		if (mounted && owner !== currentViewer) close();
	});

	function cancelSearch() {
		clearTimeout(timer);
		request?.abort();
		request = undefined;
	}
	onDestroy(cancelSearch);

	function search(target: Target | null, offset = 0, delay = 0) {
		cancelSearch();
		active = 0;
		scope = target;
		groups = [];
		error = '';
		loading = false;
		void reveal();
		const keyword = query.trim();
		if (composing || !keyword || !owner) return;
		if (keyword.length > 500) { error = text.tooLong; return; }
		const viewer = owner;
		const viewerId = user.id;
		const controller = new AbortController();
		const {signal} = controller;
		request = controller;
		loading = true;
		timer = setTimeout(async () => {
			try {
				if (target && !await sameViewer(viewerId, signal, viewer)) {
					if (!signal.aborted) close();
					return;
				}
				const result = await searchGroups(keyword, target, offset, signal);
				if (signal.aborted || currentViewer !== viewer) return;
				if (result.status === 401) { close(); return; }
				if (result.status !== 200) throw new Error('Search unavailable');
				if (!await sameViewer(viewerId, signal, viewer)) {
					if (!signal.aborted) close();
					return;
				}
				if (signal.aborted || currentViewer !== viewer) return;
				groups = result.groups;
			} catch {
				if (!signal.aborted) { scope = null; error = text.failed; }
			} finally {
				if (!signal.aborted) loading = false;
			}
		}, delay);
	}

	function update(value: string) {
		query = value;
		search(value.trim() ? scope : null, 0, 250);
	}

	function changeView(target: Target | null, offset = 0) {
		input?.focus({preventScroll: true});
		search(target, offset);
	}

	async function open() {
		if (dialog?.open) { input?.focus(); return; }
		if (document.querySelector('dialog[open]:not([data-side-detail]), [aria-modal=true]:not([hidden])')) return;
		origin = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : trigger ?? null;
		query = '';
		active = 0;
		composing = false;
		owner = currentViewer;
		mounted = true;
		await tick();
		if (!mounted) return;
		dialog?.showModal();
		input?.focus();
		void reveal();
	}

	async function reveal() {
		await tick();
		if (dialog?.open) document.getElementById(id+'-'+active)?.scrollIntoView({block:'nearest'});
	}

	function close() {
		cancelSearch();
		owner = '';
		scope = null;
		groups = [];
		query = '';
		loading = false;
		error = '';
		mounted = false;
		if (!dialog?.open) return;
		dialog.close();
		(origin?.isConnected ? origin : trigger)?.focus({preventScroll:true});
		origin = null;
	}
	beforeNavigate(close);

	function choose(index: number) {
		if (composing || !owner || owner !== currentViewer) return;
		const entry = commands[index];
		if (entry) {
			close();
			void goto(entry.href, {state: entry.command ? {command:entry.command} : {}});
			return;
		}
		for (const {group, start, more} of sections) {
			const hit = group.items[index - start];
			if (hit) {
				const viewerId = user.id;
				close();
				void openHit(viewerId, group.target, hit);
				return;
			}
			if (more && index === start + group.items.length) return changeView(group.target);
		}
	}

	function keydown(event: KeyboardEvent) {
		if (event.isComposing || composing || event.keyCode === 229 || event.defaultPrevented) return;
		if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			open();
		} else if (dialog?.open && event.key === 'Escape') {
			event.preventDefault();
			close();
		} else if (dialog?.open && event.target === input) {
			if (event.key === 'Enter') {
				event.preventDefault();
				choose(active);
			} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				if (!count) return;
				active = (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
				void reveal();
			}
		}
	}
</script>

<svelte:window onkeydown={keydown} onpagehide={close}/>
<svelte:document onvisibilitychange={() => { if (document.hidden && mounted) close(); }}/>
<IconActionButton bind:element={trigger} class="command-trigger" aria-label={text.title} aria-haspopup="dialog"
	aria-keyshortcuts="Control+k Meta+k" title={text.title+' (Ctrl+K / ⌘K)'} onclick={open}>
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
</IconActionButton>
{#if mounted}
<dialog bind:this={dialog} class="command-palette" aria-label={text.title}
	oncancel={event=>{event.preventDefault();if(!composing)close();}}>
	<div class="search">
		{#if scope}
			<IconActionButton data-global-back aria-label={text.back} title={text.back} onclick={()=>changeView(null)}>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
			</IconActionButton>
		{/if}
		<input bind:this={input} value={query} type="text" role="combobox" autocomplete="off" spellcheck="false"
			aria-label={text.search} placeholder={text.search} aria-controls={id} aria-expanded="true"
			aria-autocomplete="list" aria-activedescendant={active < count ? id+'-'+active : undefined}
			oninput={event=>update(event.currentTarget.value)}
			oncompositionstart={()=>{composing=true;search(scope);}}
			oncompositionend={event=>{composing=false;update(event.currentTarget.value);}}/>
		<IconActionButton aria-label={common.close} onclick={close}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>
		</IconActionButton>
	</div>
	<div {id} role="listbox" aria-label={text.title} aria-busy={loading}>
		{#each commands as entry,index (entry.id)}
			<ControlButton role="option" id={id+'-'+index} aria-selected={index===active} tabindex={-1}
				data-command={entry.id} onclick={()=>choose(index)}>
				<span>{entry.label}</span><small>{entry.context}</small>
			</ControlButton>
		{/each}
		{#each sections as {group, start, more} (group.target)}
			<div role="group" data-global-group={group.target} aria-labelledby={id+'-'+group.target}>
				<div class="group-label" id={id+'-'+group.target}>
					<span>{text.targets[group.target]}</span><span>{number.format(group.total)}</span>
				</div>
				{#each group.items as item, i (item.id)}
					{@const index = start + i}
					<ControlButton role="option" id={id+'-'+index} aria-selected={index===active} tabindex={-1}
						data-global-target={group.target} data-global-id={item.id} onclick={()=>choose(index)}>
						<span class="record">{item.name}{#if item.subtitle}<small>{item.subtitle}</small>{/if}</span>
						<small>{item.code}</small>
					</ControlButton>
				{/each}
				{#if more}
					{@const index = start + group.items.length}
					<ControlButton role="option" id={id+'-'+index} aria-selected={index===active} tabindex={-1}
						data-global-more={group.target} onclick={()=>choose(index)}>
						<span class="more">{text.more}</span>
					</ControlButton>
				{/if}
			</div>
		{/each}
	</div>
	{#if error}<p role="alert">{error}</p>
	{:else if loading}<p role="status">{common.loading}</p>
	{:else if !count}<p role="status">{common.noMatches}</p>
	{:else if groups.length}
		<span class="sr-only" role="status">{groups.map(g => text.targets[g.target] + ' ' + number.format(g.total)).join(', ')}</span>
	{/if}
	{#if scope && groups[0] && (groups[0].offset || groups[0].total > groups[0].limit)}
		{@const group = groups[0]}
		<div class="paging">
			<PaginationButton data-global-prev aria-label={common.previousPage} disabled={!group.offset}
				onclick={()=>changeView(group.target, group.offset-group.limit)}><PaginationIcon direction="previous"/></PaginationButton>
			<span>{number.format(group.offset/group.limit + 1)} / {number.format(Math.ceil(group.total/group.limit))}</span>
			<PaginationButton data-global-next aria-label={common.nextPage} disabled={group.offset+group.limit>=group.total}
				onclick={()=>changeView(group.target, group.offset+group.limit)}><PaginationIcon direction="next"/></PaginationButton>
		</div>
	{/if}
</dialog>
{/if}

<style>
	:global(body:has(.command-palette[open])){overflow:hidden}
	.command-palette{position:fixed;inset:clamp(12px,12dvh,120px) 0 auto;margin:0 auto;width:min(36rem,calc(100vw - 24px));max-width:none;
		padding:0;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow)}
	.command-palette::backdrop{background:var(--sph-color-shadow-50)}
	.search{display:flex;align-items:center;gap:var(--sph-space-8px);padding:var(--sph-space-8px);border-bottom:1px solid var(--border)}
	input{flex:1;min-width:0;min-height:44px;padding:var(--sph-space-8px);background:var(--bg);color:var(--text);font:inherit;font-size:var(--font-size-body);border:1px solid var(--border);border-radius:var(--radius)}
	input::placeholder{color:var(--text-secondary)}
	input:focus{outline:2px solid var(--action-primary)}
	.command-palette[open]{display:flex;flex-direction:column;height:min(32rem,76dvh);max-height:none}
	[role=listbox]{overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
	[role=listbox]:not(:empty){padding:var(--sph-space-8px)}
	.command-palette :global([role=option]){display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px);width:100%;min-width:0;margin:0;min-height:44px;padding:var(--sph-space-8px) var(--sph-space-12px);font:inherit;font-size:var(--font-size-body);text-align:start;overflow-wrap:anywhere;background:none;color:inherit;border:0;border-radius:var(--radius);cursor:pointer}
	.command-palette :global([role=option]:hover),.command-palette :global([aria-selected=true]){background:var(--bg)}
	.command-palette :global([aria-selected=true]){box-shadow:inset 3px 0 var(--action-primary);font-weight:var(--sph-weight-600)}
	small{font-size:var(--font-size-support);color:var(--text-secondary);font-weight:var(--sph-weight-400);text-align:end;max-width:45%;min-width:0}
	.group-label,.paging{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-8px);padding:var(--sph-space-8px) var(--sph-space-12px);font-size:var(--font-size-support);color:var(--text-secondary)}
	.group-label{font-weight:var(--sph-weight-600)}
	[role=group]:not(:first-child),.paging{border-top:1px solid var(--border)}
	.record{display:grid;min-width:0;gap:var(--sph-space-4px)}
	.record small{text-align:start;max-width:none}
	.more{color:var(--action-primary-text);font-weight:var(--sph-weight-600)}
	.paging{justify-content:center;margin-top:auto}
	.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
	p{margin:var(--sph-space-16px);font-size:var(--font-size-body)}
	@media(max-width:760px),(any-pointer:coarse){:global(.app-header .command-trigger),.search :global(.app-icon-action),.paging :global(button.app-pagination-action){min-width:44px;min-height:44px}}
</style>
