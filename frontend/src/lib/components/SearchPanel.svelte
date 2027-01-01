<script lang="ts">
 import ControlButton from '#lib/components/ControlButton.svelte';
 import ActionButton from '#lib/components/ActionButton.svelte';
 import IconActionButton from '#lib/components/IconActionButton.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import TextActionButton from '#lib/components/TextActionButton.svelte';
	import { COMPACT_CONTENT_QUERY } from '#lib/responsive-layout.js';
 import { page } from '$app/state';
 import FavoriteButton from './FavoriteButton.svelte';
 import { personalNavigation, type MemberView } from '#lib/navigation-preferences.svelte.js';
 import { onMount, tick, untrack, type Snippet } from 'svelte';
 import { beforeNavigate } from '$app/navigation';
 import { listSnapshot } from '#lib/list-return.js';
 import { localization } from '#lib/localization.js';
 import { localeMessages, formatLocaleTemplate } from '#lib/locale-messages.js';
 import { emptyGroup, ruleCount, summarizeSearch, searchMessages, type SearchState, type SearchTarget, type SearchContext, type SearchGroup, type SavedFilter, type SearchDefinition } from '#lib/search.js';
 import SearchFields from './SearchFields.svelte';
 import { searchConfigurations, type SearchConfiguration } from '#lib/search-configurations.js';
 import SearchInput from './SearchInput.svelte';
 import FormInput from './FormInput.svelte';
 import SearchSelect from './SearchSelect.svelte';
 import ModalBackdrop from './ModalBackdrop.svelte';
	import ModalMove from '#lib/components/ModalMove.svelte';
 import StatusNotice from './StatusNotice.svelte';
 import DetailActionButtons from './DetailActionButtons.svelte';
 import { searchInputExample } from '#lib/search-input-examples.js';
 import '#lib/styles/search-form.css';
 import { normalizeSharedOptions } from '#lib/shared-search-options.js';
 let {target,projectId,memberView,onMemberView,storageNamespace=target,searchState=$bindable(),draftOptions={},onRestoreOptions,filters,parentTabs,panelId,panelLabelledBy,userId=null,restoreSelectedFilter=true,configuration=searchConfigurations[target],onDefinitions}:{target:SearchTarget;projectId?:number;memberView?:MemberView;onMemberView?:(view:MemberView)=>boolean;storageNamespace?:string;searchState:SearchState;draftOptions?:Record<string,string|boolean>;onRestoreOptions:(options:Record<string,string|boolean>)=>void;filters?:Snippet<[SearchGroup,(value:SearchGroup)=>void]>;parentTabs?:Snippet;panelId?:string;panelLabelledBy?:string;userId?:number|null;restoreSelectedFilter?:boolean;configuration?:SearchConfiguration;onDefinitions?:(contexts:SearchContext[])=>void}=$props();
 const id=$props.id();
 let t=$derived(searchMessages[$localization.displayLanguage]);
 let nameExample=$derived(searchInputExample({code:configuration.filterNameExample,type:'string'},$localization.displayLanguage));
 let contexts=$state<SearchContext[]>([]);
 let keyword=$state('');let conditions=$state<SearchGroup>(emptyGroup());
 type SearchTab='simple'|'advanced'|'saved';
 const tabs:SearchTab[]=['simple','advanced','saved'];
 let activeTab=$state<SearchTab>('simple');
 let collapsed=$state(false);
 let compactMode=$state(false);let mobileExpanded=$state(false);
 let bodyCollapsed=$derived(compactMode?!mobileExpanded:collapsed);
 let common=$derived(localeMessages[$localization.displayLanguage].common);
 let summary=$derived(summarizeSearch(searchState.definition,contexts,configuration.fields.rootContext,$localization.displayLanguage));
 onMount(()=>{const query=matchMedia(COMPACT_CONTENT_QUERY);compactMode=query.matches;const update=()=>compactMode=query.matches;query.addEventListener('change',update);return()=>query.removeEventListener('change',update);});
 let definitionsReady=$state(false);let filterOperations=$state<string[]>([]);
 let saved=$state<SavedFilter[]>([]);let selectedId=$state('');let selected=$derived(saved.find(item=>String(item.id)===selectedId));
 let busy=$state(false);let message=$state('');let messageError=$state(false);let saveCompleted=$state(false);
 let initializationFailed=$state(false);
 let dialog=$state<'save'|null>(null);let dialogElement=$state<HTMLDialogElement>();let returnFocus:HTMLElement|null=null;
 let name=$state('');let saveMode=$state('new');let renameId=$state('');let renameName=$state('');
 let dirty=$derived(stable({keyword:keyword.trim(),conditions,options:draftOptions})!==stable({keyword:searchState.definition.keyword,conditions:searchState.definition.conditions,options:searchState.definition.options}));
 let canSave=$derived(definitionsReady&&searchState.success&&!searchState.loading&&!searchState.error&&!dirty);

 type PreviousSearch = {
  definition:SearchDefinition; selectedId:string; revision?:number;
  activeTab:SearchTab; collapsed:boolean; mobileExpanded:boolean;
 };
 let previous:PreviousSearch|undefined;
 let disposed=false;
 const navigation=personalNavigation();
 let favorite:ReturnType<typeof navigation.takeFilter>;
 let mounted=$state(false);
 $effect(()=>{
  if(searchState.success&&!searchState.initializing&&!searchState.error)navigation.listReady(page.url.pathname);
 });
 $effect(()=>{
  if(!mounted||busy)return;
  const next=navigation.takeFilter(userId,target,projectId);
  if(!next)return;
  favorite=next;
  untrack(()=>void initializeSearch());
 });
 listSnapshot<PreviousSearch>(()=>'search:'+storageNamespace,()=>{
  if(!userId||searchState.initializing||!searchState.success)return;
  return {definition:clone(searchState.definition),selectedId,revision:selected?.revision,activeTab,collapsed,mobileExpanded};
 },value=>{
  previous=value;
  if(definitionsReady&&!busy)void initializeSearch();
 });

 // A previous result can change the bound state while the next query is waiting.
 let initializing=$derived(searchState.initializing);
 $effect(()=>{
  if(!definitionsReady||initializing)return;
  const draft={keyword:keyword.trim(),conditions:clone(conditions),options:clone(draftOptions)};
  if(!dirty||ruleCount(draft.conditions)>50)return;
  const timer=setTimeout(()=>apply({...searchState.definition,...draft}),250);
  return ()=>clearTimeout(timer);
 });
 function clearNotice(){message='';messageError=false;}
 beforeNavigate(clearNotice);
 function stable(value:unknown):string {return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);}
 const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
 async function loadDefinitions(){definitionsReady=false;try{const response=await fetch(configuration.fieldsEndpoint);if(!response.ok)throw Error();const payload=await response.json();contexts=payload.data;onDefinitions?.(contexts);filterOperations=payload.meta.filterOperations;saveMode=filterOperations.includes('create')?'new':'update';definitionsReady=true;return true;}catch{message=t.failed;messageError=true;return false;}}
 export async function refreshDefinitions(){return loadDefinitions();}
 async function loadFilters(){if(!filterOperations.includes('read'))return true;try{const response=await fetch(`/v1/search-filters?target=${target}&limit=100&sortBy=name&sortOrder=asc`);if(!response.ok)throw Error();saved=(await response.json()).data;return true;}catch{message=t.failed;messageError=true;return false;}}
 function rememberSelection(value:string){if(userId===null)return;try{const key=`${storageNamespace}-search-selected-filter:${userId}`;if(value)localStorage.setItem(key,value);else localStorage.removeItem(key);}catch{/* Storage is optional. */}}
 function rememberedSelection(){if(userId===null)return '';try{const value=localStorage.getItem(`${storageNamespace}-search-selected-filter:${userId}`)??'';if(!value)return '';if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))){rememberSelection('');return '';}return value;}catch{return '';}}
 function apply(definition?:SearchDefinition){clearNotice();initializationFailed=false;searchState={...searchState,initializing:false,definition:definition??{...searchState.definition,keyword:keyword.trim(),conditions:clone(conditions),options:clone(draftOptions)},version:searchState.version+1,success:false,loading:true,error:false};}
 export function showOnly(options: SearchDefinition['options']){
  activeTab='simple'; collapsed=false; mobileExpanded=true; showSelectedTab();
  keyword=''; conditions=emptyGroup(); selectedId=''; name='';
  saveMode=filterOperations.includes('create')?'new':'update';
  onRestoreOptions(options);
  apply({...searchState.definition,keyword:'',conditions:emptyGroup(),options});
 }
 function clear(){favorite=undefined;keyword='';conditions=emptyGroup();selectedId='';rememberSelection('');name='';saveMode=filterOperations.includes('create')?'new':'update';onRestoreOptions({});apply({...searchState.definition,keyword:'',conditions:emptyGroup(),options:{}});}
 class FilterLoadError extends Error {status:number;constructor(status:number){super([400,403,404,422].includes(status)?t.invalid:t.failed);this.status=status;}}
 async function applySavedFilter(value:string,prior?:PreviousSearch){
  const response=await fetch(`/v1/search-filters/${value}`);if(!response.ok)throw new FilterLoadError(response.status);
  const item=(await response.json()).data as SavedFilter;if(item.target!==target||item.id!==Number(value))throw new FilterLoadError(422);
  if(disposed)return;
  if(favorite && (!navigation.valid(favorite)||favorite.ref.memberView!==memberView))throw new FilterLoadError(403);
  if(prior && prior.revision===item.revision){
   selectedId=value;name=item.name;saveMode=filterOperations.includes('update')?'update':'new';
   restoreDefinition(prior.definition);
   return;
  }
  const definition=normalizeSharedOptions(clone(item.definition),target==='employees'?contexts:[]);
  selectedId=value;name=item.name;saveMode=filterOperations.includes('update')?'update':'new';saved=saved.some(row=>row.id===item.id)?saved.map(row=>row.id===item.id?item:row):[...saved,item];if(!prior&&!favorite)rememberSelection(value);restoreDefinition(definition);
 }
 function restoreDefinition(definition:SearchDefinition){
  keyword=definition.keyword;conditions=clone(definition.conditions);onRestoreOptions(clone(definition.options));apply(definition);
 }
 async function initializeSearch(){
  busy=true;initializationFailed=false;clearNotice();searchState={...searchState,initializing:true};
  try{
   if(favorite){
    previous=undefined;
    if(!navigation.valid(favorite))throw Error();
    if(favorite.ref.memberView){
     if(!onMemberView?.(favorite.ref.memberView))throw Error();
     await tick();
    }
   }
   if(!await loadDefinitions())throw Error(t.failed);
   if(disposed)return;
   const filtersLoaded=await loadFilters();
   if(disposed)return;
   if(favorite){
    if(!filterOperations.includes('read'))throw Error();
    await applySavedFilter(String(favorite.ref.filterId));
    favorite=undefined;
    return;
   }
   const prior=previous;
   const value=prior?.selectedId??(restoreSelectedFilter?rememberedSelection():'');
   if(prior){
    activeTab=prior.activeTab;collapsed=prior.collapsed;mobileExpanded=prior.mobileExpanded;
    selectedId='';name='';
    if(!value){restoreDefinition(prior.definition);return;}
   }
   if(value&&filterOperations.includes('read')){
    try{await applySavedFilter(value,prior);return;}catch(error){
     if(disposed)return;
     if(!(error instanceof FilterLoadError)||![400,403,404,422].includes(error.status))throw error;
     if(value===rememberedSelection())rememberSelection('');apply({...searchState.definition,options:clone(draftOptions)});message=t.invalid;messageError=true;return;
    }
   }
   if(value&&value===rememberedSelection())rememberSelection('');
   apply({...searchState.definition,options:clone(draftOptions)});
   if(!filtersLoaded){message=t.failed;messageError=true;}
  }catch{initializationFailed=true;message=favorite?navigation.text.filterFailed:t.failed;messageError=true;}finally{if(!initializationFailed)previous=undefined;busy=false;}
 }
 async function selectFilter(value:string){
  if(busy)return;
  if(!value){selectedId='';rememberSelection('');name='';saveMode=filterOperations.includes('create')?'new':'update';return;}
  favorite=undefined;busy=true;message='';
  try{await applySavedFilter(value);
  }catch(error){message=error instanceof Error?error.message:t.failed;messageError=true;}finally{busy=false;}
 }
 async function openDialog(mode:'save',event:MouseEvent){clearNotice();saveCompleted=false;returnFocus=event.currentTarget as HTMLElement;saveMode=selected&&filterOperations.includes('update')?'update':filterOperations.includes('create')?'new':'update';name=saveMode==='new'?'':selected?.name??'';renameId='';dialog=mode;await tick();(dialogElement?.querySelector<HTMLElement>('input')??dialogElement?.querySelector<HTMLElement>('.app-modal-close'))?.focus();}
 function closeDialog(){if(busy)return;clearNotice();saveCompleted=false;dialog=null;void tick().then(()=>returnFocus?.focus({preventScroll:true}));}
 async function mutate(path:string,method:string,body?:unknown){const response=await fetch(path,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});const payload=await response.json();if(!response.ok)throw Error(payload.error?.code==='FILTER_LIMIT_REACHED'?t.filterLimitReached:response.status===409?t.conflict:response.status===422?t.invalid:t.failed);void navigation.refresh();return payload.data;}
 async function save(){
  if(!canSave||busy||saveCompleted||!name.trim())return;
  const current=selected;const definition={...searchState.definition,...(compactMode?{limit:20}:{})};busy=true;message='';
  try{const item=saveMode==='update'&&current?await mutate(`/v1/search-filters/${current.id}`,'PATCH',{name:name.trim(),definition,revision:current.revision}):await mutate('/v1/search-filters','POST',{target,name:name.trim(),definition});
   await loadFilters();selectedId=String(item.id);rememberSelection(selectedId);message=t.savedOk;messageError=false;saveMode=filterOperations.includes('update')?'update':'new';name=item.name;saveCompleted=true;
  }catch(error){message=error instanceof Error?error.message:t.failed;messageError=true;}finally{busy=false;if(dialog){await tick();dialogElement?.querySelector<HTMLElement>(saveCompleted?'.app-modal-close':'input')?.focus();}}
 }
 async function rename(item:SavedFilter){if(!renameName.trim())return;clearNotice();busy=true;try{const renamed=await mutate(`/v1/search-filters/${item.id}`,'PATCH',{name:renameName.trim(),revision:item.revision});if(selectedId===String(item.id)&&saveMode==='update')name=renamed.name;await loadFilters();renameId='';cancelCardRename(item);message=t.savedOk;messageError=false;}catch(error){message=error instanceof Error?error.message:t.failed;messageError=true;}finally{busy=false;}}
 function startCardRename(item:SavedFilter){clearNotice();renameId=String(item.id);renameName=item.name;void tick().then(()=>document.getElementById(`${id}-card-rename-${item.id}`)?.focus());}
 function cancelCardRename(item:SavedFilter){clearNotice();renameId='';void tick().then(()=>document.querySelector<HTMLButtonElement>(`[data-filter-id="${item.id}"] .detail-header-edit`)?.focus());}
 async function remove(item:SavedFilter){clearNotice();if(!confirm(t.confirmDelete))return;busy=true;try{await mutate(`/v1/search-filters/${item.id}`,'DELETE');if(selectedId===String(item.id)){selectedId='';rememberSelection('');name='';saveMode=filterOperations.includes('create')?'new':'update';}await loadFilters();message=t.deletedOk;messageError=false;}catch(error){message=error instanceof Error?error.message:t.failed;messageError=true;}finally{busy=false;}}
 function keydown(event:KeyboardEvent){if(event.defaultPrevented)return;if(dialog){if(event.key==='Tab'&&dialogElement){const focusable=[...dialogElement.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')].filter(node=>node.getClientRects().length);const index=focusable.indexOf(document.activeElement as HTMLElement);if(event.shiftKey&&index<=0){event.preventDefault();focusable.at(-1)?.focus();}else if(!event.shiftKey&&index===focusable.length-1){event.preventDefault();focusable[0]?.focus();}}if(event.key==='Escape'){event.preventDefault();closeDialog();}return;}if(event.key==='Enter'&&event.target instanceof HTMLInputElement&&event.target.type==='search'){event.preventDefault();apply();}}
 function setCollapsed(value:boolean){clearNotice();collapsed=value;if(userId!==null)try{localStorage.setItem(`${storageNamespace}-search-collapsed:${userId}`,String(value));}catch{ /* Storage is optional. */ }}
 function showSelectedTab(){void tick().then(()=>{const node=document.getElementById(`${id}-${activeTab}-tab`);const strip=node?.parentElement;if(node&&strip){const button=node.getBoundingClientRect(),bounds=strip.getBoundingClientRect();if(button.left<bounds.left)strip.scrollLeft-=bounds.left-button.left;else if(button.right>bounds.right)strip.scrollLeft+=button.right-bounds.right;}});}
 function chooseTab(tab:SearchTab) {
  clearNotice();activeTab=tab;if(compactMode)mobileExpanded=true;else if(collapsed)setCollapsed(false);showSelectedTab();
  if(userId!==null)try{localStorage.setItem(`${storageNamespace}-search-tab:${userId}`,tab);}catch{ /* Storage is optional. */ }
 }
 function tabKeydown(event:KeyboardEvent) {
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const index=tabs.indexOf(activeTab);
  const tab=event.key==='Home'?'simple':event.key==='End'?'saved':tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
  chooseTab(tab);document.getElementById(`${id}-${tab}-tab`)?.focus();
 }
 onMount(()=>{keyword=searchState.definition.keyword;conditions=clone(searchState.definition.conditions);return()=>{disposed=true;};});
 onMount(()=>{if(userId!==null)try{const savedTab=localStorage.getItem(`${storageNamespace}-search-tab:${userId}`);activeTab=tabs.includes(savedTab as SearchTab)?savedTab as SearchTab:'simple';collapsed=localStorage.getItem(`${storageNamespace}-search-collapsed:${userId}`)==='true';}catch{ /* Default to simple search. */ }favorite=navigation.takeFilter(userId,target,projectId);mounted=true;void initializeSearch();showSelectedTab();});
</script>

{#snippet quickControls()}
 <div class="search-simple shared-search-simple">
  {#if !compactMode}<div class="keyword-control"><span aria-hidden="true">{t.keyword}</span><SearchInput label={t.keyword} value={keyword} placeholder={searchInputExample({code:configuration.keywordExample,type:'string'},$localization.displayLanguage)} onValueChange={value=>keyword=value}/></div>{/if}
  {#if filters}<div class="search-filters">{@render filters(conditions,value=>conditions=value)}</div>{/if}
 </div>

{/snippet}

{#snippet filterCards()}
 {#if !saved.length}<p class="empty-filters" role="status">{t.empty}</p>{/if}
 {#each saved as item (item.id)}
  <div class="filter-card" class:selected={selectedId===String(item.id)} data-filter-id={item.id} role="listitem">
   <div class="filter-card-heading">
    <TextActionButton class="filter-card-name" type="button" title={item.name} aria-pressed={selectedId===String(item.id)} disabled={busy||renameId===String(item.id)} onclick={()=>void selectFilter(String(item.id))} data-button-scope="button-928e3b15a4">{item.name}</TextActionButton>
    <div class="filter-card-actions"><FavoriteButton filterId={item.id} label={item.name} {memberView} disabled={busy||renameId===String(item.id)}/><DetailActionButtons editLabel={`${t.rename}: ${item.name}`} deleteLabel={`${t.delete}: ${item.name}`} disabled={busy||renameId===String(item.id)} onEdit={filterOperations.includes('update')?()=>startCardRename(item):undefined} onDelete={filterOperations.includes('delete')?()=>void remove(item):undefined}/></div>
   </div>
   {#if renameId===String(item.id)}
    <div class="filter-card-editor">
     <FormInput label={t.name} field={`${id}-card-rename-${item.id}`} maxlength={100} placeholder={nameExample} value={renameName} disabled={busy} onValueChange={value=>renameName=value} onkeydown={event=>{if(event.key==='Escape'){event.preventDefault();cancelCardRename(item);}else if(event.key==='Enter'){event.preventDefault();void rename(item);}}}/>
     <div class="filter-card-edit-actions"><ActionButton type="button" disabled={busy||!renameName.trim()} onclick={()=>void rename(item)} variant="secondary" data-button-scope="button-928e3b15a4">{t.rename}</ActionButton><ActionButton type="button" disabled={busy} onclick={()=>cancelCardRename(item)} variant="secondary" data-button-scope="button-928e3b15a4">{t.cancel}</ActionButton></div>
    </div>
   {/if}
  </div>
 {/each}
{/snippet}

<form class="search-panel search-form" class:mobile-expanded={mobileExpanded} aria-label={t.search} aria-busy={searchState.loading||busy||!definitionsReady||dirty} onsubmit={event=>event.preventDefault()}>
 {#if parentTabs}<div class="search-parent-tabs">{@render parentTabs()}</div>{/if}
 <div id={panelId} role={panelLabelledBy?'tabpanel':undefined} aria-labelledby={panelLabelledBy}>
 {#if initializationFailed}{#if message}<StatusNotice message={message} tone="error" onDismiss={()=>message=''}/>{/if}<ActionButton type="button" disabled={busy} onclick={()=>void initializeSearch()} variant="secondary" data-button-scope="button-928e3b15a4">{t.refresh}</ActionButton>{/if}
 {#if compactMode}<div class="mobile-search-bar"><SearchInput label={t.keyword} value={keyword} placeholder={searchInputExample({code:configuration.keywordExample,type:'string'},$localization.displayLanguage)} onValueChange={value=>keyword=value}/><ActionButton type="button" aria-expanded={mobileExpanded} aria-controls={`${id}-search-body ${id}-search-footer`} onclick={()=>mobileExpanded=!mobileExpanded} variant="secondary" data-button-scope="button-928e3b15a4">{common.filters}</ActionButton></div>{/if}

  <header class="search-header"><div class="search-tabs" role="tablist" aria-label={t.search}>
   {#each tabs as tab}
    <ControlButton type="button" role="tab" id={`${id}-${tab}-tab`} aria-selected={activeTab===tab} aria-controls={`${id}-${tab}-panel`} tabindex={activeTab===tab?0:-1} onclick={()=>chooseTab(tab)} onkeydown={tabKeydown} data-button-scope="button-928e3b15a4">{tab==='simple'?t.simple:tab==='advanced'?t.advanced:t.saved}</ControlButton>
   {/each}
  </div><ControlButton class="search-collapse" type="button" aria-label={bodyCollapsed?t.expandSearch:t.collapseSearch} aria-expanded={!bodyCollapsed} aria-controls={`${id}-search-body ${id}-search-footer`} onclick={()=>{if(compactMode)mobileExpanded=!mobileExpanded;else setCollapsed(!collapsed);}} data-button-scope="button-928e3b15a4"><svg viewBox="0 0 24 24" aria-hidden="true" class:expanded={!bodyCollapsed}><path d="m6 9 6 6 6-6"/></svg></ControlButton></header>
 {#if summary.count && (bodyCollapsed || compactMode)}
  <p class="mobile-search-summary" role="status">
   <strong>{summary.count === 1 ? common.appliedCondition : formatLocaleTemplate(common.appliedConditions,summary.count)}</strong>
   {#if bodyCollapsed && summary.labels.length}<span>{summary.labels.join(' · ')}</span>{/if}
  </p>
 {/if}
 <div id={`${id}-search-body`} class="search-body" hidden={bodyCollapsed}>
 {#if message&&!dialog&&!initializationFailed}<StatusNotice {message} tone={messageError?'error':'success'} onDismiss={()=>message=''}/>{/if}
 <div id={`${id}-simple-panel`} role="tabpanel" aria-labelledby={`${id}-simple-tab`} hidden={activeTab!=='simple'}>
 {#if activeTab==='simple'}{@render quickControls()}{/if}
 </div>
 <div id={`${id}-advanced-panel`} role="tabpanel" aria-labelledby={`${id}-advanced-tab`} hidden={activeTab!=='advanced'}>
  {#if definitionsReady&&activeTab==='advanced'}<SearchFields configuration={configuration.fields} storageKey={storageNamespace} {contexts} {conditions} {userId} options={draftOptions} onOptionsChange={onRestoreOptions} quickFilters={quickControls} quickCount={(keyword.trim()?1:0)+Object.keys(draftOptions).filter(key=>draftOptions[key]!==false&&draftOptions[key]!=='').length} onChange={value=>conditions=value}/>{:else if !definitionsReady}<p>{t.failed}</p><ActionButton type="button" onclick={()=>void loadDefinitions()} variant="secondary" data-button-scope="button-928e3b15a4">{t.refresh}</ActionButton>{/if}
 </div>
 <div class="saved-panel" id={`${id}-saved-panel`} role="tabpanel" aria-labelledby={`${id}-saved-tab`} hidden={activeTab!=='saved'}>
  {#if filterOperations.includes('read')}<div class="saved-list"><div class="filter-cards" role="list" aria-label={t.manage}>{@render filterCards()}</div></div>{/if}
 </div>
 </div>
 <footer id={`${id}-search-footer`} class="search-footer" hidden={bodyCollapsed}>{#if filterOperations.includes('create')||filterOperations.includes('update')}<ModalActionButton class="app-primary-action save-filter" type="button" disabled={!canSave||busy} onclick={event=>void openDialog('save',event)} variant="primary" data-button-scope="button-928e3b15a4">{t.save}</ModalActionButton>{/if}<ActionButton class="clear-search" type="button" disabled={busy} onclick={clear} variant="secondary" data-button-scope="button-928e3b15a4">{t.clear}</ActionButton></footer>
 </div>
</form>

{#if dialog}<ModalBackdrop><dialog bind:this={dialogElement} open class="app-modal app-modal--compact search-dialog search-form" aria-modal="true" aria-labelledby={`${id}-dialog-title`} oncancel={event=>{event.preventDefault();closeDialog();}} onkeydown={keydown}>
 <header><h2 id={`${id}-dialog-title`}>{$localization.displayLanguage==='ja'?'検索条件保存':'Save search conditions'}</h2><ModalMove/><IconActionButton class="app-modal-close" type="button" aria-label={t.close} disabled={busy} onclick={closeDialog} data-button-scope="button-928e3b15a4">×</IconActionButton></header>
 <div class="app-detail-body">
  {#if message}<StatusNotice {message} tone={messageError?'error':'success'} onDismiss={()=>message=''}/>{/if}
   <SearchSelect label={t.saveModeLabel} field={`${id}-save-mode`} value={saveMode} options={[...(filterOperations.includes('create')?[{value:'new',label:t.newFilter}]:[]),...(selected&&filterOperations.includes('update')?[{value:'update',label:t.updateFilter}]:[])]} onSelect={value=>{clearNotice();saveCompleted=false;saveMode=value;name=value==='update'?selected?.name??'':'';}}/>
   <div class="name-field"><FormInput label={t.name} field={`${id}-dialog-name`} maxlength={100} placeholder={nameExample} value={name} disabled={busy} onValueChange={value=>{clearNotice();saveCompleted=false;name=value;}} onkeydown={event=>{if(event.key==='Enter'){event.preventDefault();void save();}}}/></div>

 </div>
 <footer class="app-modal-footer">{#if dialog==='save'}<ModalActionButton class="app-primary-action" type="button" disabled={busy||saveCompleted||!canSave||!name.trim()||(saveMode==='new'&&!filterOperations.includes('create'))||(saveMode==='update'&&(!selected||!filterOperations.includes('update')))} onclick={()=>void save()} variant="primary" data-button-scope="button-928e3b15a4">{busy?t.saving:t.save}</ModalActionButton>{/if}<ModalActionButton type="button" disabled={busy} onclick={closeDialog} variant="secondary" data-button-scope="button-928e3b15a4">{dialog==='save'&&!saveCompleted?t.cancel:t.close}</ModalActionButton></footer>
</dialog></ModalBackdrop>{/if}

<style>
 .search-parent-tabs{margin:-16px -16px var(--sph-space-16px)}
 @media(max-width:700px),(min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.search-parent-tabs{margin:-12px -12px var(--sph-space-12px)}}
 .filter-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));grid-auto-rows:1fr;align-content:start;gap:var(--sph-space-12px);padding:var(--sph-space-3px)}.filter-card{display:flex;flex-direction:column;min-width:0;align-self:stretch;border:1px solid var(--border);border-radius:var(--sph-radius-6px);background:color-mix(in srgb,var(--text) 4%,var(--surface))}.filter-card.selected{border-color:var(--action-primary);background:color-mix(in srgb,var(--action-primary) 6%,var(--surface))}.filter-card-heading{display:flex;flex:1;align-items:flex-start;min-width:0}:global(.filter-card-name[data-button-scope="button-928e3b15a4"]){display:flex;align-items:flex-start;flex:1;min-width:0;align-self:stretch;min-height:52px;padding:var(--sph-space-12px);background:transparent!important;color:var(--text-secondary);border:0;border-radius:var(--sph-radius-5px);text-align:left;overflow-wrap:anywhere;font-size:var(--font-size-body);font-weight:var(--sph-weight-400)}:global(.filter-card-name:hover:not(:disabled)[data-button-scope="button-928e3b15a4"]){background:var(--surface-hover,var(--surface-secondary))!important}:global(.filter-card-name:focus-visible[data-button-scope="button-928e3b15a4"]){outline:2px solid var(--action-primary);outline-offset:-2px}.filter-card-actions{display:flex;align-items:center;gap:var(--sph-space-4px);flex:none;padding:var(--sph-space-8px) var(--sph-space-8px) var(--sph-space-8px) 0}.filter-card-actions :global(button+button){margin-left:0}.filter-card-editor{display:grid;gap:var(--sph-space-12px);padding:0 var(--sph-space-12px) var(--sph-space-12px)}.filter-card-edit-actions{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px)}.filter-card-edit-actions :global(button[data-button-scope="button-928e3b15a4"]+button[data-button-scope="button-928e3b15a4"]){margin-left:0}.empty-filters{grid-column:1/-1;margin:0;color:var(--muted);font-size:var(--font-size-support)}
 .search-simple.shared-search-simple{flex-direction:row;align-items:flex-start}.shared-search-simple .keyword-control{flex:0 1 220px;width:220px;max-width:100%;min-width:0}.shared-search-simple .search-filters,.shared-search-simple :global(.employee-workforce-filters){display:contents}
 .search-footer{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sph-space-12px);margin:var(--sph-space-16px) -16px -16px;padding:var(--sph-space-12px) var(--sph-space-16px);border-top:1px solid var(--border)}.search-footer :global(button[data-button-scope="button-928e3b15a4"]+button[data-button-scope="button-928e3b15a4"]){margin-left:0}@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.search-footer{margin:var(--sph-space-12px) -12px -12px;padding:var(--sph-space-12px)}}
 .search-header{display:flex;flex-wrap:nowrap;align-items:center;justify-content:flex-start;gap:var(--sph-space-12px);margin:-16px -16px var(--sph-space-16px);padding:var(--sph-space-12px) var(--sph-space-16px) 0;border-bottom:1px solid var(--border)}.search-tabs{display:flex;flex:1;min-width:0;gap:var(--sph-space-8px);max-width:100%;overflow-x:auto}.search-tabs :global(button[data-button-scope="button-928e3b15a4"]){flex:none;white-space:nowrap}.search-tabs :global(button[data-button-scope="button-928e3b15a4"]){border:0;border-radius:0;border-bottom:2px solid transparent;padding:var(--sph-space-10px) var(--sph-space-12px);background:transparent;color:var(--muted)}.search-tabs :global(button[aria-selected="true"][data-button-scope="button-928e3b15a4"]){border-bottom-color:var(--action-primary);color:var(--text);font-weight:var(--sph-weight-600)}.search-tabs :global(button:focus-visible[data-button-scope="button-928e3b15a4"]){outline:2px solid var(--action-primary);outline-offset:-2px}[hidden]{display:none!important}
 :global(.search-collapse[data-button-scope="button-928e3b15a4"]){display:grid;place-items:center;flex:none;width:32px;padding:var(--sph-space-5px);margin-bottom:var(--sph-space-10px)}:global(.search-collapse[data-button-scope="button-928e3b15a4"] svg){width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8}:global(.search-collapse[data-button-scope="button-928e3b15a4"] svg.expanded){transform:rotate(180deg)}
 .saved-list{margin-top:var(--sph-space-12px)}.saved-panel .saved-list{margin-top:0}

 .search-panel{flex:none;min-width:0;margin-bottom:var(--sph-space-16px);padding:var(--sph-space-16px);background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-6px);box-shadow:var(--shadow);color:var(--text)}.search-simple{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--sph-space-12px)}.keyword-control{display:grid;align-content:start;gap:var(--sph-space-6px);font-size:var(--font-size-support);color:var(--text)}.search-filters{flex:1;min-width:0}:global(button[data-button-scope="button-928e3b15a4"]){min-height:32px;padding:var(--sph-space-5px) var(--sph-space-12px);border:1px solid var(--border);border-radius:var(--sph-radius-6px);background:var(--surface);color:var(--text);font:inherit;font-size:var(--font-size-body);cursor:pointer}:global(button:disabled[data-button-scope="button-928e3b15a4"]){opacity:.5;cursor:default}.search-dialog{max-width:560px}.name-field{display:grid;gap:var(--sph-space-6px);margin:var(--sph-space-12px) 0;font-size:var(--font-size-support)}@media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){.search-header{margin:-12px -12px var(--sph-space-12px);padding:var(--sph-space-12px) var(--sph-space-12px) 0}.search-panel{padding:var(--sph-space-12px)}.search-simple{flex-direction:column;align-items:stretch}.search-filters{width:100%}}

 .mobile-search-bar{display:none}
 .mobile-search-summary{display:flex;align-items:baseline;gap:var(--sph-space-8px);margin:0;font-size:var(--font-size-support);color:var(--text-secondary)}
 .mobile-search-summary strong{flex:none;font-weight:var(--sph-weight-600)}
 .mobile-search-summary span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 @media (max-width:700px), (min-width:701px) and (max-width:1024px) and (max-height:500px) and (any-pointer:coarse){
  .mobile-search-bar{display:flex;align-items:center;gap:var(--sph-space-8px)}.mobile-search-bar :global(.search-box){min-width:0;flex:1;width:auto}.mobile-search-bar :global(input){height:44px}.mobile-search-bar>:global(button[data-button-scope="button-928e3b15a4"]){flex:none;min-height:44px;font-size:var(--font-size-body)}
  .mobile-search-summary{margin:var(--sph-space-6px) 0 0;font-size:var(--font-size-support);color:var(--muted)}
  .search-panel:not(.mobile-expanded) .search-header{display:none}
  .mobile-expanded .search-header{margin:var(--sph-space-12px) -12px var(--sph-space-12px);padding:0 var(--sph-space-12px)}
  .search-panel :global(.search-collapse[data-button-scope="button-928e3b15a4"]){display:none}
  .search-panel .shared-search-simple .keyword-control{display:none}
  .search-tabs :global(button[data-button-scope="button-928e3b15a4"]){min-height:44px;padding:var(--sph-space-8px)}
  .search-simple.shared-search-simple{flex-direction:column;align-items:stretch}.search-simple.shared-search-simple .search-filters{display:block}
  .search-panel{margin-bottom:var(--sph-space-12px)}
 }

 @media (any-pointer:coarse){
  .search-tabs{flex-wrap:wrap;overflow:visible}
  .search-tabs :global(button[data-button-scope="button-928e3b15a4"]){min-height:44px;max-width:100%;white-space:normal}
  .search-header :global(.search-collapse){min-height:44px;min-width:44px}
 }
</style>
