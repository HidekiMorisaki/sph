<script lang="ts">
 import InfoIconButton from './InfoIconButton.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { calendarText, formatDate, formatMonthYear, localization, weekdayLabels } from '#lib/localization.js';
	import FormInput from '#lib/components/FormInput.svelte';

	let { label, field, value, showLabel = true, compact = false, above = false, required = false, disabled = false, error = '', open = false, mode = 'date', min = '', max = '', align = 'start', helpText = '', helpLabel = '', onToggle, onSelect }: {
		label: string; field: string; value: string; above?: boolean; required?: boolean; disabled?: boolean;
		error?: string; showLabel?: boolean; compact?: boolean; open?: boolean; mode?: 'date' | 'month' | 'year' | 'datetime'; min?: string; max?: string; align?: 'start' | 'end'; helpText?: string; helpLabel?: string; onToggle: () => void; onSelect: (value: string) => void;
	} = $props();

	const dateIso = (date: Date) => `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
	function calendarDate(year: number, month: number, day: number) {
		const date = new Date(0);
		date.setHours(0, 0, 0, 0);
		date.setFullYear(year, month, day);
		return date;
	}
	let year = $state(untrack(() => Number(value.slice(0, 4)) || new Date().getFullYear()));
	let month = $state(untrack(() => /^[0-9]{4}-(0[1-9]|1[0-2])(?:-|$)/.test(value) ? Number(value.slice(5, 7)) - 1 : new Date().getMonth()));
	let choosingYear = $state(untrack(() => mode === 'year' && open));
	let choosingMonth = $state(false);
	let yearReturnView = $state<'month' | 'date'>('date');
	let yearPage = $state(untrack(() => Math.floor(year / 12) * 12));
	let draftDate = $state(untrack(() => value.slice(0, 10)));
	let draftTime = $state(untrack(() => value.slice(11, 16) || '00:00'));
	let yearOptions = $derived(Array.from({ length: 12 }, (_, index) => yearPage + index));
	let trigger: HTMLButtonElement;
	let panel = $state<HTMLDivElement>();
	let panelStyle = $state('position:fixed;top:0;left:0;right:auto;bottom:auto;width:min(280px,calc(100vw - 16px));margin:0;visibility:hidden');
	let root = $state<HTMLDivElement>();
	let helpOpen = $state(false);
	let helpRoot = $state<HTMLSpanElement>();
	let helpTrigger = $state<HTMLButtonElement>();
	function toggleHelp() {
		if (open) onToggle();
		helpOpen = !helpOpen;
	}
	let placeholder = $derived(mode === 'year' ? 'yyyy' : mode === 'month' ? 'yyyy-mm' : mode === 'datetime' ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd');
	let months = $derived.by(() => Array.from({ length: 12 }, (_, index) => ({
		iso: `${String(year).padStart(4, '0')}-${String(index + 1).padStart(2, '0')}`,
		label: new Intl.DateTimeFormat($localization.displayLanguage, { month: 'short' }).format(new Date(2000, index, 1)),
		fullLabel: formatMonthYear(year, index, $localization)
	})));
	let weekdays = $derived(weekdayLabels('compact', $localization));
	let monthYear = $derived(formatMonthYear(year, month, $localization));
	let text = $derived(calendarText($localization));
	let days = $derived.by(() => {
		const start = calendarDate(year, month, 1 - calendarDate(year, month, 1).getDay());
		return Array.from({ length: 42 }, (_, index) => {
			const date = new Date(start);
			date.setDate(start.getDate() + index);
			return { day: date.getDate(), iso: dateIso(date), inMonth: date.getMonth() === month };
		});
	});
	function positionPanel() {
		if (!panel || !trigger) return;
		const rect = trigger.getBoundingClientRect();
		const edge = 8;
		const gap = 6;
		const width = Math.min(280, window.innerWidth - edge * 2);
		const height = panel.offsetHeight;
		const spaceBelow = window.innerHeight - edge - rect.bottom;
		const spaceAbove = rect.top - edge;
		const openAbove = (above && spaceAbove >= height) || (spaceBelow < height && spaceAbove > spaceBelow);
		const top = openAbove ? rect.top - gap - height : rect.bottom + gap;
		const left = align === 'end' ? rect.right - width : rect.left;
		panelStyle = `position:fixed;top:${Math.max(edge, Math.min(top, window.innerHeight - edge - height))}px;left:${Math.max(edge, Math.min(left, window.innerWidth - edge - width))}px;right:auto;bottom:auto;width:${width}px;margin:0;visibility:visible`;
	}

	function toggle() {
		const opening = !open;
		if (!open) {
			const date = value ? new Date(`${mode === 'datetime' ? value.slice(0, 10) : value}${mode === 'year' ? '-01-01' : mode === 'month' ? '-01' : ''}T00:00:00`) : new Date();
			draftDate = value.slice(0, 10);
			draftTime = value.slice(11, 16) || '00:00';
			year = date.getFullYear();
			month = date.getMonth();
			yearPage = Math.floor(year / 12) * 12;
			choosingYear = mode === 'year';
			choosingMonth = false;
		}
		onToggle();
		if (opening) void tick().then(() => { panel?.showPopover(); positionPanel(); panel?.querySelector<HTMLButtonElement>('button[aria-pressed="true"], .year-title')?.focus(); });
	}
	function moveMonth(offset: number) {
		const date = calendarDate(year, month + offset, 1);
		year = date.getFullYear();
		month = date.getMonth();
	}
	function showYears() {
		yearPage = Math.floor(year / 12) * 12;
		yearReturnView = mode === 'month' || choosingMonth ? 'month' : 'date';
		choosingYear = true;
		void tick().then(() => panel?.querySelector<HTMLButtonElement>(`.year-grid button[aria-current="date"]`)?.focus());
	}
	function moveYearPage(offset: number) {
		yearPage = Math.max(0, Math.min(9996, yearPage + offset * 12));
	}
	function selectYear(selected: number) {
		if (mode === 'year') { selectDate(String(selected)); return; }
		year = selected;
		choosingYear = false;
		choosingMonth = true;
		void tick().then(() => panel?.querySelector<HTMLButtonElement>('.month-grid button:not(:disabled)')?.focus());
	}
	function selectMonth(selected: string) {
		if (mode === 'month') { selectDate(selected); return; }
		if (!monthAllowed(selected)) return;
		month = Number(selected.slice(5, 7)) - 1;
		choosingMonth = false;
		void tick().then(() => panel?.querySelector<HTMLButtonElement>('.year-title')?.focus());
	}
	function monthAllowed(selected: string) {
		return (!min || selected >= min.slice(0, 7)) && (!max || selected <= max.slice(0, 7));
	}
	function allowed(selected: string) {
		return (!min || selected >= (mode === 'datetime' ? min.slice(0, 10) : min)) && (!max || selected <= (mode === 'datetime' ? max.slice(0, 10) : max));
	}
	function setTime(value: string) { draftTime = value; }
	function dateTimeAllowed() {
		const selected = `${draftDate}T${draftTime}`;
		return /^\d{4}-\d{2}-\d{2}$/.test(draftDate) && /^\d{2}:\d{2}$/.test(draftTime) && (!min || selected >= min) && (!max || selected <= max);
	}
	function commitDateTime() {
		if (!dateTimeAllowed()) return;
		onSelect(`${draftDate}T${draftTime}`);
		void tick().then(() => trigger?.focus());
	}
	function selectDate(selected: string) {
		if (selected && !allowed(selected)) return;
		if (mode === 'datetime' && selected) { draftDate = selected; return; }
		onSelect(selected);
		void tick().then(() => trigger?.focus());
	}
	function localizedDateLabel(iso: string) {
		return formatDate(iso, $localization, 'long');
	}
	onMount(() => {
		const closeOutside = (event: PointerEvent) => {
			if (helpOpen && event.target instanceof Node && !helpRoot?.contains(event.target)) helpOpen = false;
			if (open && event.target instanceof Node && !root?.contains(event.target)) onToggle();
		};
		const closeHelpOnFocus = (event: FocusEvent) => {
			if (helpOpen && event.target instanceof Node && !helpRoot?.contains(event.target)) helpOpen = false;
		};
		const closeEscape = (event: KeyboardEvent) => {
			if (helpOpen && !event.defaultPrevented && event.key === 'Escape') {
				event.preventDefault();
				helpOpen = false;
				helpTrigger?.focus();
				return;
			}
			if (!open || event.defaultPrevented || event.key !== 'Escape') return;
			event.preventDefault();
			onToggle();
			void tick().then(() => trigger?.focus());
		};
		document.addEventListener('pointerdown', closeOutside);
		document.addEventListener('focusin', closeHelpOnFocus);
		document.addEventListener('keydown', closeEscape);
		return () => {
			document.removeEventListener('pointerdown', closeOutside);
			document.removeEventListener('focusin', closeHelpOnFocus);
			document.removeEventListener('keydown', closeEscape);
		};
	});
	$effect(() => {
		if (!open) return;
		const reposition = () => positionPanel();
		window.addEventListener('resize', reposition);
		window.addEventListener('scroll', reposition, true);
		return () => {
			window.removeEventListener('resize', reposition);
			window.removeEventListener('scroll', reposition, true);
		};
	});
</script>

<div bind:this={root} class="custom-date" class:compact={compact} class:datetime={mode === 'datetime'} class:above class:align-end={align === 'end'} data-field={field} role="group" aria-label={label}>
	<span class="date-label" class:visually-hidden={!showLabel}>{label}{#if required} <span class="required" aria-hidden="true">*</span>{/if}{#if helpText}
		<span bind:this={helpRoot} class="date-help">
			<InfoIconButton bind:element={helpTrigger} class="help-trigger" label={helpLabel || label} aria-expanded={helpOpen} aria-controls={`${field}-help`} aria-describedby={helpOpen ? `${field}-help` : undefined} onclick={toggleHelp}/>
			{#if helpOpen}<span id={`${field}-help`} class="help-panel" role="note" aria-label={helpLabel || label}>{helpText}</span>{/if}
		</span>
	{/if}</span>
	<button bind:this={trigger} class="date-trigger" class:invalid={Boolean(error)} type="button" {disabled} role="combobox" aria-label={`${label}${required ? ` (${text.required})` : ''}: ${value || placeholder}`} aria-invalid={Boolean(error)} aria-describedby={error ? `${field}-error` : undefined} aria-controls={`${field}-calendar`} aria-haspopup="dialog" aria-expanded={open} onclick={toggle}>
		<span class:placeholder={!value}>{value ? value.replace('T', ' ') : placeholder}</span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M8 3v4M16 3v4M3.5 10h17" /></svg>
	</button>
	{#if open}
		<div bind:this={panel} id={`${field}-calendar`} class="calendar-panel" popover="manual" style={panelStyle} role="dialog" aria-label={`${label} ${text.calendar}`}>
			{#if choosingYear}
				<div class="year-head"><button type="button" aria-label={text.previousYears} disabled={yearPage <= 0} onclick={() => moveYearPage(-1)}>‹</button><strong>{yearPage}–{Math.min(yearPage + 11, 9999)}</strong><button type="button" aria-label={text.nextYears} disabled={yearPage + 12 > 9999} onclick={() => moveYearPage(1)}>›</button></div>
				<div class="year-grid">{#each yearOptions as option (option)}<button type="button" disabled={option < 1 || option > 9999 || (mode === 'year' && !allowed(String(option)))} class:selected={option === year} aria-current={option === year ? 'date' : undefined} onclick={() => selectYear(option)}>{option}</button>{/each}</div>
				{#if mode !== 'year'}<button class="back-month" type="button" onclick={() => { choosingYear = false; choosingMonth = yearReturnView === 'month'; }}>{text.backToCalendar}</button>{/if}
			{:else if mode === 'month' || choosingMonth}
				<div class="year-head"><button type="button" aria-label={text.previousYear} disabled={year <= 1} onclick={() => year -= 1}>‹</button><button class="year-title" type="button" aria-label={text.chooseYearLabel(year)} onclick={showYears}>{year}</button><button type="button" aria-label={text.nextYear} disabled={year >= 9999} onclick={() => year += 1}>›</button></div>
				<div class="year-grid month-grid">{#each months as option (option.iso)}<button type="button" disabled={mode === 'month' ? !allowed(option.iso) : !monthAllowed(option.iso)} class:selected={option.iso === value.slice(0, 7)} aria-label={option.fullLabel} aria-pressed={option.iso === value.slice(0, 7)} onclick={() => selectMonth(option.iso)}>{option.label}</button>{/each}</div>
				{#if mode === 'month'}<div class="calendar-actions">{#if !required}<button type="button" onclick={() => selectDate('')}>{text.clear}</button>{/if}<button type="button" disabled={!allowed(dateIso(new Date()).slice(0, 7))} onclick={() => selectDate(dateIso(new Date()).slice(0, 7))}>{text.today}</button></div>{/if}
			{:else}
				<div class="calendar-head"><button type="button" aria-label={text.previousYear} onclick={() => year -= 1}>«</button><button type="button" aria-label={text.previousMonth} onclick={() => moveMonth(-1)}>‹</button><button class="year-title" type="button" aria-label={text.chooseYearLabel(year)} onclick={showYears}>{monthYear}</button><button type="button" aria-label={text.nextMonth} onclick={() => moveMonth(1)}>›</button><button type="button" aria-label={text.nextYear} onclick={() => year += 1}>»</button></div>
				<div class="weekdays">{#each weekdays as day}<span>{day}</span>{/each}</div>
				<div class="calendar-grid">{#each days as date (date.iso)}<button type="button" disabled={!allowed(date.iso)} class:outside={!date.inMonth} class:today={date.iso === dateIso(new Date())} class:selected={date.iso === (mode === 'datetime' ? draftDate : value)} aria-label={localizedDateLabel(date.iso)} aria-pressed={date.iso === (mode === 'datetime' ? draftDate : value)} onclick={() => selectDate(date.iso)}>{date.day}</button>{/each}</div>
				{#if mode === 'datetime'}<div class="datetime-controls"><FormInput label={text.time} field={`${field}-time`} type="time" value={draftTime} step="60" onValueChange={setTime}/><button type="button" class="datetime-apply" disabled={!dateTimeAllowed()} onclick={commitDateTime}>{text.apply}</button></div>{/if}
				<div class="calendar-actions">{#if !required}<button type="button" onclick={() => selectDate('')}>{text.clear}</button>{/if}<button type="button" disabled={!allowed(dateIso(new Date()))} onclick={() => selectDate(dateIso(new Date()))}>{text.today}</button></div>
			{/if}
		</div>
	{/if}
	{#if error}<span id={`${field}-error`} class="field-error" role="alert">{error}</span>{/if}
</div>

<style>
	@media(max-width:700px),(min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.datetime .date-trigger{height:auto;min-height:36px;padding-block:var(--sph-space-6px)}.compact .date-trigger{padding:0 var(--sph-space-6px)}.compact .date-trigger svg{width:14px;height:14px;margin-left:var(--sph-space-4px)}.datetime .date-trigger>span{white-space:normal;line-height:var(--sph-leading-1-15);overflow-wrap:normal}}
	.custom-date>.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}.date-trigger>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.date-trigger svg{flex:none;margin-left:var(--sph-space-8px)}.datetime-controls{display:flex;align-items:flex-end;gap:var(--sph-space-12px);margin-top:var(--sph-space-10px)}.datetime-controls :global(.form-input-field){flex:1}.datetime-apply{height:36px;padding:0 var(--sph-space-12px);background:var(--action-primary-background);color:var(--action-primary-text);border:1px solid var(--action-primary-button-border);border-radius:var(--sph-radius-4px);font:inherit}
	.date-help{display:inline-flex;vertical-align:middle;margin-left:var(--sph-space-5px)}
	.help-panel{position:absolute;top:24px;left:0;z-index:30;box-sizing:border-box;display:block;width:min(320px,calc(100vw - 80px));padding:var(--sph-space-12px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--shadow);font-size:var(--font-size-support);font-weight:var(--sph-weight-400);line-height:var(--sph-leading-1-6);overflow-wrap:anywhere}
	.align-end .help-panel{left:auto;right:0}
	@media(max-width:700px),(min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.help-panel{top:48px}}
	.align-end .calendar-panel{left:auto;right:0}.year-head .year-title{color:var(--text)!important;font-size:var(--font-size-support);font-weight:var(--sph-weight-600)}.calendar-panel button:disabled{opacity:.4;cursor:not-allowed}.calendar-panel button:disabled:hover{background:transparent!important;border-color:transparent}.month-grid button{height:36px}
	.custom-date{position:relative;display:block;min-width:0;color:var(--text);font-size:var(--font-size-support);font-weight:var(--sph-weight-500)}.custom-date>span{display:block;margin-bottom:var(--sph-space-6px)}.required{margin-left:var(--sph-space-2px);color:var(--danger)}
	.date-trigger{display:flex;align-items:center;justify-content:space-between;width:100%;height:36px;margin:0;padding:0 var(--sph-space-12px);background:var(--surface)!important;color:var(--text)!important;border:1px solid var(--border);border-radius:var(--sph-radius-4px);text-align:left;font-size:var(--font-size-body);font-weight:var(--sph-weight-400);transition:border-color 150ms,box-shadow 150ms}.date-trigger .placeholder{color:var(--search-placeholder, var(--sph-color-placeholder-light))}:global(html[data-theme='dark']) .date-trigger .placeholder{color:var(--search-placeholder, var(--sph-color-placeholder-dark))}.date-trigger svg{width:17px;height:17px;fill:none;stroke:var(--muted);stroke-width:1.5}.date-trigger:hover:not(:focus){border-color:var(--muted)}.date-trigger:focus-visible,.date-trigger[aria-expanded='true']{border-color:var(--sph-color-accent);box-shadow:var(--sph-shadow-focus);outline:none}.date-trigger:disabled{cursor:not-allowed;opacity:.7}.date-trigger.invalid{border-color:var(--danger)!important}
	.calendar-panel{position:fixed;box-sizing:border-box;max-height:calc(100dvh - 16px);overflow-y:auto;padding:var(--sph-space-12px);background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--sph-shadow-calendar)}
	.calendar-head,.year-head{display:grid;grid-template-columns:30px 30px 1fr 30px 30px;align-items:center;margin-bottom:var(--sph-space-8px)}.year-head{grid-template-columns:30px 1fr 30px}.year-head strong{text-align:center;font-size:var(--font-size-support)}.calendar-head button,.year-head button,.calendar-actions button,.back-month{margin:0;padding:0;background:transparent!important;color:var(--muted)!important}.calendar-head button,.year-head button{height:30px;font-size:var(--sph-type-20px)}.calendar-head .year-title{color:var(--text)!important;font-size:var(--font-size-support);font-weight:var(--sph-weight-600);white-space:nowrap}.calendar-head button:hover,.year-head button:hover,.calendar-actions button:hover,.back-month:hover{background:var(--surface-hover,var(--surface-secondary))!important;color:var(--text)!important}
	.weekdays,.calendar-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:var(--sph-space-3px)}.weekdays span{padding:var(--sph-space-5px) 0;color:var(--muted);font-size:var(--font-size-support);font-weight:var(--sph-weight-600);text-align:center}.calendar-grid button,.year-grid button{height:31px;margin:0;padding:0;background:transparent!important;color:var(--text)!important;border:1px solid transparent;border-radius:var(--sph-radius-4px);font-size:var(--font-size-body)}.calendar-grid button:hover,.year-grid button:hover{background:var(--surface-hover,var(--surface-secondary))!important;border-color:var(--border)}.calendar-grid button.outside{color:var(--muted)!important;opacity:.55}.calendar-grid button.today{border-color:var(--sph-color-accent)}.calendar-grid button.selected,.year-grid button.selected{background:var(--sph-color-accent)!important;color:var(--sph-color-on-emphasis)!important;border-color:var(--sph-color-accent)}.year-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--sph-space-6px)}.back-month{width:100%;margin-top:var(--sph-space-10px);padding:var(--sph-space-7px)!important;font-size:var(--font-size-support)}.calendar-actions{display:flex;justify-content:space-between;margin-top:var(--sph-space-10px);padding-top:var(--sph-space-9px);border-top:1px solid var(--border)}.calendar-actions button{font-size:var(--font-size-body)}.calendar-panel button:focus-visible{outline:2px solid var(--sph-color-accent);outline-offset:2px}.field-error{display:block;color:var(--danger);font-size:var(--font-size-support);line-height:var(--sph-leading-1-6)}
.datetime-apply:hover:not(:disabled){background:var(--action-primary-background-hover)}
</style>
