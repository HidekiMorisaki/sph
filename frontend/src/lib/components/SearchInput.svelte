<script lang="ts">
	import { localization } from '#lib/localization.js';
	import { localeMessages } from '#lib/locale-messages.js';

	let commonText = $derived(localeMessages[$localization.displayLanguage].common);
	let {
		label,
		value = '',
		placeholder,
		disabled = false,
		onValueChange
	}: {
		label: string;
		value?: string;
		placeholder?: string;
		disabled?: boolean;
		onValueChange: (value: string) => void;
	} = $props();
</script>

<label class="search-box">
	<span class="sr-only">{label}</span>
	<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5" /></svg>
	<input type="search" {value} placeholder={placeholder ?? commonText.search} {disabled} oninput={(event) => onValueChange(event.currentTarget.value)} />
</label>

<style>
	.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
	.search-box{position:relative;display:flex;align-items:center;width:220px}
	.search-box svg{position:absolute;top:50%;left:9px;width:14px;height:14px;color:var(--muted);pointer-events:none;transform:translateY(-50%)}
	.search-box input{width:100%;height:32px;padding:0 var(--sph-space-10px) 0 var(--sph-space-32px);background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:var(--sph-radius-4px);font-size:var(--font-size-body);outline:none}
	.search-box input:focus{border-color:var(--sph-color-accent);box-shadow:var(--sph-shadow-focus)}
	.search-box input::placeholder{color:var(--search-placeholder, var(--sph-color-placeholder-light))}
	:global(html[data-theme='dark']) .search-box input::placeholder{color:var(--search-placeholder, var(--sph-color-placeholder-dark))}
	.search-box input:disabled{cursor:not-allowed;opacity:.7}
	@media(max-width:700px){.search-box{width:100%}}
	@media (any-pointer:coarse){
		.search-box input{min-height:44px}
	}
</style>
