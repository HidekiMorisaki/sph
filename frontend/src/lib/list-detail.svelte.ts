import { onMount } from 'svelte';

/** A view choice belongs to this list instance. A narrow window temporarily overrides it. */
export class ListDetail {
	preferred = $state(false);
	wide = $state(false);
	side = $derived(this.preferred && this.wide);

	constructor() {
		onMount(() => {
			const query = matchMedia('(min-width: 1200px) and (min-height: 540px)');
			const update = () => { this.wide = query.matches; };
			update();
			query.addEventListener('change', update);
			return () => query.removeEventListener('change', update);
		});
	}
}
