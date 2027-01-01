<script lang="ts">
 import {customValueLabel} from '#lib/project-custom-fields.js';
 import {formatHours} from '#lib/project-time.js';
 import {onDestroy,type Snippet} from 'svelte';
 import type {ListDetail} from '#lib/list-detail.svelte.js';
 import type {SearchState} from '#lib/search.js';
 import MasterList from '../MasterList.svelte';
 import {formatEmployeeName,localization} from '#lib/localization.js';
 import {apiData} from '#lib/api.js';
 import type {Employee} from '#lib/employees.js';
 import EmployeeDetailModal from '../EmployeeDetailModal.svelte';
 import TextActionButton from '../TextActionButton.svelte';
 import StatusNotice from '../StatusNotice.svelte';
 import {ticketColumns} from '#lib/project-ticket-columns.js';
 import {day,personName,type Ticket,type Project,type Person} from '#lib/projects.js';
 type Row=Ticket&{parentNumber?:number|null;author?:Person;assignee?:Person|null;createdAt?:string;updatedAt?:string};
 let {detailView,activeDetailId,onDetailLost,embedded=false,projects,projectId,onopen,searchState=$bindable(),endpoint,headerActions,onLoaded}:{detailView:ListDetail;activeDetailId:number|null;onDetailLost:()=>void;embedded?:boolean;projects:Project[];projectId?:number|null;onopen:(t:Ticket,el:HTMLElement|null)=>void;searchState:SearchState;endpoint:string;headerActions:Snippet;onLoaded:(tickets:Ticket[],meta:Record<string,any>)=>void}=$props();
 let list=$state<MasterList>();
 let employee=$state<Employee|null>(null),employeeFocus=$state<HTMLElement|null>(null),employeeLoading=$state(false),employeeError=$state('');
 export async function refresh(){await list?.refresh();}
 let ja=$derived($localization.displayLanguage==='ja');const tr=(j:string,e:string)=>ja?j:e;
 const sorts:Record<string,string>={projectName:'project',ticket:'code',title:'title',type:'type',status:'status',assignee:'assignee',priority:'priority',startsOn:'startsOn',dueOn:'dueOn',createdAt:'createdAt',updatedAt:'updatedAt'};
 function assignee(t:Row){return t.assignee??projects.find(p=>p.id===t.projectId)?.members.find(m=>m.employeeId===t.assigneeId)?.employee;}
 let employeeRequest:AbortController|undefined;
 export function cancelEmployeeRequest(){
  employeeRequest?.abort();
  employeeRequest=undefined;employeeLoading=false;employeeError='';
 }
 onDestroy(cancelEmployeeRequest);
 async function openEmployee(person:Person,trigger:HTMLElement){
  if(employeeLoading)return;
  employeeFocus=trigger;employeeLoading=true;employeeError='';
  employeeRequest=new AbortController();
  const {signal}=employeeRequest;
  try{
   const r=await fetch('/v1/employees/'+person.id,{cache:'no-store',signal});
   if(!r.ok)throw Error();
   const result=await apiData<Employee>(r);
   if(result.id!==person.id)throw Error();
   if(!signal.aborted&&trigger.isConnected)employee=result;
  }catch{
   if(!signal.aborted)employeeError=tr('従業員詳細を表示できませんでした。','Unable to load employee details.');
  }finally{if(!signal.aborted)employeeLoading=false;}
 }
 function value(t:Row,key:string){const p=projects.find(p=>p.id===t.projectId);if(key.startsWith('custom.')){const f=p?.customFields?.find(f=>'custom.'+f.id===key);return f?customValueLabel(f,t.customFields?.[f.id],ja):'—';}switch(key){
 case 'project':return p?.code??'';case 'projectName':return p?.name??'';case 'ticket':return t.code;case 'title':return t.title;
 case 'type':return p?.types.find(x=>x.id===t.typeId)?.name??'';case 'status':return p?.statuses.find(x=>x.id===t.statusId)?.name??'';
 case 'assignee':{const person=assignee(t);return person?formatEmployeeName({...person,middleName:null},$localization):'';}
 case 'author':return t.author?personName(t.author):'';case 'startsOn':case 'dueOn':return day(t[key])||'';
 case 'estimatedMinutes':case 'actualMinutes':return t[key]===null||t[key]===undefined?'':formatHours(t[key]);case 'labels':return t.labels.join(', ')||'';case 'parent':return t.parentCode??'';
 case 'createdAt':case 'updatedAt':return t[key]?new Intl.DateTimeFormat(ja?'ja-JP':'en-US',{dateStyle:'medium',timeStyle:'short',timeZone:$localization.timeZone}).format(new Date(t[key]!)):'';
 case 'priority':return ({low:tr('低','Low'),normal:tr('通常','Normal'),high:tr('高','High'),urgent:tr('緊急','Urgent')} as Record<string,string>)[t.priority]??t.priority;default:return '';}}
 const columnWidth=(key:string)=>key==='title'?240:key==='projectName'?200:key==='ticket'?180:['createdAt','updatedAt'].includes(key)?200:['estimatedMinutes','actualMinutes','parent'].includes(key)?190:140;
 function makeColumn(id:string,label:string){
  return {id,key:id==='project'?'projectCode':sorts[id]??id,label,sortable:Boolean(sorts[id]),value:(t:Row)=>value(t,id),
   cell:id==='project'?projectCell:id==='projectName'?projectNameCell:id==='assignee'?assigneeCell:undefined,preferredWidth:columnWidth(id)};
 }
 let displayColumns=$derived(ticketColumns.map(c=>makeColumn(c[0],c[ja?1:2])));
</script>
{#snippet projectCell(ticket:Row)}<a class="project-link" href={'/projects/'+projects.find(p=>p.id===ticket.projectId)?.code+'/overview'}>{value(ticket,'project')}</a>{/snippet}
{#snippet projectNameCell(ticket:Row)}<a class="project-link" href={'/projects/'+projects.find(p=>p.id===ticket.projectId)?.code+'/overview'}>{value(ticket,'projectName')}</a>{/snippet}
{#snippet assigneeCell(ticket:Row)}{@const person=assignee(ticket)}{#if person}<TextActionButton class="assignee-link" disabled={employeeLoading} onclick={e=>void openEmployee(person,e.currentTarget)}>{value(ticket,'assignee')}</TextActionButton>{/if}{/snippet}
{#snippet mobileTicket(ticket:Row, columns:string[], labels:Map<string,string>)}<div class="mobile-ticket">{#each columns as key}<p data-column={key}><span>{labels.get(key)}</span>{#if key==='assignee'}{@render assigneeCell(ticket)}{:else if key==='project'}{@render projectCell(ticket)}{:else if key==='projectName'}{@render projectNameCell(ticket)}{:else}{value(ticket,key)}{/if}</p>{/each}</div>{/snippet}
{#if employeeError}<StatusNotice message={employeeError} tone="error" onDismiss={()=>employeeError=''}/>{/if}
<MasterList {detailView} {activeDetailId} {onDetailLost} screen="projectTickets" targetId={projectId ?? undefined} customColumn={makeColumn} bind:this={list} bind:searchState {endpoint} columns={displayColumns} title={tr('チケット','Tickets')} listHeading={embedded?'':tr('チケット','Tickets')} description="" initialSortBy="updatedAt" pageSizeStorageKey="project-tickets-v1:list:size" sortStorageKey="project-tickets-v1:list:sort" minTableWidth={720} mobileItem={mobileTicket} {headerActions} canDetail actionLabel={item=>item.code+' '+item.title} onDetail={(item,trigger)=>onopen(item as Ticket,trigger)} onLoaded={(rows,meta)=>onLoaded(rows as Ticket[],meta)}/>
{#if employee}<EmployeeDetailModal {employee} titleId="ticket-assignee-detail-title" returnFocus={employeeFocus} onClose={()=>employee=null}/>{/if}
<style>:global(.master-list .assignee-link){color:var(--action-primary-text)!important;background:transparent!important}.project-link,.mobile-ticket a{color:var(--action-primary-text);text-decoration:none}.mobile-ticket{display:grid;gap:var(--sph-space-8px);overflow-wrap:anywhere}.mobile-ticket p{display:flex;gap:var(--sph-space-12px);margin:0;font-size:var(--font-size-body);color:var(--text)}.mobile-ticket p span{flex:0 0 110px;font-size:var(--font-size-support);color:var(--muted)}</style>
