<script module lang="ts">
    export type LdapConfiguration={revision:number;publicEnabled:boolean;publicAttributes:string[];posixEnabled:boolean;posixUidStart:number;posixGidStart:number;posixPrimaryGroupId:number|null;posixHomePattern:string;posixShell:string;
        searchSizeLimit:number;searchTimeLimitSeconds:number;connectionLimit:number;pageSizeLimit:number};
</script>

<script lang="ts">
    import StatusSwitch from '#lib/components/StatusSwitch.svelte';
    import {tick} from 'svelte';
    import {apiData} from '#lib/api.js';
    import {localization} from '#lib/localization.js';
    import {localeMessages} from '#lib/locale-messages.js';
    import {ldapSettingsText} from '#lib/ldap-settings-text.js';
    import ActionButton from '#lib/components/ActionButton.svelte';
    import IconActionButton from '#lib/components/IconActionButton.svelte';
    import MenuItemIcon from '#lib/components/MenuItemIcon.svelte';
    import FormInput from '#lib/components/FormInput.svelte';
    import FormSection from '#lib/components/FormSection.svelte';
    import DetailModal from '#lib/components/DetailModal.svelte';
    import DiscardChangesDialog from '#lib/components/DiscardChangesDialog.svelte';
    import StatusNotice from '#lib/components/StatusNotice.svelte';

    let {settings,canManage,onSaved}:{settings:LdapConfiguration;canManage:boolean;onSaved:()=>Promise<void>}=$props();
    let text=$derived(ldapSettingsText[$localization.displayLanguage]);
    let common=$derived(localeMessages[$localization.displayLanguage].common);
    const limits = [
        {key:'searchSizeLimit',field:'ldap-search-size-limit',max:'1000000'},
        {key:'searchTimeLimitSeconds',field:'ldap-search-time-limit',max:'300'},
        {key:'connectionLimit',field:'ldap-connection-limit',max:'10000'},
        {key:'pageSizeLimit',field:'ldap-page-size-limit',max:'500'}
    ] as const;
    let open=$state(false),saving=$state(false),discard=$state(false),searching=$state(false);
    let error=$state(''),saved=$state(false),returnFocus=$state<HTMLElement|null>(null);
    let draft=$state<LdapConfiguration|null>(null),attributes=$state(''),initial=$state('');
    let groupSearch=$state(''),groupOffset=$state(0),groupHasMore=$state(false),groupChoice=$state('');
    let groups=$state<Array<{id:number;name:string}>>([]),selectedGroup=$state<{id:number;name:string}|null>(null);
    let searchGeneration=0;
    let dirty=$derived(Boolean(draft && JSON.stringify({draft,attributes,groupChoice})!==initial));
    async function findGroups(offset=0){
        const generation=++searchGeneration;searching=true;
        try {
            const response=await fetch(`/v1/ldap-groups?limit=20&offset=${offset}&search=${encodeURIComponent(groupSearch)}`,{cache:'no-store'});
            if(!response.ok)throw new Error();
            const payload=await response.json();
            if(generation!==searchGeneration || !open)return;
            groups=payload.data;groupOffset=offset;groupHasMore=payload.meta.hasMore;
        } catch {if(generation===searchGeneration)error=text.loadFailed;}
        finally {if(generation===searchGeneration)searching=false;}
    }
    async function edit(){
        returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
        draft={revision:settings.revision,publicEnabled:settings.publicEnabled,publicAttributes:[...settings.publicAttributes],posixEnabled:settings.posixEnabled,
            posixUidStart:settings.posixUidStart,posixGidStart:settings.posixGidStart,posixPrimaryGroupId:settings.posixPrimaryGroupId,posixHomePattern:settings.posixHomePattern,posixShell:settings.posixShell,
            searchSizeLimit:settings.searchSizeLimit,searchTimeLimitSeconds:settings.searchTimeLimitSeconds,connectionLimit:settings.connectionLimit,pageSizeLimit:settings.pageSizeLimit};
        attributes=settings.publicAttributes.join(', ');groupChoice=String(settings.posixPrimaryGroupId??'');
        initial=JSON.stringify({draft,attributes,groupChoice});error='';saved=false;discard=false;groupSearch='';groups=[];selectedGroup=null;open=true;
        if(settings.posixPrimaryGroupId){
            try {
                const response=await fetch('/v1/ldap-groups/'+settings.posixPrimaryGroupId,{cache:'no-store'});
                if(response.ok)selectedGroup=await apiData<{id:number;name:string}>(response);
            } catch {error=text.loadFailed;}
        }
        if(open)await findGroups();
    }
    function close(){if(saving)return;if(dirty){discard=true;return;}open=false;searchGeneration++;}
    async function cancel(){discard=false;open=false;searchGeneration++;await tick();returnFocus?.focus();}
    async function save(event:SubmitEvent){
        event.preventDefault();if(!draft || saving)return;
        saving=true;error='';
        try {
            const response=await fetch('/v1/ldap-settings',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({...draft,expectedRevision:draft.revision,revision:undefined,
                publicAttributes:attributes.split(',').map(value=>value.trim()).filter(Boolean),posixPrimaryGroupId:groupChoice?Number(groupChoice):null})});
            const payload=await response.json();
            if(!response.ok){
                const code=payload.error?.code??payload.code;
                error=code==='CONCURRENT_CHANGE'?text.conflict:code==='LDAP_POSIX_INCOMPATIBLE_NAMES'?text.posixNames:code==='LDAP_POSIX_PRIMARY_GROUP'?text.posixPrimaryRequired:response.status===400?text.configurationInvalid:text.saveFailed;
                return;
            }
            open=false;searchGeneration++;saved=true;await onSaved();await tick();returnFocus?.focus();
        } catch {error=text.saveFailed;}
        finally {saving=false;}
    }
</script>

{#snippet editAction()}
    <IconActionButton id="ldap-configuration-edit" size="small" title={common.edit} aria-label={common.edit} onclick={()=>void edit()}>
        <MenuItemIcon name="edit" />
    </IconActionButton>
{/snippet}

<FormSection title={text.configuration} action={canManage ? editAction : undefined}>
    <div class="configuration-content">
        {#if saved}<StatusNotice message={text.configurationSaved} tone="success" onDismiss={()=>saved=false}/>{/if}
        <dl class="app-detail-grid">
            <div><dt id="ldap-label-posix" tabindex="-1">{text.posix}</dt><dd>{settings.posixEnabled?text.enabled:text.disabled}</dd></div>
            {#each limits as {key}}
                <div><dt id={"ldap-label-"+key} tabindex="-1">{text[key]}</dt><dd>{settings[key]}</dd></div>
            {/each}
        </dl>
    </div>
</FormSection>

{#if open && draft}
    {@const values = draft}
    {#snippet publicationToggle()}
        <div class="setting-switch">
            <span>{text.publicState}</span>
            <StatusSwitch id="ldap-public-enabled" label={text.publicState} checked={values.publicEnabled} disabled={saving} onclick={()=>{values.publicEnabled=!values.publicEnabled;}}/>
        </div>
    {/snippet}
    {#snippet posixToggle()}
        <div class="setting-switch">
            <span>{text.posix}</span>
            <StatusSwitch id="ldap-posix-enabled" label={text.posix} checked={values.posixEnabled} disabled={saving} onclick={()=>{values.posixEnabled=!values.posixEnabled;}}/>
        </div>
    {/snippet}
    {#snippet actions()}
        <ActionButton type="submit" form="ldap-configuration-form" variant="primary" disabled={saving || !dirty}>{saving?common.saving:common.saveChanges}</ActionButton>
        <ActionButton type="button" disabled={saving} onclick={()=>{if(dirty)close();else void cancel();}}>{common.cancel}</ActionButton>
    {/snippet}
    <DetailModal title={text.configuration} titleId="ldap-configuration-title" closeLabel={common.close} closeDisabled={saving} {returnFocus} initialFocusSelector="#ldap-public-enabled" {actions} onClose={close}>
        <form id="ldap-configuration-form" class="configuration-form" onsubmit={save}>
            {#if error}<StatusNotice message={error} tone="error" onDismiss={()=>error=''}/>{/if}
            <FormSection title={text.publicationHeading} framed columns={2} action={publicationToggle}>
                <label class="wide">{text.attributes}<textarea id="ldap-public-attributes" bind:value={attributes} disabled={saving} required></textarea></label>
                {#each limits as {key,field,max}}
                    <FormInput label={text[key]} {field} type="number" min="1" {max} step="1" value={values[key] ? String(values[key]) : ''} required disabled={saving} onValueChange={value=>{values[key]=Number(value);}}/>
                {/each}
                <p class="wide configuration-help">{text.applyLimits}</p>
            </FormSection>

            <FormSection title={text.posixHeading} framed columns={2} action={posixToggle}>
                <p class="wide configuration-help">{text.posixNames}</p>
                <FormInput label={text.posixUidStart} field="ldap-posix-uid-start" type="number" min="10000" max="2147483647" step="1" value={String(values.posixUidStart)} required disabled={saving} onValueChange={value=>{values.posixUidStart=Number(value);}}/>
                <FormInput label={text.posixGidStart} field="ldap-posix-gid-start" type="number" min="10000" max="2147483647" step="1" value={String(values.posixGidStart)} required disabled={saving} onValueChange={value=>{values.posixGidStart=Number(value);}}/>
                <FormInput label={text.posixHome} field="ldap-posix-home" value={values.posixHomePattern} maxlength={1024} required disabled={saving} onValueChange={value=>{values.posixHomePattern=value;}}/>
                <FormInput label={text.posixShell} field="ldap-posix-shell" value={values.posixShell} maxlength={255} required disabled={saving} onValueChange={value=>{values.posixShell=value;}}/>
                <div class="group-search">
                    <FormInput label={text.findGroup} field="ldap-posix-group-search" value={groupSearch} disabled={saving || searching} onValueChange={value=>groupSearch=value}/>
                    <ActionButton type="button" disabled={saving || searching} onclick={()=>void findGroups()}>{text.search}</ActionButton>
                </div>
                <div class="primary-group">
                    <label>{text.posixPrimary}<select id="ldap-posix-primary" bind:value={groupChoice} disabled={saving} required={values.posixEnabled} onchange={()=>selectedGroup=groups.find(group=>String(group.id)===groupChoice)??selectedGroup}>
                        <option value="">{text.chooseGroup}</option>
                        {#if selectedGroup && !groups.some(group=>group.id===selectedGroup!.id)}<option value={String(selectedGroup.id)}>{selectedGroup.name}</option>{/if}
                        {#each groups as group}<option value={String(group.id)}>{group.name}</option>{/each}
                    </select></label>
                    {#if groupOffset>0 || groupHasMore}
                        <div class="group-pages">
                            <ActionButton type="button" disabled={saving || searching || groupOffset===0} onclick={()=>void findGroups(groupOffset-20)}>{text.previous}</ActionButton>
                            <ActionButton type="button" disabled={saving || searching || !groupHasMore} onclick={()=>void findGroups(groupOffset+20)}>{text.next}</ActionButton>
                        </div>
                    {/if}
                </div>
            </FormSection>
        </form>
    </DetailModal>
{/if}
{#if discard}<DiscardChangesDialog onDiscard={()=>void cancel()} onContinue={()=>discard=false}/>{/if}

<style>
    .configuration-content{grid-column:1/-1;min-width:0}
    .configuration-form{display:grid;min-width:0}
    .configuration-form > :global(.app-form-section--framed){
        gap:var(--sph-space-12px);
        padding:var(--sph-space-14px);
    }
    .configuration-form :global(.app-form-section-grid){
        row-gap:var(--sph-space-10px);
    }
    .configuration-form label{display:grid;gap:var(--sph-space-6px);min-width:0;font-size:var(--font-size-support);font-weight:var(--sph-weight-500)}
    .configuration-help{margin:0;color:var(--text-secondary);font-size:var(--font-size-support);overflow-wrap:anywhere}
    .setting-switch{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:var(--sph-space-8px);font-size:var(--font-size-support)}
    .group-search{display:grid;min-width:0;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:var(--sph-space-8px)}
    .primary-group{min-width:0}
    .group-pages{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--sph-space-8px);margin-block-start:var(--sph-space-8px)}
    textarea,select{box-sizing:border-box;width:100%;max-width:100%;border:1px solid var(--border);border-radius:var(--sph-radius-4px);background:var(--surface);color:var(--text);font:inherit;padding:var(--sph-space-8px)}
    textarea{min-height:64px;resize:vertical}
    select{height:36px;padding-block:0;padding-inline:var(--sph-space-8px)}
    select:focus-visible,textarea:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}
</style>
