<script lang="ts">
 import {localeMessages} from '#lib/locale-messages.js';
 import type {Snippet} from 'svelte';
 import {localization,formatDate} from '#lib/localization.js';
 import {apiData} from '#lib/api.js';
 import type {ChangeHistoryEntry} from '#lib/change-history.js';
 import type {WorkforceRecord,RecordContext,RecordKind} from '#lib/workforce.js';
 import ChangeHistorySection from './ChangeHistorySection.svelte';
 import AddButton from './AddButton.svelte';
 import DetailActionButtons from './DetailActionButtons.svelte';
 let {employeeId,activeTab,panelPrefix,historyContent,onEdit,readOnly=true,only,embedded=false}:{employeeId:number;activeTab:string;panelPrefix:string;historyContent:Snippet<[Snippet?]>;onEdit:(context:RecordContext)=>void;readOnly?:boolean;only?:RecordKind;embedded?:boolean}=$props();
 let text=$derived(localeMessages[$localization.displayLanguage].workforce),common=$derived(localeMessages[$localization.displayLanguage].common);
 let skills=$state<WorkforceRecord[]>([]),participations=$state<WorkforceRecord[]>([]),history=$state<ChangeHistoryEntry[]>([]);
 let editable=$state<Record<RecordKind,Record<string,boolean>>>({skills:{},participations:{}});
 let loading=$state(false),error=$state(false);
 let controller:AbortController|undefined;
 const level=(value:number|undefined)=>value===1?text.level1:value===2?text.level2:text.level3;
 export async function refresh(){
  controller?.abort();
  controller=new AbortController();
  const {signal}=controller,id=employeeId;loading=true;error=false;
  async function records(kind:RecordKind){
   const all:WorkforceRecord[]=[];let operations:Record<string,boolean>={};
   for(let offset=0;;offset+=500){const response=await fetch('/v1/employees/'+id+'/'+kind+'?limit=500&offset='+offset,{signal});if(!response.ok)throw new Error();const payload=await response.json();all.push(...payload.data);operations=payload.meta.editable;if(payload.data.length<500)break;}return{all,operations};
  }
  async function histories(){const all:ChangeHistoryEntry[]=[];for(let offset=0;;offset+=500){const response=await fetch('/v1/employees/'+id+'/workforce-history?limit=500&sortOrder=desc&offset='+offset,{signal});if(!response.ok)throw new Error();const items=await apiData<ChangeHistoryEntry[]>(response);all.push(...items);if(items.length<500)return all;}}
  try{const empty={all:[] as WorkforceRecord[],operations:{}};const [s,p,h]=await Promise.all([only==='participations'?Promise.resolve(empty):records('skills'),only==='skills'?Promise.resolve(empty):records('participations'),only?Promise.resolve([]):histories()]);if(signal.aborted)return;skills=s.all;participations=p.all;history=h;editable={skills:s.operations,participations:p.operations};}catch{if(!signal.aborted)error=true;}finally{if(!signal.aborted)loading=false;}
 }
 $effect(()=>{employeeId;void refresh();return()=>controller?.abort();});
 let fields=$derived({skill:text.skill,engagement:text.engagement,project:text.engagement,proficiency:text.proficiency,experienceYears:text.experienceYears,notes:text.notes,startsOn:text.startsOn,endsOn:text.endsOn,responsibility:text.responsibility});
 const formatters={proficiency:(value:string)=>level(Number(value))};
</script>
{#each (only?[only]:['skills','participations']) as rawKind}{@const kind=rawKind as RecordKind}{@const items=kind==='skills'?skills:participations}
 <div data-employee-panel={embedded?undefined:''} aria-busy={loading} class="workforce-panel" role={embedded?undefined:'tabpanel'} id={`${panelPrefix}-${kind}`} aria-labelledby={`${panelPrefix}-${kind}-tab`} hidden={!embedded&&activeTab!==kind}>
 <section class="app-detail-section workforce-section" data-workforce-kind={kind}>
  {#if !readOnly && editable[kind].create}<div class="section-heading"><AddButton iconOnly label={text.add+' · '+text[kind]} onclick={event=>onEdit({kind,record:null,trigger:event.currentTarget as HTMLElement})}/></div>{/if}
  {#if loading}<p>{common.loading}</p>{:else if error}<p role="alert">{text.loadFailed}</p>{:else if !items.length}<p>{text.noRecords}</p>{:else}
  <div class="record-list">{#each items as item}<article>
   <div class="record-heading"><strong>{item.skill?.name??item.engagement?.name}</strong><DetailActionButtons editing editLabel={text.edit} deleteLabel={common.delete} onEdit={!readOnly&&editable[kind].update?trigger=>onEdit({kind,record:item,trigger}):undefined} onDelete={!readOnly&&editable[kind].delete?trigger=>onEdit({kind,record:item,deleting:true,trigger}):undefined}/></div>
   <dl class="app-detail-grid">{#if kind==='skills'}<div><dt>{text.proficiency}</dt><dd>{level(item.proficiency)}</dd></div><div><dt>{text.experienceYears}</dt><dd>{item.experienceYears??'-'}</dd></div><div class="app-detail-wide"><dt>{text.notes}</dt><dd class="app-detail-notes">{item.notes}</dd></div>
   {:else}<div><dt>{text.participationStatus}</dt><dd>{item.participationStatus?text[item.participationStatus]:''}</dd></div><div><dt>{text.startsOn}</dt><dd>{formatDate(item.startsOn,$localization)}</dd></div><div><dt>{text.endsOn}</dt><dd>{item.endsOn?formatDate(item.endsOn,$localization):text.unknownEnd}</dd></div><div class="app-detail-wide"><dt>{text.responsibility}</dt><dd class="app-detail-notes">{item.responsibility}</dd></div>{/if}</dl>
  </article>{/each}</div>{/if}
 </section>
 </div>
{/each}
{#if !only}
{#snippet workforceHistory()}
 <ChangeHistorySection hideHeading collapsible={false} entries={history} {loading} {error} title={text.history} fieldLabels={fields} dateFields={['startsOn','endsOn']} valueFormatters={formatters} actionLabels={{create:common.created,update:common.updated,delete:common.deleted}}/>
{/snippet}
<div data-employee-panel={embedded?undefined:''} aria-busy={loading} class="workforce-panel" role={embedded?undefined:'tabpanel'} id={`${panelPrefix}-history`} aria-labelledby={`${panelPrefix}-history-tab`} hidden={activeTab!=='history'}>
 {@render historyContent(workforceHistory)}
</div>
{/if}
<style>.workforce-panel{display:grid;gap:var(--sph-space-16px);min-width:0}.workforce-panel[hidden]{display:none}.section-heading,.record-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--sph-space-12px)}.section-heading{justify-content:flex-end;margin-bottom:var(--sph-space-12px)}.record-list{display:grid;gap:var(--sph-space-12px)}.record-list article{padding:var(--sph-space-12px);border:1px solid var(--border);border-radius:var(--sph-radius-4px)}.record-heading{margin-bottom:var(--sph-space-8px)}.workforce-section p{color:var(--muted);font-size:var(--font-size-body)}strong{font-size:var(--font-size-body);overflow-wrap:anywhere}</style>
