import {Fragment,useEffect,useMemo,useRef,useState} from 'react'
import {request} from '../api'
import type {CRMContext} from './crm-api'
import {defaultCRMTeam,crmTeamOptions} from './team-selection'
import {OrderOverlay} from './OrderOverlay'
import {WebcakeHistoryPanel} from './WebcakeHistoryPanel'
import {CpqcSourcePanel} from './CpqcSourcePanel'
import {SourceLogo} from '../components/PlatformIcons'
import {ComingSoonPanel,SourcePanel,SourceTiles,type Tile} from './connections/ConnectionTiles'
import {LadiPagePanel} from './LadiPagePanel'
import {StaffPagesPanel} from './StaffPagesPanel'
import {GoogleAdsPanel} from './connections/GoogleAdsPanel'
import {ShopeeAdsPanel} from './connections/ShopeeAdsPanel'
import {SheetSourcesSettings} from './SheetSourcesSettings'
import {missingCount,rejectionsPath,type RejectionLog} from './webcake-rejection-api'
import './webcake-workspace.css'
import './connections/connections.css'
import { ConnectionSearch, highlightRow, type SearchHit } from './ConnectionSearch'

type Team={uuid:string;name:string;code:string;pages:number;ladipage_pages?:number;unassigned:number;attention:number;last_order_at:string|null;can_configure:boolean;page_search:string}
/** User 04/12/2026: count every order source's pages, so a Team on LadiPage only does not read "0 page". */
function pageSummary(t:Team){const parts=[t.pages?`${t.pages} page Webcake`:'',t.ladipage_pages?`${t.ladipage_pages} page LadiPage`:'',t.unassigned?`${t.unassigned} page khóa Team`:''].filter(Boolean);return parts.join(' · ')||'0 page'}
type Person={uuid:string;name:string;source_code:string;team_uuid:string}
type Config={id:string;name:string;scope:'personal'|'team';team_uuid:string;date_from:string|null;version?:number;can_manage?:boolean;last_seen_pages?:number}
type Seen={id:string;name:string;deleted:boolean;last_received_at:string}
type Page={page_id:string;team_uuid:string;employee_uuid:string|null;employee_name:string;name:string;location:string;state:string;pending:number;last_received_at:string|null;last_order_at:string|null;last_api:Seen|null;observed_apis:Seen[];order_people?:{uuid:string;name:string;orders:number;last_order_at:string|null}[];today_orders?:number;today_sales?:string|null}
type Inventory={teams:Team[];people:Person[];configurations:Config[];api_filters:{id:string;name:string}[];unverified_pages:number}
type Detail=Config&{endpoint:string;header:Record<string,string>;content_type:string;fields:{source:string;target:string}[];json_template?:string}
type Check={state:string;message:string;page?:Page}
const endpoint='/api/v1/crm/webcake/manage/'
const labels:Record<string,string>={active:'Đã nhận đơn',attention:'Cần kiểm tra',no_orders:'Chưa có đơn',unverified:'Chưa có dữ liệu',disabled:'Đã tắt'}
const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').toLowerCase()
const time=(s:string|null)=>s?new Date(s).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'
const message=(e:unknown)=>e instanceof Error?e.message:'Không tải được dữ liệu. Thử lại.'
// ADR-0080: one request reads the whole Team so pages can be shown as API → nhân sự → page.
const TREE_SIZE=500
type SourceSummary={team:string;configured:boolean;identity:{id:string;name:string}|null;accounts:number;missing_permission:number}
type Node={key:string;name:string;deleted:boolean;config?:Config;groups:{key:string;name:string;assigned:boolean;pages:Page[]}[];count:number}
function tree(pages:Page[],configs:Config[]):Node[]{
 const nodes=new Map<string,Node>()
 for(const c of configs)nodes.set(c.id,{key:c.id,name:c.name,deleted:false,config:c,groups:[],count:0})
 for(const p of pages){
  const key=p.last_api?.id??'unverified'
  if(!nodes.has(key))nodes.set(key,{key,name:p.last_api?p.last_api.name:'Chưa xác minh API',deleted:!!p.last_api?.deleted,groups:[],count:0})
  const node=nodes.get(key)!
  // 28/11 (user: "bỏ nút phân bổ đi -> tự động sắp xếp tên nhân sự luôn"): a page sits under everyone whose form
  // Ads code took orders on it (ADR-0098); a page without orders waits in one group until its first order.
  const owners=p.order_people?.length?p.order_people.map(o=>({key:o.uuid,name:o.name})):p.employee_uuid?[{key:p.employee_uuid,name:p.employee_name}]:[{key:'none',name:'Chưa có đơn · chia đơn theo mã Ads'}]
  for(const o of owners){
   let group=node.groups.find(g=>g.key===o.key)
   if(!group){group={key:o.key,name:o.name,assigned:o.key!=='none',pages:[]};node.groups.push(group)}
   group.pages.push(p)
  }
  node.count++
 }
 for(const n of nodes.values())n.groups.sort((a,b)=>Number(b.assigned)-Number(a.assigned)||a.name.localeCompare(b.name,'vi'))
 return [...nodes.values()].sort((a,b)=>Number(a.key==='unverified')-Number(b.key==='unverified'))
}

export function WebcakeWorkspace({context}:{context:CRMContext}){
 const [history,setHistory]=useState(false)
 // ADR-0139: "Page theo nhân sự" opens from a person row of the tree; the tree itself stays as it is.
 const [staffPages,setStaffPages]=useState<{team:string;person:string|null}|null>(null)
 const [data,setData]=useState<Inventory|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
 const [tab,setTab]=useState<'teams'|'api'>('teams'),[team,setTeam]=useState(()=>new URLSearchParams(location.search).get('team')??defaultCRMTeam(context)),[search,setSearch]=useState(''),[attention,setAttention]=useState(false)
 const [api,setApi]=useState(''),[page,setPage]=useState(1),[pages,setPages]=useState<{count:number;results:Page[]}|null>(null),[pageError,setPageError]=useState('')
 const [drawer,setDrawer]=useState<{team:string;location:string;configuration:string;mode:'attach'|'api'|'check'}|null>(null),[detail,setDetail]=useState<Detail|null>(null),[check,setCheck]=useState<Check|null>(null)
 const [busy,setBusy]=useState(false),[detailError,setDetailError]=useState(''),[copied,setCopied]=useState(''),[showHeader,setShowHeader]=useState(false),[mapView,setMapView]=useState<'list'|'json'>('list')
 const [creator,setCreator]=useState<string|null>(null),[editor,setEditor]=useState<Config|null>(null),[editName,setEditName]=useState(''),[confirmDelete,setConfirmDelete]=useState(false)
 const [collapsed,setCollapsed]=useState<Set<string>>(()=>new Set()),[sources,setSources]=useState<SourceSummary[]|null>(null)
 // ADR-0080: inside a Team, sales (Webcake API) and CPQC (Ads Manager token) are separate tabs.
 // ADR-0107: the third tab is "Cấu hình chung" (the delivery log moved to Quản lý đơn hàng → Cần kiểm tra).
 const [section,setSection]=useState<'sales'|'cpqc'|'log'>(()=>{const t=new URLSearchParams(location.search).get('tab');return t==='cpqc'?t:t==='log'||t==='general'?'log':'sales'})
 // ADR-0105/0107: CEO and Leader; the log itself is in Cần kiểm tra, here only the workspace name is read.
 const canLog=context.role==='ceo'||context.role==='leader'
 const [refusedBy,setRefusedBy]=useState<{team:string;count:number;workspace:string}|null>(null)
 // ADR-0090: one tile per source in each section; Webcake and Facebook are live, the rest are planned.
 const [platform,setPlatform]=useState<{sales:string;cpqc:string}>(()=>({sales:'webcake',cpqc:(s=>s==='google'||s==='shopee_ads'?s:'facebook')(new URLSearchParams(window.location.search).get('source'))}))
 // ADR-0091: Teams with a Google Ads key (MCC + service account), for the tile and the Team list icon.
 const [google,setGoogle]=useState<Set<string>>(()=>new Set())
 useEffect(()=>{const c=new AbortController();request<{teams:{team:string}[]}>('/api/v1/crm/google/sources/',{signal:c.signal}).then(r=>setGoogle(new Set((r?.teams??[]).map(t=>t.team)))).catch(()=>undefined);return()=>c.abort()},[revision])
 // ADR-0149: Teams with a Shopee app.
 const [shopee,setShopee]=useState<Set<string>>(()=>new Set())
 useEffect(()=>{const c=new AbortController();request<{teams:{team:string}[]}>('/api/v1/crm/shopee/sources/',{signal:c.signal}).then(r=>setShopee(new Set((r?.teams??[]).map(t=>t.team)))).catch(()=>undefined);return()=>c.abort()},[revision])
 const action=useRef(0)
 useEffect(()=>{const c=new AbortController();request<Inventory>(endpoint,{signal:c.signal}).then(r=>{setData({...r,teams:crmTeamOptions(r.teams)});setError('')}).catch(e=>{if(!c.signal.aborted)setError(message(e))});return()=>c.abort()},[revision])
 useEffect(()=>{if(!team)return;const c=new AbortController();setPages(null);setPageError('');const q=new URLSearchParams({team,search,attention:String(attention),page:String(page),page_size:String(TREE_SIZE),configuration:api});const timer=setTimeout(()=>{request<{count:number;results:Page[]}>(endpoint+'pages/?'+q,{signal:c.signal}).then(setPages).catch(e=>{if(!c.signal.aborted)setPageError(message(e))})},180);return()=>{clearTimeout(timer);c.abort()}},[team,search,attention,page,api,revision])
 useEffect(()=>{const c=new AbortController();request<{teams:SourceSummary[]}>('/api/v1/crm/campaigns/source/',{signal:c.signal}).then(r=>setSources(Array.isArray(r?.teams)?r.teams:null)).catch(()=>{if(!c.signal.aborted)setSources(null)});return()=>c.abort()},[revision])
 useEffect(()=>()=>{action.current++},[])
 useEffect(()=>{if(!team||!canLog)return;const c=new AbortController();request<RejectionLog>(`${rejectionsPath}?${new URLSearchParams({team})}`,{signal:c.signal}).then(r=>setRefusedBy({team,count:missingCount(r),workspace:r.workspace?.name??''})).catch(()=>undefined);return()=>c.abort()},[team,canLog,revision])
 const space=refusedBy?.team===team?refusedBy.workspace:''
 const current=data?.teams?.find(t=>t.uuid===team)
 const cpqc=team&&sources!==null&&section==='cpqc'
 const nodes=useMemo(()=>pages?tree(pages.results,(data?.configurations??[]).filter(c=>c.team_uuid===team&&!search&&!attention&&(!api||api===c.id))):[],[pages,data,team,search,attention,api])
 const toggle=(key:string)=>setCollapsed(v=>{const n=new Set(v);if(n.has(key))n.delete(key);else n.add(key);return n})
 const source=(uuid:string)=>sources?.find(s=>s.team===uuid)
 const selected=data?.teams?.find(t=>t.uuid===drawer?.team)
 const configs=data?.configurations.filter(c=>c.team_uuid===drawer?.team)??[]
 const visible=data?.teams?.filter(t=>fold(t.name+' '+t.code+' '+t.page_search).includes(fold(search))&&(!attention||t.attention>0))??[]
 function reset(){action.current++;setDetail(null);setCheck(null);setDetailError('');setCopied('');setShowHeader(false);setBusy(false)}
 function open(t=team,mode:'attach'|'api'|'check'='attach',location='',configuration=''){
  reset();t=t||data?.teams?.find(x=>x.can_configure)?.uuid||''
  const available=data?.configurations.filter(c=>c.team_uuid===t)??[]
  setDrawer({team:t,mode,location,configuration:configuration||available.find(c=>c.scope==='team')?.id||''})
 }
 // ADR-0116: a search result opens its tab and source, narrows the Webcake list, then highlights the row.
 function goTo(hit:SearchHit){pick(hit.tab);setPlatform(p=>({...p,[hit.tab]:hit.source}));if(hit.tab==='sales'&&hit.source==='webcake'&&hit.group==='page'){setSearch(hit.title);setPage(1)}highlightRow(hit.key,hit.title)}
 function pick(next:'sales'|'cpqc'|'log'){const q=new URLSearchParams(location.search);if(next!=='sales')q.set('tab',next==='log'?'general':next);else q.delete('tab');window.history.replaceState(null,'',`${location.pathname}?${q}`);setSection(next)}
 function selectTeam(t:string){const q=new URLSearchParams(location.search);q.set('team',t);window.history.replaceState(null,'',`${location.pathname}?${q}`);setTeam(t);setSearch('');setAttention(false);setApi('');setPage(1);setHistory(false)}
 async function copy(label:string,value:string){try{await navigator.clipboard.writeText(value);setCopied('Đã sao chép '+label)}catch{setDetailError('Chọn nội dung để sao chép.')}}
 async function loadConfig(){if(!drawer||busy)return;const n=++action.current;setBusy(true);setDetailError('');try{const r=await request<Detail>(endpoint+'configuration/',{method:'POST',body:JSON.stringify({team_uuid:drawer.team,configuration_id:drawer.configuration})});if(n===action.current)setDetail(r)}catch(e){if(n===action.current)setDetailError(message(e))}finally{if(n===action.current)setBusy(false)}}
 async function checkPage(){if(!drawer||busy)return;const n=++action.current;setBusy(true);setCheck(null);setDetailError('');try{const r=await request<Check>(endpoint+'check/?'+new URLSearchParams({team:drawer.team,location:drawer.location}));if(n===action.current)setCheck(r)}catch(e){if(n===action.current)setDetailError(message(e))}finally{if(n===action.current)setBusy(false)}}
 async function create(){if(!creator||busy)return;setBusy(true);setDetailError('');try{const r=await request<{id:string;team_uuid:string}>(endpoint+'team-configuration/',{method:'POST',body:JSON.stringify({team_uuid:creator})});setCreator(null);setRevision(v=>v+1);open(r.team_uuid,'api','',r.id)}catch(e){setDetailError(message(e))}finally{setBusy(false)}}
 async function createFor(t:string){if(busy)return;setBusy(true);setDetailError('');try{const r=await request<{id:string;team_uuid:string}>(endpoint+'team-configuration/',{method:'POST',body:JSON.stringify({team_uuid:t})});setRevision(v=>v+1);open(r.team_uuid,'api','',r.id)}catch(e){setDetailError(message(e));setBusy(false)}}
 // A Team the server leaves out (no source, or out of scope) falls back to the Team list.
 useEffect(()=>{if(data&&team&&!data.teams?.some(x=>x.uuid===team))selectTeam('')},[data,team])
 useEffect(()=>{if(drawer?.mode==='api'&&drawer.configuration&&!detail&&!detailError)void loadConfig()},[drawer?.mode,drawer?.configuration,drawer?.team])
 async function save(deleting=false){if(!editor||busy)return;setBusy(true);setDetailError('');try{await request(endpoint+'configuration/',{method:deleting?'DELETE':'PATCH',body:JSON.stringify({configuration_id:editor.id,version:editor.version??0,...(deleting?{confirm:true}:{name:editName.trim()})})});setEditor(null);setRevision(v=>v+1)}catch(e){setDetailError(message(e))}finally{setBusy(false)}}
 const sourceState=(uuid:string):[Tile['state'],string]=>{const s=source(uuid);return !s?.configured?['off','Chưa kết nối']:s.missing_permission>0?['warn',`${s.missing_permission} thiếu quyền`]:['ok','Đang đọc']}
 const salesTiles:Tile[]=[
  {id:'webcake',kind:'webcake',name:'Webcake',hint:'Đơn từ landing page',state:current?.pages?'ok':'off',status:current?.pages?'Đang nhận đơn':'Chưa có page'},
  // ADR-0109: LadiPage landing pages, same Team key as Webcake, for every Team.
  {id:'ladipage',kind:'ladipage',name:'LadiPage',hint:'Đơn từ landing page',state:current?.ladipage_pages?'ok':'off',status:current?.ladipage_pages?'Đang nhận đơn':'Chưa có page'},
  {id:'shopee_shop',kind:'shopee',name:'Shopee shop',hint:'Đơn và doanh thu sàn',state:'soon',status:'Sắp có'},
  {id:'tiktok_shop',kind:'tiktok',name:'TikTok Shop',hint:'Đơn và doanh thu sàn',state:'soon',status:'Sắp có'}]
 const [fbState,fbStatus]=sourceState(team)
 const costTiles:Tile[]=[
  {id:'facebook',kind:'facebook',name:'Facebook Ads',hint:'Qua BM · token chỉ đọc',state:fbState,status:fbStatus},
  {id:'google',kind:'google',name:'Google Ads',hint:'Qua MCC · khóa chỉ đọc',state:google.has(team)?'ok':'off',status:google.has(team)?'Đã kết nối':'Chưa kết nối'},
  {id:'tiktok_ads',kind:'tiktok',name:'TikTok Ads',hint:'Qua Business Center',state:'soon',status:'Sắp có'},
  {id:'shopee_ads',kind:'shopee',name:'Shopee Ads',hint:'App công ty · chủ shop uỷ quyền',state:shopee.has(team)?'ok':'off',status:shopee.has(team)?'Đã kết nối':'Chưa kết nối'}]
 const choose=(id:string)=>setPlatform(v=>cpqc?{...v,cpqc:id}:{...v,sales:id})
 const tools=<div className="wc-tools"><input type="search" aria-label="Tìm Team hoặc page" placeholder={team?'Tìm tên hoặc URL page…':tab==='api'?'Tìm cấu hình…':'Tìm Team hoặc page…'} value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}}/>{(team||tab==='teams')&&<select aria-label="Trạng thái kết nối" value={String(attention)} onChange={e=>{setAttention(e.target.value==='true');setPage(1)}}><option value="false">Tất cả trạng thái</option><option value="true">Cần kiểm tra</option></select>}{team&&<select aria-label="API lần gửi gần nhất" value={api} onChange={e=>{setApi(e.target.value);setPage(1)}}><option value="">Tất cả API</option><option value="unverified">Chưa xác minh</option>{data?.api_filters?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}<button onClick={()=>setRevision(v=>v+1)}>Làm mới</button></div>
 // User choice 19/11/2026: two buttons. The Team's API is set up once; pages are checked often.
 const webcakeActions=<>{current?.can_configure&&<button onClick={()=>open(team,'api')}>Cấu hình API</button>}<button className="crm-primary" onClick={()=>open(team,'check')}>Kiểm tra page</button></>
 const webcake=<SourcePanel kind="webcake" title="Webcake" subtitle={`${current?.pages??0} page · ${current?.unassigned??0} page khóa Team · đơn gần nhất ${time(current?.last_order_at??null)}`} actions={webcakeActions}>
   {tools}
   {current?.can_configure&&<div className="wc-history-entry">{!history&&<button onClick={()=>setHistory(true)}>Lấy đơn lịch sử</button>}{history&&<WebcakeHistoryPanel key={team} team={team} onClose={()=>setHistory(false)}/>}</div>}
   {pageError&&<p role="alert" className="crm-error">{pageError}</p>}
   {!pages&&!pageError?<p role="status">Đang tải page…</p>:pages&&<><div className="table-wrap"><table className="wc-tree"><thead><tr><th>Page</th><th>Nhân sự có đơn</th><th className="lp-num">Đơn hôm nay</th><th className="lp-num">Doanh số hôm nay</th><th>Lần cuối nhận đơn</th><th>Trạng thái</th><th><span className="sr-only">Thao tác</span></th></tr></thead>
    {nodes.map(n=>{const expanded=!collapsed.has(n.key);return <tbody key={n.key}>
     <tr className="wc-api-row"><th colSpan={7} scope="rowgroup"><div className="wc-api-head"><button className="wc-toggle" aria-expanded={expanded} onClick={()=>toggle(n.key)}>{n.name}{n.deleted?' · Đã xóa':''}</button><span className="wc-muted">{n.groups.length} nhân sự · {n.count} page</span><span className="wc-spacer"/>{n.config&&<button className="wc-link" onClick={()=>open(team,'api','',n.config!.id)}>Lấy cấu hình</button>}{n.config?.can_manage&&<button className="wc-link" onClick={()=>{reset();setEditor(n.config!);setEditName(n.config!.name);setConfirmDelete(false)}}>Sửa</button>}</div></th></tr>
     {expanded&&n.groups.map(g=><Fragment key={g.key}><tr className="wc-person-row"><th colSpan={7} scope="rowgroup">{g.name}<span className="wc-muted"> · {g.pages.length} page</span><button className="wc-link wc-staff-pages" onClick={()=>setStaffPages({team,person:g.assigned?g.key:''})}>Xem page →</button></th></tr>
      {g.pages.map(p=><tr key={p.page_id} className="wc-page-row"><td><strong>{p.name}</strong>{p.location&&<a href={p.location} target="_blank" rel="noopener noreferrer">{p.location.replace('https://','')}</a>}</td><td>{p.order_people?.length?p.order_people.map(o=><span key={o.uuid} className="wc-person">{o.name} · {o.orders} đơn</span>):p.employee_uuid?p.employee_name:'Chưa có đơn'}</td><td className="lp-num">{p.today_orders??0}</td><td className="lp-num">{p.today_sales==null?'—':Math.round(Number(p.today_sales)).toLocaleString('vi-VN')}</td><td>{time(p.last_order_at)}</td><td><span className={`wc-state ${p.state}`}>{labels[p.state]}</span>{p.pending>0&&<small>{p.pending} đơn chờ</small>}</td><td><button onClick={()=>open(team,'attach',p.location)}>Kiểm tra</button></td></tr>)}</Fragment>)}
     {expanded&&!n.count&&<tr><td colSpan={7} className="wc-muted">Chưa có page nào gửi đơn qua API này</td></tr>}
    </tbody>})}</table></div>{!pages.count&&<div className="wc-empty">{search||api||attention?'Không có page phù hợp.':'Chưa có page gửi dữ liệu về Team.'}</div>}{pages.count>TREE_SIZE&&<p className="wc-check-note">Đang hiện {TREE_SIZE}/{pages.count} page. Dùng ô tìm kiếm để thu hẹp.</p>}</>}
  </SourcePanel>
 const pick2=cpqc?platform.cpqc:platform.sales
 return <section className="wc-workspace cx-workspace">
  <nav className="cx-teams" aria-label="Chọn Team">
   <button className="cx-team cx-team-all" aria-current={!team} onClick={()=>selectTeam('')}><span className="cx-team-text"><strong>Tất cả Team</strong><small>{data?.teams?.length??0} Team · cấu hình API</small></span></button>
   {data?.teams?.map(t=>{const s=source(t.uuid);return <button key={t.uuid} className="cx-team" aria-current={t.uuid===team} onClick={()=>selectTeam(t.uuid)}><span className="cx-team-text"><strong>{t.name}</strong>{t.pages>0&&<small className="cx-team-src"><SourceLogo kind="webcake" size={14}/>{t.pages} page{t.unassigned?` · ${t.unassigned} khóa Team`:''}</small>}{(t.ladipage_pages??0)>0&&<small className="cx-team-src"><SourceLogo kind="ladipage" size={14}/>{t.ladipage_pages} page</small>}{!t.pages&&!t.ladipage_pages&&<small>Chưa có page</small>}</span><span className="cx-minis" aria-label={`Facebook ${s?.configured?'đang có':'chưa có'}, Google ${google.has(t.uuid)?'đang có':'chưa có'}`}><span className={s?.configured?'on':''}><SourceLogo kind="facebook" size={16}/></span><span className={google.has(t.uuid)?'on':''}><SourceLogo kind="google" size={16}/></span></span></button>})}
  </nav>
  <div className="cx-main">
  {!team?<>
   <header className="wc-heading"><div><h1>Cấu hình kết nối</h1><p>Chọn Team bên trái để xem nguồn doanh số và CPQC.</p></div><div className="wc-actions">{tab==='api'&&data?.teams?.some(t=>t.can_configure)&&<button className="crm-primary" onClick={()=>{reset();setCreator(data.teams.find(t=>t.can_configure)?.uuid??'')}}>Thêm cấu hình</button>}{tab==='teams'&&data?.teams?.some(t=>t.can_configure)&&<button className="crm-primary" onClick={()=>open()}>Gắn page mới</button>}</div></header>
   <div className="wc-tabs" aria-label="Danh sách kết nối"><button aria-pressed={tab==='teams'} onClick={()=>{setTab('teams');setSearch('')}}>Team</button><button aria-pressed={tab==='api'} onClick={()=>{setTab('api');setSearch('')}}>Cấu hình API</button></div>
   {tools}
  </>:<header className="cx-head"><div><h1>{current?.name??'Team'}</h1><p>{current?pageSummary(current):'0 page'}{space&&<> · workspace Webcake: <b>{space}</b></>}</p></div>{team&&<ConnectionSearch team={team} onPick={goTo}/>}{(sources!==null||canLog)&&<div className="cx-switch" role="group" aria-label="Cấu hình Team"><button aria-pressed={!cpqc&&section!=='log'} onClick={()=>pick('sales')}>Doanh số</button>{sources!==null&&<button aria-pressed={!!cpqc} onClick={()=>pick('cpqc')}>CPQC</button>}{canLog&&<button aria-pressed={section==='log'} aria-label="Sheet" onClick={()=>pick('log')}>Sheet</button>}</div>}</header>}
  {error&&<p role="alert" className="crm-error">{error}</p>}
  {!data?(!error&&<p role="status">Đang tải kết nối…</p>):team&&canLog&&section==='log'?<SheetSourcesSettings key={'s'+team} team={team} onCpqc={sources!==null?()=>pick('cpqc'):undefined}/>:team?<>
   <SourceTiles label={cpqc?'Nguồn CPQC':'Nguồn doanh số'} tiles={cpqc?costTiles:salesTiles} selected={pick2} onSelect={choose}/>
   {cpqc?(pick2==='facebook'?<SourcePanel kind="facebook" title="Facebook Ads" subtitle="Qua BM · token chỉ đọc"><CpqcSourcePanel key={team} team={team}/></SourcePanel>:pick2==='google'?<SourcePanel kind="google" title="Google Ads" subtitle="Qua MCC · khóa chỉ đọc · tính vào khối GG"><GoogleAdsPanel key={team} team={team} onChanged={()=>setRevision(v=>v+1)}/></SourcePanel>:pick2==='shopee_ads'?<SourcePanel kind="shopee" title="Shopee Ads" subtitle="App công ty · chỉ đọc · chi phí Dịch vụ Hiển thị và đơn theo shop"><ShopeeAdsPanel key={team} team={team} onChanged={()=>setRevision(v=>v+1)}/></SourcePanel>:<ComingSoonPanel id={pick2}/>)
    :(pick2==='webcake'?(staffPages?.team===team?<StaffPagesPanel key={team} team={team} person={staffPages.person} onBack={()=>setStaffPages(null)}/>:webcake):pick2==='ladipage'?<LadiPagePanel key={team} team={team} canConfigure={Boolean(current?.can_configure)} onGetKey={()=>open(team,'api')}/>:<ComingSoonPanel id={pick2}/>)}
  </>:tab==='teams'?<><div className="table-wrap"><table><thead><tr><th>Team</th><th>Page</th><th>Page khóa Team</th><th>Lần cuối nhận đơn</th>{sources&&<th>Nguồn CPQC</th>}<th><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{visible.map(t=><tr key={t.uuid}><td><strong>{t.name}</strong></td><td>{t.pages}</td><td>{t.unassigned||'—'}</td><td>{time(t.last_order_at)}</td>{sources&&<td>{(()=>{const s=source(t.uuid);return !s?.configured?<span className="wc-muted">Chưa có</span>:<>{s.identity?.name??'Đã cấu hình'}{s.missing_permission>0&&<small className="wc-warn">{s.missing_permission} thiếu quyền</small>}</>})()}</td>}<td><button onClick={()=>selectTeam(t.uuid)}>Xem page</button></td></tr>)}</tbody></table></div>{!visible.length&&<div className="wc-empty">Không có Team phù hợp.</div>}</>:<>
   <div className="table-wrap"><table><thead><tr><th>Cấu hình</th><th>Team</th><th>Phạm vi</th><th>Page gửi gần nhất</th><th><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{data.configurations.filter(c=>fold(c.name).includes(fold(search))).map(c=><tr key={c.id}><td><strong>{c.name}</strong></td><td>{data.teams?.find(t=>t.uuid===c.team_uuid)?.name||'—'}</td><td>{c.scope==='team'?'Dùng chung Team':'API cá nhân cũ'}</td><td>{c.last_seen_pages??0}</td><td><div className="wc-config-actions"><button onClick={()=>open(c.team_uuid,'api','',c.id)}>Lấy cấu hình</button>{c.can_manage&&<button className="wc-edit-button" aria-label={`Sửa cấu hình ${c.name}`} onClick={()=>{reset();setEditor(c);setEditName(c.name);setConfirmDelete(false)}}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>}</div></td></tr>)}</tbody></table></div>{Boolean(data.unverified_pages)&&<p className="wc-check-note">{data.unverified_pages} page chưa xác minh API. Số 0 chưa chứng minh cấu hình không được dùng.</p>}
  </>}
  </div>
  {creator!==null&&<OrderOverlay title="Cấu hình API Team" onClose={()=>{if(!busy)setCreator(null)}}><form className="wc-drawer" onSubmit={e=>{e.preventDefault();void create()}}><label>Team<select aria-label="Team" value={creator} disabled={busy} onChange={e=>setCreator(e.target.value)}>{data?.teams?.filter(t=>t.can_configure).map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label><p>Mỗi Team dùng một API chung. Có sẵn thì dùng lại.</p><button className="crm-primary" disabled={busy||!creator}>{busy?'Đang xử lý…':data?.configurations.some(c=>c.team_uuid===creator&&c.scope==='team')?'Dùng cấu hình hiện có':'Tạo cấu hình'}</button>{detailError&&<p role="alert">{detailError}</p>}</form></OrderOverlay>}

  {editor&&<OrderOverlay title={confirmDelete?'Xóa cấu hình API?':'Sửa cấu hình API'} onClose={()=>{if(!busy)setEditor(null)}}><div className="wc-drawer">{confirmDelete?<><strong>{editor.name}</strong><p>{editor.last_seen_pages??0} page có lần gửi gần nhất qua API này. {data?.unverified_pages??0} page chưa xác minh.</p><p>Các page dùng API này sẽ ngừng gửi đơn mới vào CRM. Đơn và doanh số cũ được giữ nguyên.</p><div className="wc-actions"><button disabled={busy} onClick={()=>setConfirmDelete(false)}>Quay lại</button><button disabled={busy} onClick={()=>void save(true)}>Xóa cấu hình</button></div></>:<form onSubmit={e=>{e.preventDefault();void save()}}><label>Tên cấu hình<input required maxLength={120} value={editName} onChange={e=>setEditName(e.target.value)}/></label><div className="wc-actions"><button disabled={busy||!editName.trim()||editName===editor.name}>Lưu tên</button><button type="button" disabled={busy} onClick={()=>setConfirmDelete(true)}>Xóa cấu hình</button></div></form>}{detailError&&<p role="alert">{detailError}</p>}</div></OrderOverlay>}
  {drawer&&<OrderOverlay title={drawer.mode==='attach'?'Kết nối page':drawer.mode==='check'?`Kiểm tra page · ${selected?.name??''}`:`Cấu hình API · ${selected?.name??''}`} onClose={()=>{reset();setDrawer(null)}}><div className="wc-drawer">
   {drawer.mode==='attach'&&<label>Team<select aria-label="Team" value={drawer.team} onChange={e=>open(e.target.value,drawer.mode,drawer.location)}>{data?.teams?.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label>}
   {drawer.mode!=='api'&&<label>URL page<input type="url" placeholder="https://…" value={drawer.location} onChange={e=>{reset();setDrawer({...drawer,location:e.target.value})}}/></label>}
   {drawer.mode==='api'&&selected?.can_configure&&!drawer.configuration&&<><p>Team chưa có API Webcake. Mỗi Team dùng một API chung cho mọi page.</p><button className="crm-primary" disabled={busy} onClick={()=>void createFor(drawer.team)}>{busy?'Đang tạo…':'Tạo API cho Team'}</button></>}
   {drawer.mode==='api'&&configs.length>1&&<label>API đang có<select aria-label="API đang có" value={drawer.configuration} onChange={e=>{reset();setDrawer({...drawer,configuration:e.target.value})}}>{configs.map(c=><option key={c.id} value={c.id}>{c.name}{c.scope==='personal'?' · Cá nhân cũ':''}</option>)}</select></label>}
   {drawer.mode==='api'&&busy&&!detail&&drawer.configuration&&<p role="status">Đang lấy cấu hình API…</p>}
   {drawer.mode==='attach'&&selected?.can_configure&&<><label>API đang có<select aria-label="API đang có" value={drawer.configuration} onChange={e=>{reset();setDrawer({...drawer,configuration:e.target.value})}}><option value="" disabled>Chọn cấu hình</option>{configs.map(c=><option key={c.id} value={c.id}>{c.name}{c.scope==='personal'?' · Cá nhân cũ':''}</option>)}</select></label>{drawer.configuration?<button disabled={busy} onClick={()=>void loadConfig()}>Lấy cấu hình API</button>:<button onClick={()=>{reset();setDrawer(null);setCreator(drawer.team)}}>Tạo API Team</button>}</>}
   {detail&&<section className="wc-config" aria-label="Thông tin API"><label>API URL · POST<textarea readOnly rows={2} value={detail.endpoint}/></label><button onClick={()=>void copy('URL',detail.endpoint)}>Sao chép URL</button><label>API Request Header<input type={showHeader?'text':'password'} autoComplete="off" readOnly value={JSON.stringify(detail.header)}/></label><div className="wc-actions"><button onClick={()=>void copy('header',JSON.stringify(detail.header))}>Sao chép header</button><button onClick={()=>setShowHeader(v=>!v)}>{showHeader?'Ẩn':'Hiện'}</button></div><details><summary>Mapping · {detail.content_type}</summary>{detail.json_template&&<div className="wc-map-tabs" role="tablist" aria-label="Dạng mapping"><button role="tab" aria-selected={mapView==='list'} onClick={()=>setMapView('list')}>Danh sách</button><button role="tab" aria-selected={mapView==='json'} onClick={()=>setMapView('json')}>JSON</button></div>}{mapView==='json'&&detail.json_template?<><pre className="wc-json" aria-label="Mapping JSON">{detail.json_template}</pre><button onClick={()=>void copy('JSON',detail.json_template??'')}>Sao chép JSON</button></>:<><table><thead><tr><th>Nguồn</th><th>Gửi sang CRM</th></tr></thead><tbody>{detail.fields.map(f=><tr key={f.source}><td>{f.source}</td><td>{f.target}</td></tr>)}</tbody></table><button onClick={()=>void copy('mapping',detail.fields.map(f=>`${f.source}\t${f.target}`).join('\n'))}>Sao chép mapping</button></>}</details></section>}
   {drawer.mode==='api'&&detail&&<div className="wc-steps"><strong>Gắn page trên Webcake</strong><ol><li>Page → Kết nối → Hoàn thành form → Tất cả form.</li><li>Chọn API này rồi lưu.</li></ol></div>}
   {drawer.mode==='check'&&<><p>Dán URL page đã gắn API của Team trên Webcake.</p><button className="crm-primary" disabled={busy||!drawer.location} onClick={()=>void checkPage()}>{busy?'Đang kiểm tra…':'Kiểm tra'}</button></>}
   {drawer.mode==='attach'&&<><div className="wc-steps"><strong>Trên Webcake</strong><ol><li>Page → Kết nối → Hoàn thành form → Tất cả form.</li><li>Chọn API của Team rồi lưu.</li></ol></div><button className="crm-primary" disabled={busy||!drawer.team||!drawer.location} onClick={()=>void checkPage()}>Kiểm tra kết nối</button></>}
   {detailError&&<p role="alert" className="crm-error">{detailError}</p>}{check&&<div className={`wc-check-result ${check.state}`} role="status"><strong>{check.message}</strong>{check.page&&<dl><div><dt>Nhận dữ liệu</dt><dd>{time(check.page.last_received_at)}</dd></div><div><dt>Nhận đơn</dt><dd>{time(check.page.last_order_at)}</dd></div></dl>}</div>}{copied&&<p role="status">{copied}</p>}
  </div></OrderOverlay>}
 </section>
}
