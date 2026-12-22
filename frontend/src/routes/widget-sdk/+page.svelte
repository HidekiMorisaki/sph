<script lang="ts">
 import {page} from '$app/state';
 import AssetManagementShell from '#lib/components/AssetManagementShell.svelte';
 import GuideInline from '#lib/components/GuideInline.svelte';
 import StatusNotice from '#lib/components/StatusNotice.svelte';
 import ModalActionButton from '#lib/components/ModalActionButton.svelte';
 import {localization} from '#lib/localization.js';
 import {parseGuide,type GuideBlock} from '#lib/guide-markdown.js';
 let ja=$derived($localization.displayLanguage==='ja');
 let storage=$derived(page.url.searchParams.get('document')==='storage');
 let guidePath=$derived(storage
  ? (ja?'/widget-storage.ja.md':'/widget-storage.md')
  : (ja?'/widget-sdk.md?v=2':'/widget-sdk.en.md'));
 let title=$derived(storage?(ja?'ウィジェット保存仕様':'Widget storage guide'):(ja?'ウィジェットSDK・配布手順':'Widget SDK and distribution guide'));
 let blocks=$state<GuideBlock[]>([]),loading=$state(true),failed=$state(false),retry=$state(0);
 let headings=$derived(blocks.filter(block=>block.kind==='heading'&&block.level>1));
 $effect(()=>{
  const path=guidePath;retry;
  const controller=new AbortController();loading=true;failed=false;blocks=[];
  void fetch(path,{cache:'no-store',signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('Guide unavailable');const parsed=parseGuide(await response.text());if(!parsed.some(block=>block.kind==='heading'))throw Error('Invalid guide');if(!controller.signal.aborted)blocks=parsed;}).catch(()=>{if(!controller.signal.aborted)failed=true;}).finally(()=>{if(!controller.signal.aborted)loading=false;});
  return()=>controller.abort();
 });
</script>
<AssetManagementShell {title}>
 <div class="guide-page" id="guide-top">
  <nav class="guide-toolbar" aria-label={ja?'開発資料':'Development guides'}>
   <a href="/widget-editor">{ja?'ウィジェット開発へ':'Widget editor'}</a>
   <a href="/widget-sdk" aria-current={!storage?'page':undefined}>SDK</a>
   <a href="/widget-sdk?document=storage" aria-current={storage?'page':undefined}>{ja?'保存仕様':'Storage'}</a>
   <a href={guidePath} download>{ja?'Markdownをダウンロード':'Download Markdown'}</a>
  </nav>
  {#if loading}<p role="status">{ja?'資料を読み込み中…':'Loading guide…'}</p>
  {:else if failed}<StatusNotice message={ja?'資料を読み込めませんでした。再試行してください。':'Unable to load the guide. Please retry.'} tone="error" onDismiss={()=>retry++}/><ModalActionButton label={ja?'再試行':'Retry'} onclick={()=>retry++}/>
  {:else}
   <div class="guide-layout">
    <nav class="guide-toc" aria-label={ja?'目次':'Contents'}><h2>{ja?'目次':'Contents'}</h2><ul>{#each headings as heading}{#if heading.kind==='heading'}<li class:subheading={heading.level>2}><a href={'#'+heading.id}><GuideInline text={heading.text}/></a></li>{/if}{/each}</ul></nav>
    <article class="guide-content" aria-label={title}>
     {#each blocks as block}
      {#if block.kind==='heading'}
       {#if block.level===1}<h1 id={block.id}>{block.text}</h1>{:else if block.level===2}<h2 id={block.id}>{block.text}</h2>{:else}<h3 id={block.id}>{block.text}</h3>{/if}
      {:else if block.kind==='paragraph'}<p><GuideInline text={block.text}/></p>
      {:else if block.kind==='code'}<pre aria-label={block.language||'Code'}><code>{block.text}</code></pre>
      {:else if block.kind==='list'}{#if block.ordered}<ol>{#each block.items as item}<li><GuideInline text={item}/></li>{/each}</ol>{:else}<ul>{#each block.items as item}<li><GuideInline text={item}/></li>{/each}</ul>{/if}
      {:else if block.kind==='table'}<div class="guide-table" role="region" aria-label={ja?'仕様表':'Specification table'}><table><thead><tr>{#each block.headers as header}<th scope="col"><GuideInline text={header}/></th>{/each}</tr></thead><tbody>{#each block.rows as row}<tr>{#each row as cell}<td><GuideInline text={cell}/></td>{/each}</tr>{/each}</tbody></table></div>
      {/if}
     {/each}
     <p class="guide-back"><a href="#guide-top">{ja?'ページ先頭へ':'Back to top'}</a></p>
    </article>
   </div>
  {/if}
 </div>
</AssetManagementShell>
<style>
 .guide-page{min-width:0;max-width:1400px;margin:0 auto}.guide-toolbar{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px) var(--sph-space-20px);padding:var(--sph-space-16px);margin-bottom:var(--sph-space-16px);border:1px solid var(--border);border-radius:var(--sph-radius-7px);background:var(--surface)}.guide-toolbar a{display:inline-flex;align-items:center;min-height:36px}.guide-toolbar [aria-current=page]{font-weight:var(--sph-weight-600);color:var(--text)}.guide-layout{display:grid;grid-template-columns:220px minmax(0,1fr);align-items:start;gap:var(--sph-space-16px)}.guide-toc,.guide-content{min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:var(--sph-radius-7px);padding:var(--sph-space-20px)}.guide-toc{position:sticky;top:88px}.guide-toc h2{font-size:var(--font-size-section);margin:0 0 var(--sph-space-12px)}.guide-toc ul{list-style:none;margin:0;padding:0}.guide-toc li+li{margin-top:var(--sph-space-8px)}.guide-toc li.subheading{padding-left:var(--sph-space-12px)}.guide-toc a{display:block;overflow-wrap:anywhere;line-height:var(--sph-leading-1-6)}.guide-content{line-height:var(--sph-leading-1-8);overflow-wrap:anywhere}.guide-content h1{font-size:var(--sph-type-24px);margin:0 0 var(--sph-space-20px);line-height:var(--sph-leading-1-5)}.guide-content h2{font-size:var(--sph-type-20px);margin:var(--sph-space-32px) 0 var(--sph-space-12px)}.guide-content h3{font-size:var(--sph-type-18px);margin:var(--sph-space-24px) 0 var(--sph-space-12px)}.guide-content :is(h1,h2,h3){scroll-margin-top:100px}.guide-content p{margin:var(--sph-space-12px) 0}.guide-content li+li{margin-top:var(--sph-space-8px)}.guide-content pre{max-width:100%;overflow:auto;padding:var(--sph-space-16px);background:var(--surface-secondary);border:1px solid var(--border);border-radius:var(--sph-radius-4px);line-height:var(--sph-leading-1-6);font-size:var(--sph-type-14px);white-space:pre-wrap;overflow-wrap:anywhere}.guide-content :global(code){font-family:var(--sph-font-family-mono);font-size:var(--sph-type-94em)}.guide-content :global(p code),.guide-content :global(li code),.guide-content :global(td code){background:var(--surface-secondary);border-radius:var(--sph-radius-3px);padding:var(--sph-space-1px) var(--sph-space-3px)}.guide-page :global(a){color:var(--text-secondary);text-underline-offset:3px}.guide-page :global(a:focus-visible){outline:2px solid var(--action-primary);outline-offset:3px}.guide-table{max-width:100%;overflow:auto;margin:var(--sph-space-16px) 0;border:1px solid var(--border);border-radius:var(--sph-radius-4px)}.guide-table table{border-collapse:collapse;width:100%;font-size:var(--font-size-body)}.guide-table th,.guide-table td{padding:var(--sph-space-12px);text-align:left;vertical-align:top;border-bottom:1px solid var(--border)}.guide-table th{background:var(--surface-secondary);font-weight:var(--sph-weight-600)}.guide-table tr:last-child td{border-bottom:0}.guide-back{padding-top:var(--sph-space-20px);border-top:1px solid var(--border)}
 @media(max-width:1000px){.guide-layout{grid-template-columns:minmax(0,1fr)}.guide-toc{position:static}.guide-toc ul{display:flex;flex-wrap:wrap;gap:var(--sph-space-8px) var(--sph-space-20px)}.guide-toc li+li{margin:0}.guide-toc li.subheading{padding-left:0}.guide-content,.guide-toc{padding:var(--sph-space-16px)}.guide-toolbar a{min-height:44px}.guide-content h1{font-size:var(--sph-type-22px)}}
</style>
