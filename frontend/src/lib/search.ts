export type SearchTarget = 'employees' | 'books' | 'assets' | 'workflows' | 'teams' | 'skills' | 'clients' | 'engagements' | 'projects' | 'projectTickets' | 'projectMembers';
export type SearchRule = { kind:'rule'; field:string; operator:string; value?:string|number|boolean|Array<string|number> };
export type SearchGroup = { kind:'group'; mode:'all'|'any'; context?:string; match?:'some'|'none'; children:SearchNode[] };
export type SearchNode = SearchRule|SearchGroup;
export type SearchDefinition = {schemaVersion:1;keyword:string;conditions:SearchGroup;sortBy:string;sortOrder:'asc'|'desc';limit:number;options:Record<string,string|boolean>};
export type SearchState = {definition:SearchDefinition;version:number;initializing:boolean;loading:boolean;success:boolean;total:number;error:boolean;visibleSearch?:string;searchLocale?:string};
export type SearchField = {code:string;label:{en:string;ja:string};type:'string'|'number'|'date'|'datetime'|'boolean'|'choice';maxLength:number;multiple?:boolean;unsetMode?:'value'|'relation';choices?:string[];operators:string[];options?:Array<{value:string;label:string}>};
export type SearchContext = {code:string;label:{en:string;ja:string};category:string;related:boolean;private:boolean;scope:string;fields:SearchField[]};
export type SavedFilter = {id:number;target:SearchTarget;name:string;definition:SearchDefinition;revision:number};
export const emptyGroup=():SearchGroup=>({kind:'group',mode:'all',children:[]});
export const initialSearch=(target:SearchTarget):SearchState=>({definition:{schemaVersion:1,keyword:'',conditions:emptyGroup(),sortBy:target==='projectMembers'?'lastName':target==='projectTickets'?'updatedAt':target==='workflows'?'updatedAt':target==='employees'?'employee':target==='assets'?'assetTag':'name',sortOrder:target==='workflows'||target==='projectTickets'?'desc':'asc',limit:target==='projectTickets'?100:10,options:{}},version:0,initializing:true,loading:true,success:false,total:0,error:false});
export function ruleCount(node:SearchNode):number {return node.kind==='rule'?1:node.children.reduce((sum,child)=>sum+ruleCount(child),0);}
export const searchMessages={
 ja:{participants:'関係者',hardware:'ハードウェア',placement:'配置・現在の使用者',network:'ネットワーク',minimum:'下限',maximum:'上限',ageUnit:'歳',collapseSearch:'検索カードを折りたたむ',expandSearch:'検索カードを展開する',commonFilters:'キーワード・絞り込み',expressions:'条件式・関連データ',simple:'簡易検索',from:'開始',until:'終了',notSpecified:'指定なし',notSet:'未設定',contains:'部分一致',contact:'住所・連絡先',account:'アカウント',management:'登録・更新情報',extraConditions:'条件式・関連データの追加条件',search:'検索',keyword:'キーワード',clear:'クリア',advanced:'詳細検索',saved:'保存済みフィルター',none:'選択してください',save:'条件を保存',saveModeLabel:'保存方法',manage:'フィルターを管理',dirty:'未適用の変更あり',applyFirst:'検索してから保存してください',summary:'適用済み',conditions:'条件',results:'件',all:'すべて一致（AND）',any:'いずれか一致（OR）',some:'条件を満たす関連がある',noRelated:'条件を満たす関連がない',add:'条件を追加',addGroup:'グループを追加',remove:'条件を削除',category:'カテゴリー',related:'関連データ',field:'検索項目',operator:'演算子',value:'値',to:'～',newFilter:'新規保存',updateFilter:'選択したフィルターの条件を更新',rename:'名前を変更',delete:'削除',name:'フィルター名',cancel:'キャンセル',close:'閉じる',confirmDiscard:'未適用の検索条件を破棄しますか？',confirmDelete:'この保存フィルターを削除しますか？',failed:'操作できませんでした。権限・条件を確認して再試行してください。',filterLimitReached:'保存件数が上限に達しています。保存済みフィルターを削除することで新規保存が可能になります。',conflict:'フィルターが更新されています。一覧を更新して再試行してください。',invalid:'使用できない条件があります。条件を確認してください。',savedOk:'フィルターを保存しました。',deletedOk:'フィルターを削除しました。',scope:'閲覧できる現在の関連データを対象に検索します。',private:'本人のみ',days:'今日からの相対日数',dateTime:'日時は個人設定のタイムゾーンを使用します。',yes:'はい',no:'いいえ',empty:'保存済みフィルターはありません。',basic:'基本情報',organization:'所属・雇用',workforce:'スキル・案件',assets:'IT資産',software:'ソフトウェア',books:'書籍',other:'その他',bibliography:'書誌',inventory:'現物・配置',circulation:'貸出・予約',purchases:'購入依頼',saving:'保存中…',limit:'条件は50件、グループは深さ3までです。',refresh:'再読み込み'},
 en:{participants:'Participants',hardware:'Hardware',placement:'Location and current assignee',network:'Network',minimum:'Minimum',maximum:'Maximum',ageUnit:'years',collapseSearch:'Collapse search card',expandSearch:'Expand search card',commonFilters:'Keyword and quick filters',expressions:'Expressions and related data',simple:'Simple search',from:'From',until:'To',notSpecified:'Any',notSet:'Not set',contains:'Contains',contact:'Address and contact',account:'Account',management:'Created and updated',extraConditions:'Additional expressions and related data',search:'Search',keyword:'Keyword',clear:'Clear',advanced:'Advanced search',saved:'Saved filters',none:'Select…',save:'Save filter',saveModeLabel:'Save mode',manage:'Manage filters',dirty:'Unapplied changes',applyFirst:'Search before saving.',summary:'Applied',conditions:'conditions',results:'results',all:'Match all (AND)',any:'Match any (OR)',some:'A related record matches',noRelated:'No related record matches',add:'Add condition',addGroup:'Add group',remove:'Remove condition',category:'Category',related:'Related data',field:'Search field',operator:'Operator',value:'Value',to:'to',newFilter:'Save new filter',updateFilter:'Update selected filter conditions',rename:'Rename',delete:'Delete',name:'Filter name',cancel:'Cancel',close:'Close',confirmDiscard:'Discard unapplied search changes?',confirmDelete:'Delete this saved filter?',failed:'Unable to complete the operation. Check permissions and conditions, then retry.',filterLimitReached:'The saved filter limit has been reached. Delete a saved filter to save a new one.',conflict:'The filter has changed. Reload the list and retry.',invalid:'Some conditions are unavailable. Review the conditions.',savedOk:'Filter saved.',deletedOk:'Filter deleted.',scope:'Search covers current related data you can view.',private:'Only yourself',days:'Days relative to today',dateTime:'Dates and times use your personal time zone.',yes:'Yes',no:'No',empty:'No saved filters.',basic:'Basic information',organization:'Organization and employment',workforce:'Skills and engagements',assets:'IT assets',software:'Software',books:'Books',other:'Other',bibliography:'Bibliography',inventory:'Copies and locations',circulation:'Loans and reservations',purchases:'Purchase requests',saving:'Saving…',limit:'Up to 50 conditions and 3 group levels.',refresh:'Reload'}
};
export const operatorLabels:Record<string,[string,string]>={allIn:['すべてを含む','Contains all'],eq:['一致','Equals'],ne:['一致しない','Does not equal'],contains:['含む','Contains'],notContains:['含まない','Does not contain'],set:['設定済み','Is set'],unset:['未設定','Is not set'],gt:['より大きい／後','Greater than / after'],gte:['以上／以降','At least / on or after'],lt:['より小さい／前','Less than / before'],lte:['以下／以前','At most / on or before'],between:['範囲（両端含む）','Inclusive range'],in:['いずれかに一致','Is one of'],notIn:['いずれにも一致しない','Is not one of'],relative:['今日からの相対期間','Period relative to today']};
export function zonedDateTime(value:string,timeZone:string):string {
 if(!value)return '';
 let candidate=Date.parse(value+'Z');
 if(!Number.isFinite(candidate))return '';
 const formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let i=0;i<3;i++){const parts=Object.fromEntries(formatter.formatToParts(candidate).map(p=>[p.type,p.value]));candidate+=Date.parse(value+'Z')-Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);}
 return new Date(candidate).toISOString();
}
export function localDateTime(value:string,timeZone:string):string {if(!value||!Number.isFinite(Date.parse(value)))return '';const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;}
const choiceLabels:Record<string,[string,string]>={female:['女性','Female'],male:['男性','Male'],unspecified:['未指定','Unspecified'],JP:['日本','Japan'],US:['米国','United States'],ja:['日本語','Japanese'],en:['英語','English'],global:['全体','Global'],own_branch:['所属拠点','Own branch'],active:['有効','Active'],unprovisioned:['未発行','Unprovisioned'],suspended:['停止','Suspended'],current:['在籍','Current'],retired:['退職済み','Retired'],planned:['予定','Planned'],ended:['終了','Ended'],available:['利用可能','Available'],unavailable:['利用不可','Unavailable'],waiting:['順番待ち','Waiting'],held:['取り置き中','Held'],pending:['依頼中','Pending'],approved:['承認済み','Approved'],ordered:['発注済み','Ordered'],new:['新規','New'],additional:['追加','Additional'],prohibited:['禁止','Prohibited'],optional:['任意','Optional'],required:['必須','Required'],user:['利用者単位','Per user'],device:['端末単位','Per device'],concurrent:['同時利用','Concurrent'],employee:['従業員','Employee'],asset:['IT資産','IT asset'],confirmed:['確認済み','Confirmed'],unverified:['未確認','Unverified']};
export function searchChoiceLabel(value:string,context:string,language:'ja'|'en') {if(context==='ticket'){const labels:Record<string,[string,string]>={absent:['なし','None'],present:['あり','Present'],open:['未着手','Open'],active:['進行中','In progress'],done:['完了','Done'],cancelled:['中止','Cancelled'],on_hold:['保留','On hold'],completed:['完了','Completed'],archived:['アーカイブ','Archived'],low:['低','Low'],normal:['通常','Normal'],high:['高','High'],urgent:['緊急','Urgent']};return labels[value]?.[language==='ja'?0:1]??value;}if(value==='active'&&context==='participations')return language==='ja'?'参画中':'Participating';if(context==='workflow'){const labels:Record<string,[string,string]>={draft:['下書き','Draft'],pending:['承認待ち','Pending approval'],returned:['差戻し','Returned'],approved:['承認済み','Approved'],rejected:['却下','Rejected'],cancelled:['取下げ','Withdrawn']};return labels[value]?.[language==='ja'?0:1]??value;}return choiceLabels[value]?.[language==='ja'?0:1]??value;}

const optionLabels: Record<string, { ja: string; en: string }> = {
 branchIds: {ja:'拠点',en:'Branch'}, branchId: {ja:'拠点',en:'Branch'},
 teamIds: {ja:'チーム',en:'Team'}, skillIds: {ja:'スキル',en:'Skills'},
 participationStatus: {ja:'参画状況',en:'Participation'}, endingWithinDays: {ja:'参画終了予定',en:'Participation end'},
 includeRetired: {ja:'退職者を含む',en:'Include former employees'}, includeDeleted: {ja:'削除済みを含む',en:'Include deleted'},
 purchaseRequests: {ja:'購入申請',en:'Purchase requests'}, typeIds: {ja:'資産種別',en:'Asset type'},
 unassigned: {ja:'未割当',en:'Unassigned'}, includeHistory: {ja:'履歴を含む',en:'Include history'}, view: {ja:'表示範囲',en:'View'}
};

// Summarize the applied definition only. Field names do not imply exact matches in OR or negated groups.
export function summarizeSearch(definition: SearchDefinition, contexts: SearchContext[], rootContext: string, language: 'ja'|'en') {
 const labels = new Set<string>();
 if (definition.keyword) labels.add(definition.keyword);
 function visit(node: SearchNode, context?: SearchContext) {
  if (node.kind === 'group') {
   const group = node.context ? contexts.find(item => item.code === node.context) : context;
   for (const child of node.children) visit(child, group);
   return;
  }
  const field = context?.fields.find(item => item.code === node.field);
  if (field && context) labels.add((field.code === 'selection' ? context.label : field.label)[language]);
 }
 visit(definition.conditions, contexts.find(item => item.code === rootContext));
 let count = Number(Boolean(definition.keyword)) + ruleCount(definition.conditions);
 for (const [key,value] of Object.entries(definition.options)) {
  if (key === 'skillMode' || key === 'minProficiency' || value === false || value === '') continue;
  count++;
  const label = optionLabels[key]?.[language];
  if (label) labels.add(label);
 }
 return {count, labels:[...labels].slice(0, 3)};
}
