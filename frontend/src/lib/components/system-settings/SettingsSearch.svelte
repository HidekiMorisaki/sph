<script lang="ts">
 import { tick } from 'svelte';
 import { canOperate, type SessionUser } from '#lib/auth.js';
 import { localization } from '#lib/localization.js';
 import { localeMessages } from '#lib/locale-messages.js';
 import { ldapSettingsText } from '#lib/ldap-settings-text.js';
 import TextActionButton from '../TextActionButton.svelte';
 import SearchInput from '../SearchInput.svelte';

 type Tab = { id:string; label:string };
 type Result = { label:string; path:string[]; target?:string };
 let { tabs, user }: { tabs:Tab[]; user:SessionUser } = $props();
 let query=$state('');
 let language=$derived($localization.displayLanguage);
 let label=$derived(language==='ja'?'設定項目を検索':'Search settings');
 let root:HTMLElement;
 const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().trim();

 // Only translated labels and known navigation IDs belong in this index.
 const items=$derived.by(()=>{
  const {masters:m,navigation:{items:n},financial:f,systemSettings:t}=localeMessages[language];
  const ldap=ldapSettingsText[language];
  const results:Result[]=[];
  for(const tab of tabs){
   const top='system-setting-'+tab.id;
   const add=(name:string,path:string[]=[],target?:string)=>{
    results.push({label:name===tab.label?name:tab.label+' › '+name,path:[top,...path],target});
   };
   add(tab.label);
   switch(tab.id){
    case 'master-management': {
     const groups=[
      ['employment',n.employment,'employment',{'employment-types':m.employmentTypes,positions:m.positions,departments:m.departments,'employee-groups':m.employeeGroups}],
      ['locations',n.locations,'location',{branches:m.branches,rooms:m.rooms,storages:m.storages}],
      ['it-assets',n.itMasters,'it-master',{'it-asset-statuses':m.statuses,'it-asset-types':m.itAssetTypes,manufacturers:m.manufacturers,'cpu-types':m.cpuTitle,'operating-system-vendors':m.operatingSystemVendors,'operating-systems':m.operatingSystems}]
     ] as const;
     for(const [group,title,prefix,fields] of groups){
      const parent='system-master-'+group;
      add(title,[parent]);
      for(const [id,name] of Object.entries(fields))add(title+' › '+name,[parent,'system-'+prefix+'-'+id]);
     }
     break;
    }
    case 'workflows':
     add(language==='ja'?'テンプレート':'Templates',['workflow-settings-templates']);
     add(language==='ja'?'デザイナー':'Designer',['workflow-settings-designer']);
     break;
    case 'widgets':add(language==='ja'?'カタログと利用許可':'Catalogue and approvals',[],'.catalogue-header');break;
    case 'financial':
     add(t.financialPeriodTab,['system-financial-period']);
     add(f.year,['system-financial-period'],'[aria-controls="financial-basis-options"]');
     add(f.fiscalStartMonth,['system-financial-period'],'[aria-controls="financial-start-month-options"]');
     add(n.businessOverview,['system-financial-registration']);
     break;
    case 'ldap':
     add(ldap.status,['ldap-settings-status']);
     add(ldap.groups,['ldap-settings-groups']);
     add(ldap.serviceAccounts,['ldap-settings-service-accounts']);
     for(const key of ['posix','searchSizeLimit','searchTimeLimitSeconds','connectionLimit','pageSizeLimit'] as const)
      add(ldap.configuration+' › '+ldap[key],['ldap-settings-status'],'#ldap-label-'+key);
     break;
    case 'other':
     add(t.accountInvitations,[],'#account-invitations');
     add(t.invitationValidityMinutes,[],'#account-invitations input');
     if(canOperate(user,'system.api_keys.settings.read'))add(t.personalApiKeys.title,[],'#api-key-access');
   }
  }
  return results;
 });
 const matches=$derived(items.filter(item=>normalize(item.label).includes(normalize(query))));
 let failed=$state(false);
 let request=$state.raw<Result|null>(null);
 $effect(()=>{
  if(!request || !items.includes(request))return;
  const result=request;
  let panel:HTMLElement|null=null;
  let step=0;
  const advance=()=>{
   while(step<result.path.length){
    const tab=document.getElementById(result.path[step]+'-tab');
    if(!tab || tab.closest('[hidden]'))return;
    if(tab.getAttribute('aria-selected')!=='true'){tab.click();return;}
    panel=document.getElementById(tab.getAttribute('aria-controls')??'');
    if(!panel || panel.hidden)return;
    step++;
   }
   let el=result.target?panel?.querySelector<HTMLElement>(result.target):panel;
   // The fiscal month is conditional. Focus the controlling field in calendar mode.
   if(!el && result.target==='[aria-controls="financial-start-month-options"]')
    el=panel?.querySelector<HTMLElement>('[aria-controls="financial-basis-options"]');
   if(!el || el.closest('[hidden]'))return;
   if(el.matches(':disabled'))el=el.closest<HTMLElement>('section')??panel;
   if(!el)return;
   if(el.tabIndex<0)el.tabIndex=-1;
   request=null;
   el.focus({preventScroll:true});
   el.scrollIntoView({block:'center',behavior:'instant'});
  };
  const observer=new MutationObserver(advance);
  observer.observe(root.parentElement!,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-selected','hidden','disabled']});
  const timeout=setTimeout(()=>{failed=true;request=null;},6000);
  const cancel=()=>{request=null;};
  window.addEventListener('pointerdown',cancel);
  window.addEventListener('keydown',cancel);
  void tick().then(()=>{if(request===result)advance();});
  return ()=>{
   window.removeEventListener('pointerdown',cancel);
   window.removeEventListener('keydown',cancel);
   observer.disconnect();
   clearTimeout(timeout);
  };
 });
</script>

<search bind:this={root}>
 <form onsubmit={event=>{event.preventDefault();if(query.trim()&&matches.length){request=matches[0];query='';}}}>
  <SearchInput {label} placeholder={label} value={query} onValueChange={value=>{query=value;request=null;failed=false;}}/>
 </form>
 {#if query.trim()}
  <div class="matches">
   {#each matches as item}
    <TextActionButton type="button" onclick={()=>{query='';request=item;}}>{item.label}</TextActionButton>
   {:else}
    <span role="status">{language==='ja'?'該当する設定項目はありません':'No matching settings'}</span>
   {/each}
  </div>
 {/if}
 {#if failed}<span role="alert">{language==='ja'?'設定項目を表示できませんでした':'Could not open this setting'}</span>{/if}
</search>

<style>
 search{--search-placeholder:var(--text-secondary);max-width:32rem;margin-bottom:var(--sph-space-12px)}
 search :global(.search-box){width:100%}
 .matches{display:grid;grid-template-columns:minmax(0,1fr);max-height:35dvh;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;border:1px solid var(--border);background:var(--surface);border-radius:var(--sph-radius-4px)}
 .matches :global(.app-text-action),span{display:block;box-sizing:border-box;overflow-wrap:anywhere;padding:var(--sph-space-8px) var(--sph-space-12px);font-size:var(--font-size-body)}
 @media(max-width:700px){search :global(.search-box input){height:44px}}
 .matches :global(.app-text-action){min-width:0;min-height:44px;text-align:left;white-space:normal;background:transparent;color:var(--text);border:0;cursor:pointer}
 .matches :global(.app-text-action:hover),.matches :global(.app-text-action:focus-visible){background:var(--surface-hover);outline-offset:-2px}
</style>
