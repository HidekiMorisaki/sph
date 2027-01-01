import { getContext, setContext } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { SessionUser } from '#lib/auth.js';
import type { DisplayLanguage } from '#lib/localization.js';
import type { SearchTarget } from '#lib/search.js';
import { viewerSignature } from '#lib/list-preferences.svelte.js';
import { destinations } from '#lib/components/commandDestinations.js';
import { breadcrumbsForPath } from '#lib/components/sidebarNavigation.js';
import { localeMessages } from '#lib/locale-messages.js';

export type MemberView = 'members' | 'candidates';
export type Favorite = {
	screenId: string;
	projectId?: number;
	view?: string;
	filterId?: number;
	memberView?: MemberView;
};
type Item = Favorite & { filterName?: string; projectCode?: string };
type Snapshot = {
	employeeId: number; schemaVersion: 1; revision: number; historyGeneration: number;
	recent: string[]; favorites: Item[];
};
type Selection = { signal: AbortSignal; owner: number; path: string; ref: Favorite; target: SearchTarget };
type Entry = { ref: Favorite; label: string; context: string; href: string };
const filters: Record<string, SearchTarget> = {
	employees: 'employees', itAssets: 'assets', books: 'books', workflows: 'workflows',
	teams: 'teams', skills: 'skills', clients: 'clients', engagements: 'engagements',
	projects: 'projects', projectTickets: 'projectTickets', projectTicketPanel: 'projectTickets',
	projectGantt: 'projectTickets'
};
const ticketScreens: Record<string,string> = {
	tickets: 'projectTickets', 'ticket-panel': 'projectTicketPanel', gantt: 'projectGantt'
};
function historyScreen(ref: Favorite) {
	return ref.screenId === 'project' ? ticketScreens[ref.view!] ?? 'projects' : ref.screenId;
}
function target(ref: Favorite) {
	if (ref.screenId !== 'project') return filters[ref.screenId];
	if (ref.view === 'members') return 'projectMembers';
	return ticketScreens[ref.view!] ? 'projectTickets' : undefined;
}
export function favoriteKey(ref: Favorite) {
	return [ref.screenId, ref.projectId, ref.view, ref.filterId, ref.memberView].join('/');
}

const endpoint = '/v1/personal-settings/favorites';
const context = Symbol('personal navigation');
export function provideNavigation(language: () => DisplayLanguage) {
	return setContext(context, new PersonalNavigation(language));
}
export function personalNavigation() {
	return getContext<PersonalNavigation>(context);
}

class PersonalNavigation {
	constructor(private language: () => DisplayLanguage) {}
	private viewer = $state.raw<SessionUser | null>(null);
	private snapshot = $state.raw<Snapshot>();
	private project = $state.raw<{path:string; id:number}>();
	private selection = $state.raw<Selection>();
	private readyList = $state('');
	private completedPath = $state('');
	private visited = '';
	private session = new AbortController();
	private queue = Promise.resolve();
	private reads = 0;
	private choosing = 0;
	loading = $state(false);
	updating = $state(false);
	issue = $state<'failed' | 'conflict' | 'unavailable'>();
	get text() { return localeMessages[this.language()].navigation.shortcuts; }
	private pages = $derived.by(() => this.viewer ? destinations(this.viewer,this.language()).filter(item => !item.command) : []);
	current = $derived.by((): Favorite | undefined => {
		if (!this.viewer || page.error || page.status !== 200) return;
		const path = page.url.pathname;
		if (this.project?.path === path) {
			return {screenId:'project', projectId:this.project.id, view:path.split('/')[3]};
		}
		const screen = this.pages.find(item => item.href === path);
		return screen && {screenId:screen.id};
	});

	private entry(item: Item): Entry[] {
		const {filterName, projectCode, ...ref} = item;
		const destination = this.pages.find(row => row.id === ref.screenId);
		if (ref.screenId === 'project' && projectCode && ref.view) {
			const href = '/projects/' + encodeURIComponent(projectCode) + '/' + ref.view;
			const tab = ref.memberView === 'candidates' ? this.text.candidates :
				breadcrumbsForPath(href,'',this.language()).at(-1)?.label;
			return [{ref, href, label:filterName ?? tab!, context:[projectCode, filterName && tab].filter(Boolean).join(' · ')}];
		}
		if (!destination) return [];
		return [{ref, href:destination.href, label:filterName ?? destination.label, context:filterName ? destination.label : ''}];
	}
	favorites = $derived(this.snapshot?.favorites.flatMap(item => this.entry(item)) ?? []);
	recent = $derived(this.snapshot?.recent.flatMap(screenId => this.entry({screenId})) ?? []);
	get available() { return !!this.snapshot; }
	includes(ref: Favorite) {
		return this.snapshot?.favorites.some(item => favoriteKey(item) === favoriteKey(ref)) ?? false;
	}

	setViewer(user: SessionUser | null) {
		if (user && this.viewer && viewerSignature(user) === viewerSignature(this.viewer)) {
			this.viewer = user;
			return;
		}
		this.session.abort();
		this.session = new AbortController();
		this.queue = Promise.resolve();
		this.viewer = user;
		this.snapshot = undefined;
		this.selection = undefined;
		this.visited = '';
		this.choosing++;
		this.loading = this.updating = false;
		this.issue = undefined;
		if (user) void this.refresh();
	}

	// Only completed routes are eligible. Lists and project tabs report their
	// own successful render after the route's asynchronous data is available.
	arrived(path: string, changed: boolean) {
		this.completedPath = page.error ? '' : path;
		if (page.error || this.selection?.path !== path) this.selection = undefined;
		if (!changed) return;
		this.choosing++;
		this.visited = '';
		this.issue = undefined;
		if (this.readyList !== path) this.readyList = '';
		if (this.project?.path !== path) this.project = undefined;
	}
	projectReady(path: string, id: number) {
		if (page.url.pathname === path) this.project = {path,id};
	}
	listReady(path: string) { this.readyList = path; }
	recordVisit() {
		const ref = this.current;
		const path = page.url.pathname;
		const snapshot = this.snapshot;
		if (!ref || !snapshot || this.completedPath !== path || this.visited === path || (target(ref) && this.readyList !== path)) return;
		this.visited = path;
		void this.change({op:'visit',historyGeneration:snapshot.historyGeneration,screenId:historyScreen(ref)});
	}

	// Serialize reads and writes for this viewer. A session change invalidates
	// both in-flight requests and queued actions, including filter selections.
	private enqueue(action: (signal: AbortSignal, owner: number) => Promise<void>) {
		const signal = this.session.signal;
		const owner = this.viewer?.id;
		this.queue = this.queue.then(async () => {
			if (!owner || signal.aborted) return;
			try { await action(signal,owner); }
			catch {
				if (signal.aborted) return;
				this.snapshot = undefined;
				this.selection = undefined;
				this.issue = 'failed';
			}
		});
		return this.queue;
	}
	private async read(signal: AbortSignal, owner: number) {
		const response = await fetch(endpoint,{signal, cache:'no-store'});
		if (!response.ok) throw Error();
		const data = (await response.json()).data as Snapshot;
		if (data.employeeId !== owner || data.schemaVersion !== 1 || signal.aborted) throw Error();
		this.snapshot = data;
	}
	async refresh() {
		const request = ++this.reads;
		this.loading = true;
		this.issue = undefined;
		await this.enqueue((signal,owner) => this.read(signal,owner));
		if (request === this.reads) this.loading = false;
	}
	private async change(body: {op:'add'|'remove'; favorite: Favorite; revision:number} |
		{op:'visit'|'clear'; historyGeneration:number; screenId?:string}) {
		const signalAtStart = this.session.signal;
		if (body.op !== 'visit') {
			this.updating = true;
			this.issue = undefined;
		}
		await this.enqueue(async (signal,owner) => {
			const response = await fetch(endpoint,{method:'PATCH',signal,cache:'no-store',
				headers:{'content-type':'application/json','x-settings-owner':String(owner)},body:JSON.stringify(body)});
			if (!response.ok) {
				if (signal.aborted) return;
				this.snapshot = undefined;
				this.selection = undefined;
				if (![409,404,403].includes(response.status)) throw Error();
				await this.read(signal,owner);
				if (body.op !== 'visit') this.issue = response.status === 409 ? 'conflict' : 'unavailable';
				return;
			}
			const data = (await response.json()).data as Omit<Snapshot,'favorites'>;
			if (data.employeeId !== owner || data.schemaVersion !== 1 || signal.aborted) throw Error();
			if (this.snapshot && this.snapshot.revision === data.revision && (body.op === 'visit' || body.op === 'clear')) {
				this.snapshot = {...this.snapshot,...data};
			} else await this.read(signal,owner);
		});
		if (body.op !== 'visit' && !signalAtStart.aborted) this.updating = false;
	}
	toggle(ref: Favorite, remove: boolean) {
		if (!this.snapshot || this.updating || this.loading) return;
		return this.change({op:remove?'remove':'add',favorite:ref,revision:this.snapshot.revision});
	}
	clear() {
		if (!this.snapshot || this.updating || this.loading || !confirm(this.text.confirm)) return;
		this.visited = page.url.pathname;
		return this.change({op:'clear',historyGeneration:this.snapshot.historyGeneration});
	}
	async open(ref: Favorite, menu: 'favorites'|'recent') {
		const choice = ++this.choosing;
		await this.refresh();
		if (choice !== this.choosing || !this.snapshot) return false;
		const entry = this[menu].find(item => favoriteKey(item.ref) === favoriteKey(ref));
		if (!entry) {
			this.issue = 'unavailable';
			return false;
		}
		const kind = target(ref);
		this.selection = ref.filterId && kind ? {signal:this.session.signal,owner:this.snapshot.employeeId,path:entry.href,ref,target:kind} : undefined;
		try {
			if (page.url.pathname !== entry.href || page.url.search || page.url.hash) await goto(entry.href);
			return page.url.pathname === entry.href && !page.error;
		} catch {
			if (this.selection?.ref === ref) this.selection = undefined;
			return false;
		}
	}
	takeFilter(owner: number | null, kind: SearchTarget, projectId?: number) {
		const item = this.selection;
		if (!item || item.owner !== owner || item.path !== page.url.pathname || item.target !== kind ||
			item.ref.projectId !== projectId) return;
		this.selection = undefined;
		return item;
	}
	valid(item: Selection) {
		return !item.signal.aborted && this.viewer?.id === item.owner && page.url.pathname === item.path && this.includes(item.ref);
	}
}
