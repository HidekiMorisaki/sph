<script lang="ts">
    import LdapServiceAccountsSection from './LdapServiceAccountsSection.svelte';
    import LdapConfigurationSection,{type LdapConfiguration} from './LdapConfigurationSection.svelte';
    import LdapRefreshButton from './LdapRefreshButton.svelte';
    import {onMount,onDestroy,tick} from 'svelte';
    import {apiData} from '#lib/api.js';
    import {canOperate,type SessionUser} from '#lib/auth.js';
    import {localization,formatTimestamp} from '#lib/localization.js';
    import {localeMessages} from '#lib/locale-messages.js';
    import {ldapSettingsText} from '#lib/ldap-settings-text.js';
    import ActionButton from '#lib/components/ActionButton.svelte';
    import AddButton from '#lib/components/AddButton.svelte';
    import FormInput from '#lib/components/FormInput.svelte';
    import FormSection from '#lib/components/FormSection.svelte';
    import DetailModal from '#lib/components/DetailModal.svelte';
    import DiscardChangesDialog from '#lib/components/DiscardChangesDialog.svelte';
    import MasterList from '#lib/components/MasterList.svelte';
    import StatusNotice from '#lib/components/StatusNotice.svelte';
    import LoadingSpinner from '#lib/components/LoadingSpinner.svelte';
    import PageTabs from '#lib/components/PageTabs.svelte';
    import InfoPopover from '#lib/components/InfoPopover.svelte';

    let {user}:{user:SessionUser}=$props();
    let text=$derived(ldapSettingsText[$localization.displayLanguage]);
    let common=$derived(localeMessages[$localization.displayLanguage].common);
    let canManage=$derived(canOperate(user,'system.ldap.manage'));
    let activeTab=$state('status');
    let tabs=$derived([
        {id:'status',label:text.status},
        {id:'groups',label:text.groups},
        {id:'service-accounts',label:text.serviceAccounts}
    ]);
    type Group={id:number;name:string;description:string;dn:string;version:string;memberCount:number;synchronizationPending:boolean};
    type Identity={id:number;employeeId:number;employee:{employeeCode:string;firstName:string;lastName:string}};
    type Member={identityId:number;identity:{employee:{employeeCode:string;firstName:string;lastName:string}}};
    type Settings=LdapConfiguration&{baseDn:string;credentialStoreConfigured:boolean;credentialStoreAvailable:boolean|null;configurationSynchronized:boolean|null;certificateNotAfter:string|null;identityCounts:Record<string,number>;synchronizationCounts:Record<string,number>;credentialOperationCounts:Record<string,number>};
    let settings=$state<Settings|null>(null),loading=$state(true),saving=$state(false),detailsLoading=$state(false);
    let error=$state(''),notice=$state(''),modalError=$state('');
    let configurationNoticeDismissed=$state(false);
    let list=$state<MasterList>();
    let mode=$state<'add'|'detail'|'edit'|null>(null),selected=$state<Group|null>(null);
    let name=$state(''),description=$state(''),initialName=$state(''),initialDescription=$state('');
    let dirty=$derived(name!==initialName || description!==initialDescription);
    let discard=$state(false),returnFocus=$state<HTMLElement|null>(null);
    let members=$state<Member[]>([]),memberOffset=$state(0),memberHasMore=$state(false);
    let identities=$state<Identity[]>([]),identitySearch=$state(''),identityOffset=$state(0),identityHasMore=$state(false),identityChoice=$state('');
    let memberController:AbortController|undefined,identityController:AbortController|undefined,detailController:AbortController|undefined;
    let columns=$derived([
        {key:'name',label:text.name,width:180,value:(group:Group)=>group.name},
        {key:'description',label:text.description,width:220,value:(group:Group)=>group.description},
        {key:'memberCount',label:text.memberCount,width:100,sortable:false,value:(group:Group)=>String(group.memberCount)},
        {key:'synchronizationPending',label:text.synchronization,width:130,sortable:false,value:(group:Group)=>group.synchronizationPending?text.pending:text.synchronized}
    ]);
    const pageSize=20;
    function stateLabel(state:string){
        const label=text[state as keyof typeof text];
        return typeof label==='string'?label:state;
    }
    async function loadSettings(){
        loading=true;error='';configurationNoticeDismissed=false;
        try {
            const response=await fetch('/v1/ldap-settings',{cache:'no-store'});
            if(!response.ok)throw new Error();
            settings=await apiData<Settings>(response);
        }catch{error=text.loadFailed;}
        finally{loading=false;}
    }
    async function loadMembers(offset=0){
        if(!selected)return;
        memberController?.abort();memberController=new AbortController();
        const id=selected.id,controller=memberController;
        try{
            const response=await fetch(`/v1/ldap-groups/${id}/members?limit=${pageSize}&offset=${offset}`,{signal:controller.signal});
            if(!response.ok)throw new Error();
            const payload=await response.json();
            if(controller.signal.aborted || selected?.id!==id)return;
            members=payload.data;memberOffset=offset;memberHasMore=payload.meta.hasMore;
        }catch{if(!controller.signal.aborted)modalError=text.loadFailed;}
    }
    async function findIdentities(offset=0){
        identityController?.abort();identityController=new AbortController();
        const controller=identityController;
        try{
            const response=await fetch(`/v1/ldap-identities?limit=${pageSize}&offset=${offset}&search=${encodeURIComponent(identitySearch)}`,{signal:controller.signal});
            if(!response.ok)throw new Error();
            const payload=await response.json();
            if(controller.signal.aborted)return;
            identities=payload.data;identityOffset=offset;identityHasMore=payload.meta.hasMore;identityChoice='';
        }catch{if(!controller.signal.aborted)modalError=text.loadFailed;}
    }
    async function reloadGroup(){
        if(!selected || saving)return;
        detailController?.abort();detailController=new AbortController();
        const controller=detailController;
        detailsLoading=true;modalError='';
        const id=selected.id;
        try{
            const response=await fetch('/v1/ldap-groups/'+id,{cache:'no-store',signal:controller.signal});
            if(!response.ok)throw new Error();
            const group=await apiData<Group>(response);
            if(selected?.id!==id)return;
            selected=group;
            if(mode==='detail'){name=initialName=group.name;description=initialDescription=group.description;}
            await loadMembers();
        }catch{if(!controller.signal.aborted)modalError=text.loadFailed;}
        finally{if(controller===detailController)detailsLoading=false;}
    }
    function open(next:'add'|'detail',group:Group|null=null,trigger:HTMLElement|null=null){
        returnFocus=trigger??(document.activeElement instanceof HTMLElement?document.activeElement:null);
        selected=group;mode=next;modalError='';discard=false;
        name=initialName=group?.name??'';description=initialDescription=group?.description??'';
        members=[];identities=[];identitySearch='';identityChoice='';memberOffset=0;identityOffset=0;
        if(group)void reloadGroup();
    }
    function close(){
        if(saving)return;
        if(mode!=='detail' && dirty){discard=true;return;}
        closeImmediately();
    }
    function closeImmediately(){
        memberController?.abort();identityController?.abort();detailController?.abort();discard=false;mode=null;selected=null;modalError='';
        void tick().then(()=>returnFocus?.focus({preventScroll:true}));
    }
    async function mutation(path:string,method:string,body:unknown){
        const response=await fetch(path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const payload=await response.json();
        if(!response.ok){
            modalError=payload.error?.code==='CONCURRENT_CHANGE'?text.conflict:payload.error?.code==='LDAP_NAME_CONFLICT'?text.nameConflict:text.saveFailed;
            return null;
        }
        return payload.data;
    }
    async function save(event:SubmitEvent){
        event.preventDefault();
        if(saving || !canManage || !name.trim()){if(!name.trim())modalError=text.required;return;}
        saving=true;modalError='';
        try{
            const result=await mutation('/v1/ldap-groups'+(selected?'/'+selected.id:''),selected?'PATCH':'POST',{name:name.trim(),description,...(selected?{expectedVersion:selected.version}:{})});
            if(!result)return;
            closeImmediately();notice=text.saved;await list?.refresh();
        }catch{modalError=text.saveFailed;}
        finally{saving=false;}
    }
    async function remove(){
        if(!selected || saving || !canManage || !confirm(text.deleteConfirm))return;
        saving=true;modalError='';
        try{
            const result=await mutation('/v1/ldap-groups/'+selected.id,'DELETE',{expectedVersion:selected.version});
            if(!result)return;
            closeImmediately();notice=text.deleted;await list?.refresh();
        }catch{modalError=text.saveFailed;}
        finally{saving=false;}
    }
    async function membership(identityId:number,remove=false){
        if(!selected || saving || !canManage)return;
        saving=true;modalError='';
        try{
            const group=await mutation(`/v1/ldap-groups/${selected.id}/members/${identityId}`,remove?'DELETE':'PUT',{expectedVersion:selected.version});
            if(!group)return;
            selected=group;notice=text.memberSaved;await loadMembers();await list?.refresh();
        }catch{modalError=text.saveFailed;}
        finally{saving=false;}
    }
    onMount(()=>{void loadSettings();});
    onDestroy(()=>{memberController?.abort();identityController?.abort();detailController?.abort();});
</script>

<PageTabs embedded bind:active={activeTab} label={text.title} idPrefix="ldap-settings" {tabs} />

{#snippet refreshSettings()}
    <LdapRefreshButton label={text.refresh} disabled={loading} onclick={()=>void loadSettings()} />
{/snippet}

<div id="ldap-settings-status" class="ldap-settings-panel" role="tabpanel" aria-labelledby="ldap-settings-status-tab" hidden={activeTab!=='status'} tabindex="0">
    <FormSection title={text.status} hideTitle action={refreshSettings}>
        <div class="status-content">
            {#if error}<StatusNotice message={error} tone="error" onDismiss={()=>error=''} />{/if}
            {#if loading}<LoadingSpinner label={common.loading} compact />{:else if settings}
                {#if settings.configurationSynchronized===false&&!configurationNoticeDismissed}<StatusNotice message={text.configurationPending} tone="warning" onDismiss={()=>configurationNoticeDismissed=true} />{/if}
                <dl class="app-detail-grid">
                    <div><dt>{text.baseDn}</dt><dd>{settings.baseDn}</dd></div>
                    <div><dt>{text.publicState}</dt><dd>{settings.publicEnabled?text.enabled:text.disabled}</dd></div>
                    <div><dt>{text.storeState}</dt><dd>{settings.credentialStoreConfigured?text.configured:text.unconfigured}</dd></div>
                    <div><dt>{text.storeAvailability}</dt><dd>{settings.credentialStoreAvailable===null?text.unconfigured:settings.credentialStoreAvailable?text.available:text.unavailable}</dd></div>
                    <div><dt>{text.certificate}</dt><dd>{settings.certificateNotAfter?formatTimestamp(settings.certificateNotAfter,$localization):text.unknown}</dd></div>
                    {#each [{label:text.identities,counts:settings.identityCounts,migration:true},{label:text.synchronization,counts:settings.synchronizationCounts},{label:text.operations,counts:settings.credentialOperationCounts}] as {label,counts,migration}}
                        <div>
                            <dt>
                                {#if migration}
                                    <div class="migration-label">
                                        {label}
                                        {#if activeTab==='status'}
                                            <InfoPopover label={text.migrationHelp}>
                                                <ol class="migration-steps">
                                                    {#each text.migrationSteps as step}<li>{step}</li>{/each}
                                                </ol>
                                            </InfoPopover>
                                        {/if}
                                    </div>
                                {:else}{label}{/if}
                            </dt>
                            <dd>{#each Object.entries(counts) as [state,count]}<span class="count">{stateLabel(state)} {count}</span>{/each}</dd>
                        </div>
                    {/each}
                </dl>
            {/if}
        </div>
    </FormSection>
    {#if settings}
        <div class="ldap-configuration-divider">
            <LdapConfigurationSection {settings} {canManage} onSaved={loadSettings}/>
        </div>
    {/if}
</div>

<div id="ldap-settings-groups" class="ldap-settings-panel" role="tabpanel" aria-labelledby="ldap-settings-groups-tab" hidden={activeTab!=='groups'} tabindex="0">
    {#if notice}<StatusNotice message={notice} tone="success" onDismiss={()=>notice=''} />{/if}
    {#snippet actions()}{#if canManage}<AddButton label={text.add} onclick={()=>open('add')} />{/if}{/snippet}
    <MasterList screen="ldapGroups" bind:this={list} endpoint="/v1/ldap-groups" {columns} title={text.groups} listHeading="" description="" initialSortBy="name" minTableWidth={540} headerActions={actions} emptyLabel={text.empty} onDetail={(group,trigger)=>open('detail',group as Group,trigger)} />
</div>

<div id="ldap-settings-service-accounts" class="ldap-settings-panel" role="tabpanel" aria-labelledby="ldap-settings-service-accounts-tab" hidden={activeTab!=='service-accounts'} tabindex="0">
    {#if error}<StatusNotice message={error} tone="error" onDismiss={()=>error=''} />{/if}
    {#if error || (!settings && !loading)}
        {@render refreshSettings()}
    {/if}
    {#if settings}
        <LdapServiceAccountsSection {user} baseDn={settings.baseDn} publicAttributes={settings.publicAttributes}/>
    {:else if loading}
        <LoadingSpinner label={common.loading} compact />
    {/if}
</div>

{#if mode}
    <DetailModal title={mode==='add'?text.add:selected?.name??text.groups} titleId="ldap-group-title" closeLabel={common.close} closeDisabled={saving} {returnFocus} initialFocusSelector={mode==='add'?'#ldap-group-name':'.app-modal-close'} onClose={close}>
        {#if modalError}<StatusNotice message={modalError} tone="error" onDismiss={()=>modalError=''} />{/if}
        {#if detailsLoading}<LoadingSpinner label={common.loading} compact />{/if}
        {#if mode!=='detail'}
            <form class="group-form" onsubmit={save}>
                <FormInput label={text.name} field="ldap-group-name" value={name} required maxlength={128} disabled={saving} onValueChange={value=>name=value} />
                <label>{text.description}<textarea bind:value={description} maxlength="1024" disabled={saving}></textarea></label>
                <div class="actions">
                    {#if selected}<LdapRefreshButton label={text.refresh} onclick={()=>void reloadGroup()} disabled={saving || detailsLoading}/>{/if}
                    <ActionButton onclick={close} disabled={saving}>{common.cancel}</ActionButton>
                    <ActionButton type="submit" variant="primary" disabled={saving || !canManage || !name.trim() || !dirty}>{saving?common.saving:common.saveChanges}</ActionButton>
                </div>
            </form>
        {:else if selected}
            <div class="actions">
                <LdapRefreshButton label={text.refresh} onclick={()=>void reloadGroup()} disabled={saving || detailsLoading}/>
                {#if canManage}<ActionButton onclick={()=>mode='edit'} disabled={saving || detailsLoading}>{common.edit}</ActionButton><ActionButton variant="danger" onclick={()=>void remove()} disabled={saving || detailsLoading}>{common.delete}</ActionButton>{/if}
            </div>
            <dl class="app-detail-grid"><div><dt>{text.name}</dt><dd>{selected.name}</dd></div><div><dt>DN</dt><dd>{selected.dn}</dd></div><div><dt>{text.description}</dt><dd>{selected.description}</dd></div></dl>
            <h3>{text.members}</h3>
            {#if !members.length}<p>{text.noMembers}</p>{:else}<ul class="member-list">{#each members as member (member.identityId)}<li><span>{member.identity.employee.employeeCode} {member.identity.employee.firstName} {member.identity.employee.lastName}</span>{#if canManage}<ActionButton onclick={()=>void membership(member.identityId,true)} disabled={saving || detailsLoading}>{text.removeMember}</ActionButton>{/if}</li>{/each}</ul>{/if}
            <div class="actions"><ActionButton disabled={saving || memberOffset===0} onclick={()=>void loadMembers(memberOffset-pageSize)}>{text.previous}</ActionButton><ActionButton disabled={saving || !memberHasMore} onclick={()=>void loadMembers(memberOffset+pageSize)}>{text.next}</ActionButton></div>
            {#if canManage}
                <form class="group-form" onsubmit={event=>{event.preventDefault();void findIdentities();}}>
                    <FormInput label={text.findEmployee} field="ldap-identity-search" value={identitySearch} maxlength={255} disabled={saving} onValueChange={value=>identitySearch=value} />
                    <ActionButton type="submit" disabled={saving}>{text.search}</ActionButton>
                    <label>{text.chooseEmployee}<select bind:value={identityChoice} disabled={saving}><option value="">{text.chooseEmployee}</option>{#each identities as identity}<option value={identity.id}>{identity.employee.employeeCode} {identity.employee.firstName} {identity.employee.lastName}</option>{/each}</select></label>
                    <div class="actions"><ActionButton disabled={saving || identityOffset===0} onclick={()=>void findIdentities(identityOffset-pageSize)}>{text.previous}</ActionButton><ActionButton disabled={saving || !identityHasMore} onclick={()=>void findIdentities(identityOffset+pageSize)}>{text.next}</ActionButton><ActionButton variant="primary" disabled={saving || !identityChoice} onclick={()=>void membership(Number(identityChoice))}>{text.addMember}</ActionButton></div>
                </form>
            {/if}
        {/if}
    </DetailModal>
    {#if discard}<DiscardChangesDialog onContinue={()=>discard=false} onDiscard={closeImmediately} />{/if}
{/if}

<style>
    .ldap-configuration-divider{
        margin-block-start:var(--sph-space-20px);
        border-block-start:1px solid var(--border);
        padding-block-start:var(--sph-space-16px);
    }
    .migration-label{display:inline-flex;align-items:center;gap:var(--sph-space-6px)}
    .migration-steps{margin:0;padding-inline-start:var(--sph-space-24px);list-style:decimal}
    .migration-steps li + li{margin-top:var(--sph-space-8px)}
    .ldap-settings-panel{min-width:0;padding:var(--sph-space-16px)}.status-content{grid-column:1/-1;min-width:0}.count{display:inline-block;margin-right:var(--sph-space-12px)}.group-form{display:grid;gap:var(--sph-space-16px)}.group-form label{display:grid;gap:var(--sph-space-6px);font-size:var(--font-size-support)}textarea,select{box-sizing:border-box;max-width:100%;width:100%;border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--surface);color:var(--text);font:inherit;padding:var(--sph-space-8px)}textarea{min-height:96px;resize:vertical}.actions{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px);margin-block:var(--sph-space-12px)}.member-list{padding:0;list-style:none}.member-list li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:var(--sph-space-8px);align-items:center;padding-block:var(--sph-space-8px)}dd{overflow-wrap:anywhere}select:focus-visible,textarea:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}
</style>
