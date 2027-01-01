<script lang="ts">
    import LdapRefreshButton from './LdapRefreshButton.svelte';
    import {tick,onDestroy} from 'svelte';
    import {apiData} from '#lib/api.js';
    import {canOperate,type SessionUser} from '#lib/auth.js';
    import {localization} from '#lib/localization.js';
    import {localeMessages} from '#lib/locale-messages.js';
    import {ldapSettingsText} from '#lib/ldap-settings-text.js';
    import {formSnapshot} from '#lib/modalForm.js';
    import MasterList from '#lib/components/MasterList.svelte';
    import DetailModal from '#lib/components/DetailModal.svelte';
    import DiscardChangesDialog from '#lib/components/DiscardChangesDialog.svelte';
    import FormInput from '#lib/components/FormInput.svelte';
    import AddButton from '#lib/components/AddButton.svelte';
    import ActionButton from '#lib/components/ActionButton.svelte';
    import StatusNotice from '#lib/components/StatusNotice.svelte';
    let {user,baseDn,publicAttributes}:{user:SessionUser;baseDn:string;publicAttributes:string[]}=$props();
    let text=$derived(ldapSettingsText[$localization.displayLanguage]);
    let common=$derived(localeMessages[$localization.displayLanguage].common);
    let canManage=$derived(canOperate(user,'system.ldap.manage'));
    type Account={id:number;name:string;description:string;dn:string;enabled:boolean;searchBaseDn:string;publicAttributes:string[];proxyTargetKeys:string[];version:string;credentialVersion:number;synchronizationPending:boolean;pendingCredentialOperation:{operationKey:string;previousVersion:number}|null};
    const empty=()=>({name:'',description:'',enabled:false,searchBaseDn:baseDn,publicAttributes:[...publicAttributes],proxyTargetKeys:''});
    let form=$state(empty()),initial=$state(''),password=$state(''),operationKey=$state('');
    let mode=$state<'add'|'detail'|'edit'|'secret'|null>(null),selected=$state<Account|null>(null);
    let saving=$state(false),loading=$state(false),discard=$state(false),error=$state(''),notice=$state('');
    let list=$state<MasterList>(),returnFocus=$state<HTMLElement|null>(null),addButton=$state<HTMLButtonElement>();
    let controller:AbortController|undefined;
    let dirty=$derived(mode==='secret'?Boolean(password):formSnapshot(form)!==initial);
    let columns=$derived([
        {key:'name',label:text.serviceName,width:180,value:(account:Account)=>account.name},
        {key:'enabled',label:text.publicState,width:100,sortable:false,value:(account:Account)=>account.enabled?text.enabled:text.disabled},
        {key:'searchBaseDn',label:text.searchBase,width:240,sortable:false,value:(account:Account)=>account.searchBaseDn},
        {key:'synchronizationPending',label:text.synchronization,width:130,sortable:false,value:(account:Account)=>account.synchronizationPending?text.pending:text.synchronized}
    ]);
    function fields(account:Account){return {name:account.name,description:account.description,enabled:account.enabled,searchBaseDn:account.searchBaseDn,publicAttributes:[...account.publicAttributes],proxyTargetKeys:(account.proxyTargetKeys??[]).join('\n')};}
    function open(next:'add'|'detail',account:Account|null=null,trigger:HTMLElement|null=null){
        controller?.abort();returnFocus=trigger??(document.activeElement instanceof HTMLElement?document.activeElement:null);
        selected=account;mode=next;form=account?fields(account):empty();initial=formSnapshot(form);password='';operationKey='';discard=false;error='';
        if(account)void reload();
    }
    function close(){if(saving)return;if(mode!=='detail'&&dirty){discard=true;return;}closeImmediately();}
    function closeImmediately(){
        controller?.abort();password='';operationKey='';discard=false;mode=null;selected=null;error='';
        void tick().then(()=>{const target=returnFocus?.isConnected?returnFocus:addButton;target?.focus({preventScroll:true});});
    }
    async function reload(){
        if(!selected||saving)return;
        controller?.abort();controller=new AbortController();const request=controller,id=selected.id;loading=true;error='';
        try{
            const response=await fetch('/v1/ldap-service-accounts/'+id,{cache:'no-store',signal:request.signal});
            if(!response.ok)throw new Error();
            const account=await apiData<Account>(response);
            if(request.signal.aborted||selected?.id!==id)return;
            selected=account;
            if(mode==='detail'){form=fields(account);initial=formSnapshot(form);}
        }catch{if(!request.signal.aborted)error=text.loadFailed;}
        finally{if(controller===request)loading=false;}
    }
    async function mutate(path:string,method:string,body:unknown){
        const response=await fetch(path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const payload=await response.json();
        if(!response.ok){
            const code=payload.error?.code;
            error=({CONCURRENT_CHANGE:text.conflict,OPERATION_CONFLICT:text.conflict,PASSWORD_REUSED:text.passwordReused,PASSWORD_UNSUPPORTED:text.passwordUnsupported,DIRECTORY_NOT_READY:text.directoryPending,LDAP_NAME_CONFLICT:text.nameConflict,LDAP_PROXY_TARGETS_INVALID:text.proxyTargetsInvalid} as Record<string,string>)[code]??text.saveFailed;
            return null;
        }
        return payload.data;
    }
    async function save(event:SubmitEvent){
        event.preventDefault();if(saving||!canManage)return;saving=true;error='';
        try{
            const path='/v1/ldap-service-accounts'+(selected?'/'+selected.id:'');
            const changes:Record<string,unknown>={...form,name:form.name.trim()};
            if(selected){
                const current=fields(selected);
                for(const key of Object.keys(current) as Array<keyof typeof current>){
                    if(formSnapshot(changes[key])===formSnapshot(current[key]))delete changes[key];
                }
                changes.expectedVersion=selected.version;
            }
            if ('proxyTargetKeys' in changes) changes.proxyTargetKeys=form.proxyTargetKeys.split(/\s+/u).filter(Boolean);
            const result=mode==='secret'&&selected
                ?await mutate(path+'/credential-operations','POST',{password,operationKey,expectedCredentialVersion:selected.pendingCredentialOperation?.previousVersion??selected.credentialVersion})
                :await mutate(path,selected?'PATCH':'POST',changes);
            if(!result)return;
            notice=mode==='secret'?text.secretSaved:text.serviceSaved;closeImmediately();await list?.refresh();
        }catch{error=text.saveFailed;}
        finally{saving=false;}
    }
    async function remove(){
        if(!selected||saving||!canManage||!confirm(text.serviceDeleteConfirm))return;saving=true;error='';
        try{
            const result=await mutate('/v1/ldap-service-accounts/'+selected.id,'DELETE',{expectedVersion:selected.version});
            if(!result)return;
            closeImmediately();notice=text.serviceDeleted;await list?.refresh();addButton?.focus();
        }catch{error=text.saveFailed;}
        finally{saving=false;}
    }
    function editSecret(){
        if(!selected)return;
        operationKey=selected.pendingCredentialOperation?.operationKey??crypto.randomUUID();password='';error='';mode='secret';
        void tick().then(()=>document.getElementById('ldap-service-password')?.focus());
    }
    onDestroy(()=>{controller?.abort();password='';});
</script>

<section class="ldap-service-accounts" aria-label={text.serviceAccounts}>
{#if notice}<StatusNotice message={notice} tone="success" onDismiss={()=>notice=''} />{/if}
{#snippet actions()}{#if canManage}<AddButton bind:element={addButton} label={text.addService} onclick={()=>open('add')} />{/if}{/snippet}
<MasterList screen="ldapServiceAccounts" bind:this={list} endpoint="/v1/ldap-service-accounts" {columns} title={text.serviceAccounts} listHeading="" description="" initialSortBy="name" minTableWidth={580} headerActions={actions} emptyLabel={text.noServices} onDetail={(account,trigger)=>open('detail',account as Account,trigger)} />
{#if mode}
    <DetailModal title={mode==='add'?text.addService:mode==='secret'?text.changeSecret:selected?.name??text.serviceAccounts} titleId="ldap-service-title" closeLabel={common.close} closeDisabled={saving} {returnFocus} initialFocusSelector={mode==='secret'?'#ldap-service-password':mode==='detail'?'.app-modal-close':'#ldap-service-name'} onClose={close}>
        {#if error}<StatusNotice message={error} tone="error" onDismiss={()=>error=''} />{/if}
        {#if mode==='detail'&&selected}
            <div class="actions"><LdapRefreshButton label={text.refresh} disabled={saving||loading} onclick={()=>void reload()}/>{#if canManage}<ActionButton disabled={saving||loading} onclick={()=>mode='edit'}>{common.edit}</ActionButton><ActionButton disabled={saving||loading||selected.synchronizationPending} onclick={editSecret}>{text.changeSecret}</ActionButton><ActionButton variant="danger" disabled={saving||loading} onclick={()=>void remove()}>{common.delete}</ActionButton>{/if}</div>
            {#if selected.synchronizationPending}<p>{text.directoryPending}</p>{/if}{#if selected.pendingCredentialOperation}<p>{text.secretPending}</p>{/if}
            <dl class="app-detail-grid"><div><dt>DN</dt><dd>{selected.dn}</dd></div><div><dt>{text.searchBase}</dt><dd>{selected.searchBaseDn}</dd></div><div><dt>{text.attributes}</dt><dd>{selected.publicAttributes.join(', ')}</dd></div><div><dt>{text.proxyTargets}</dt><dd>{(selected.proxyTargetKeys??[]).join(', ') || '—'}</dd></div><div><dt>{text.description}</dt><dd>{selected.description}</dd></div><div><dt>{text.publicState}</dt><dd>{selected.enabled?text.enabled:text.disabled}</dd></div></dl>
        {:else}
            <form class="service-form" onsubmit={save}>
                {#if mode==='secret'}
                    <label for="ldap-service-password">{text.newPassword}<input id="ldap-service-password" type="password" autocomplete="new-password" required minlength="12" maxlength="1024" bind:value={password} disabled={saving} aria-describedby="ldap-service-password-policy" /></label><p id="ldap-service-password-policy">{text.passwordPolicy}</p>
                {:else}
                    <FormInput label={text.serviceName} field="ldap-service-name" value={form.name} required maxlength={128} disabled={saving} onValueChange={value=>form.name=value}/>
                    <label>{text.description}<textarea bind:value={form.description} maxlength="1024" disabled={saving}></textarea></label>
                    <FormInput label={text.searchBase} field="ldap-service-base" value={form.searchBaseDn} required maxlength={1024} disabled={saving} onValueChange={value=>form.searchBaseDn=value}/>
                    <fieldset disabled={saving}><legend>{text.attributes}</legend><div class="attributes">{#each [...new Set([...publicAttributes,...form.publicAttributes])] as attribute}<label class="choice"><input type="checkbox" checked={form.publicAttributes.includes(attribute)} onchange={event=>form.publicAttributes=event.currentTarget.checked?[...form.publicAttributes,attribute]:form.publicAttributes.filter(value=>value!==attribute)}/>{attribute}</label>{/each}</div></fieldset>
                    <label for="ldap-service-proxy-targets">{text.proxyTargets}
                        <textarea id="ldap-service-proxy-targets" aria-describedby="ldap-service-proxy-help" bind:value={form.proxyTargetKeys} maxlength="1900" disabled={saving}></textarea>
                    </label>
                    <p id="ldap-service-proxy-help">{text.proxyTargetsHelp}</p>
                    <label class="choice"><input type="checkbox" bind:checked={form.enabled} disabled={saving}/>{text.serviceEnabled}</label>
                {/if}
                <div class="actions">{#if selected&&mode!=='secret'}<LdapRefreshButton label={text.refresh} disabled={saving||loading} onclick={()=>void reload()}/>{/if}<ActionButton disabled={saving} onclick={close}>{common.cancel}</ActionButton><ActionButton type="submit" variant="primary" disabled={saving||!dirty||!canManage||(mode!=='secret'&&!form.publicAttributes.length)}>{saving?common.saving:common.saveChanges}</ActionButton></div>
            </form>
        {/if}
    </DetailModal>
    {#if discard}<DiscardChangesDialog onContinue={()=>discard=false} onDiscard={closeImmediately}/>{/if}
{/if}
</section>
<style>
    .service-form{display:grid;gap:var(--sph-space-16px)}.service-form label{display:grid;gap:var(--sph-space-6px);font-size:var(--font-size-support)}.service-form input:not([type='checkbox']),textarea{box-sizing:border-box;width:100%;min-width:0;border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--surface);color:var(--text);font:inherit;padding:var(--sph-space-8px)}textarea{min-height:96px;resize:vertical}.service-form .choice{display:flex;align-items:center;gap:var(--sph-space-8px);min-height:44px}.attributes{display:flex;flex-wrap:wrap;gap:var(--sph-space-12px)}fieldset{border:1px solid var(--border);min-width:0}.actions{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px);margin-block:var(--sph-space-12px)}dd{overflow-wrap:anywhere}input:focus-visible,textarea:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}
</style>
