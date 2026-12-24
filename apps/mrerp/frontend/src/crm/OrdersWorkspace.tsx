import { oncePerPerson } from './people'
import { historyBounds, limitHistory } from './history-access'
import { monthPeriod } from './sales-period'
import { defaultCRMTeam } from './team-selection'
import { defaultChoice, inUnit, teamChoices, teamOf, unitOf } from './team-units'
import { ProductHistoryNotice } from './ProductReportWorkspace'
import {request} from '../api'
import {PhoneBlacklist} from './WebcakeControls'
import {SalesAmount,nativeMoney,type SalesGroup} from './ComboPrice'
import {useEffect,useRef,useState} from 'react'
import {crm,dateLabel,type CRMContext,type CRMRecord,type ImportHistory} from './crm-api'
import {CRMImport} from './CRMImport'
import {CRMDetail} from './CRMDetail'
import {OrderOverlay} from './OrderOverlay'
import {UnifiedOrderReview} from './UnifiedOrderReview'
import {AppIcon} from '../components/AppIcon'
import {cx} from '../ui/tw'
import {Badge,Button,Notice,SearchField,Select,Skeleton,control,surface} from '../ui/kit'
import {denseTd,denseTh,fieldLabel,kitRoot,linkButton,menuItem,num} from './ops-ui'
import './orders-workspace.css'
const defaults={search:'',team:'',employee:'',from:'',to:'',source:'',product:'',report_product:'',status:'',ordering:'-date'}
// User 05/12/2026: "Quản lý đơn hàng đang thiếu bộ lọc theo kỳ (tháng)". The month only fills Từ ngày / Đến ngày.
function monthChoices(context:CRMContext){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7),{min,max}=historyBounds(context),last=(max||today).slice(0,7),first=min?.slice(0,7);const out:string[]=[];let [y,m]=last.split('-').map(Number);while(out.length<24){const v=`${y}-${String(m).padStart(2,'0')}`;if(first&&v<first)break;out.push(v);m--;if(!m){m=12;y--}}return out}
// User 05/12/2026: the screen opens on the current month; "Mọi kỳ" stays chosen (empty from/to kept in the URL).
function currentMonth(){return monthPeriod(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7))}
function monthOf(from:string,to:string){if(!from||!to||from.slice(0,7)!==to.slice(0,7))return '';const p=monthPeriod(from.slice(0,7));return p.from===from&&p.to===to?from.slice(0,7):''}
const sourceTone:Record<string,string>={Ladipage:'paused',Sheet:'probation',Webcake:'primary'}
export function OrdersWorkspace({context}:{context:CRMContext}){
 const [filters,setFilters]=useState(()=>{const q=limitHistory(new URLSearchParams(location.search),context);const team=q.has('employee')?'':defaultCRMTeam(context);const month=q.has('from')||q.has('to')?{}:currentMonth();return Object.fromEntries(Object.entries({...defaults,...month}).map(([k,v])=>[k,k==='team'?defaultChoice(context,q.get(k)??team):q.get(k)??v])) as typeof defaults}),[expanded,setExpanded]=useState(false),[tab,setTab]=useState(()=>new URLSearchParams(location.search).get('view')==='review'&&(context.role==='ceo'||context.role==='leader')?'review':'accepted'),[page,setPage]=useState(1),[revision,setRevision]=useState(0)
 const [reviewPending,setReviewPending]=useState(0)
 const [sales,setSales]=useState<Record<string,SalesGroup[]>>({})
 const [rows,setRows]=useState<CRMRecord[]>([]),[count,setCount]=useState(0),[pending,setPending]=useState(0),[group,setGroup]=useState('employee_day')
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[overlay,setOverlay]=useState(''),[history,setHistory]=useState<ImportHistory[]>([]),[historyError,setHistoryError]=useState(''),[historyBusy,setHistoryBusy]=useState(false),[selected,setSelected]=useState<CRMRecord|null>(null)
 const token=useRef(0),opener=useRef<HTMLElement|null>(null),menu=useRef<HTMLDetailsElement>(null)
 const reviewScope=new URLSearchParams({team:filters.team,employee:filters.employee,from:filters.from,to:filters.to}).toString()
 const canWrite=['ceo','leader','accountant'].includes(context.role), query=new URLSearchParams({...filters,page:String(page)}).toString(),changed=()=>setRevision(v=>v+1)
 // 28/11/2026 (user video): a new order only refreshes the data. The table stays on screen (no "Đang tải…", same scroll
 // and open row); only a filter or page change shows the loading state.
 const shown=useRef('')
 useEffect(()=>{let alive=true;const quiet=shown.current===query;if(!quiet){setBusy(true);setError('')};crm.records('orders',query).then(r=>{if(alive){shown.current=query;setError('');setRows(r.results);setCount(r.count);setPending(r.review_count??0);setSales(r.sales??{})}}).catch(e=>{if(alive&&!quiet){setRows([]);setError(e.message)}}).finally(()=>{if(alive&&!quiet)setBusy(false)});return()=>{alive=false}},[query,revision])
 useEffect(()=>{let live=true,last='',running=false;async function poll(){if(running||document.visibilityState!=='visible')return;running=true;try{const r=await request<{version:string}>('/api/v1/crm/webcake/version/');if(live){if(last&&last!==r.version)setRevision(v=>v+1);last=r.version}}catch{/* Keep the current list; normal loading owns visible errors. */}finally{running=false}}void poll();const timer=window.setInterval(poll,5000);window.addEventListener('focus',poll);return()=>{live=false;clearInterval(timer);window.removeEventListener('focus',poll)}},[])
 useEffect(()=>()=>{token.current++},[])
 // The actions menu closes on a click elsewhere, like the report bar's menus.
 useEffect(()=>{const close=(e:PointerEvent)=>{const m=menu.current;if(m?.open&&!m.contains(e.target as Node))m.open=false};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close)},[])
 function filter(k:keyof typeof filters,v:string){setFilters(f=>({...f,[k]:v,...(k==='team'?{employee:'',report_product:''}:{})}));setPage(1);if(k==='team'){token.current++;setSelected(null);setReviewPending(0)}}
 useEffect(()=>{const q=new URLSearchParams(location.search);Object.entries(filters).forEach(([key,value])=>{if(value||key==='team'||key==='from'||key==='to')q.set(key,value);else q.delete(key)});window.history.replaceState(null,'',`${location.pathname}?${q}`)},[filters])
 function closeDetail(){token.current++;setSelected(null);const back=opener.current;requestAnimationFrame(()=>back?.focus())/* after the detail leaves the page */}
 async function detail(r:CRMRecord,trigger:HTMLElement){const n=++token.current;opener.current=trigger;try{const d=await crm.detail('orders',r.uuid);if(n===token.current)setSelected(d)}catch(e){if(n===token.current)setError(e instanceof Error?e.message:'Không mở được đơn.')}}
 async function loadHistory(){setOverlay('history');if(menu.current)menu.current.open=false;setHistoryBusy(true);setHistoryError('');try{setHistory((await crm.history()).results.filter(h=>h.kind==='orders'||h.kind==='company_orders'))}catch(e){setHistoryError(e instanceof Error?e.message:'Không tải được lịch sử.')}finally{setHistoryBusy(false)}}
 const active=Object.entries(filters).filter(([k,v])=>!['search','ordering','team','employee'].includes(k)&&v).length
 function openOverlay(name:string){if(menu.current)menu.current.open=false;setOverlay(name)}
 const bounds=historyBounds(context)
 const tabButton=(on:boolean)=>cx('inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:shadow-ring focus-visible:outline-none',on?'bg-surface text-ink shadow-xs ring-1 ring-line':'text-ink-2 hover:text-ink')
 const countPill=(on:boolean,hot=false)=>cx('inline-grid h-[18px] min-w-[18px] place-items-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',hot?'bg-warning-transparent text-warning':on?'bg-primary-transparent text-primary':'bg-surface-2 text-ink-3 ring-1 ring-inset ring-line')
 const clock=(r:CRMRecord)=>r.order_context?.placed_at?new Date(r.order_context.placed_at).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}):'Chưa có giờ'
 const none=(text='Chưa có')=><span className="text-ink-3">{text}</span>
 const clamp='line-clamp-2 [overflow-wrap:anywhere]'
 const col=(w:string)=>cx(denseTd,w)
 return <section className="tw grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" {...kitRoot}>
 <div inert={!!selected} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
 <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
  <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
   <div className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5 max-sm:w-full max-sm:overflow-x-auto" role="group" aria-label="Danh sách đơn">
    <button type="button" className={tabButton(tab==='accepted')} aria-pressed={tab==='accepted'} onClick={()=>setTab('accepted')}>Đã ghi nhận <b className={countPill(tab==='accepted')}>{busy?'…':count}</b></button>
    {canWrite&&<><button type="button" className={tabButton(tab==='review')} aria-pressed={tab==='review'} onClick={()=>setTab('review')}>Cần kiểm tra <b className={countPill(tab==='review',(reviewPending||pending)>0)}>{busy&&!reviewPending?'…':reviewPending||pending}</b></button><button type="button" className={tabButton(tab==='checked')} aria-pressed={tab==='checked'} onClick={()=>setTab('checked')}>Đã kiểm tra</button></>}
   </div>
  </div>
  <div className="flex min-w-0 flex-wrap items-center gap-2">
   {context.teams.length?<Select aria-label="Team" title="Chuyển Team" className="h-9 max-w-[200px] font-semibold" value={filters.team} onChange={e=>filter('team',e.target.value)}>{context.teams.length>1&&<option value="">Tất cả Team</option>}{teamChoices(context).map(c=><option key={c.value} value={c.value}>{c.label}</option>)}{filters.team&&!teamChoices(context).some(c=>c.value===filters.team)&&<option value={filters.team}>Team ngoài phạm vi</option>}</Select>:<span className="text-[13px] text-ink-3">Chưa có Team được xem</span>}
   <Button size="md" icon="returned" onClick={changed} disabled={busy}>Tải lại</Button>
   <details className="relative" ref={menu}>
    <summary aria-label="Thao tác khác" title="Thao tác khác" className="grid h-9 min-w-9 cursor-pointer list-none place-items-center rounded-ctl border border-line-2 bg-surface px-2 text-[13px] leading-none font-semibold tracking-widest text-ink-2 shadow-xs select-none hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">•••</summary>
    <div className="absolute top-[calc(100%+6px)] right-0 z-30 grid w-56 animate-pop-in gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-pop">
     {canWrite&&<button type="button" className={menuItem} onClick={()=>openOverlay('import')}><AppIcon name="upload" size={15}/>Nhập Excel</button>}
     {['ceo','accountant'].includes(context.role)&&<button type="button" className={menuItem} onClick={()=>openOverlay('blacklist')}><AppIcon name="shield" size={15}/>Blacklist</button>}
     <a className={menuItem} href={`/api/v1/crm/exports/orders/?${query}`}><AppIcon name="download" size={15}/>Xuất Excel</a>
     {canWrite&&<button type="button" className={menuItem} onClick={loadHistory}><AppIcon name="archive" size={15}/>Lịch sử nhập</button>}
     {tab==='accepted'&&<button type="button" className={menuItem} disabled={busy||!!error} onClick={()=>openOverlay('stats')}><AppIcon name="chart" size={15}/>Thống kê số đơn</button>}
    </div>
   </details>
  </div>
 </header>
 {new URLSearchParams(location.search).get('trace')==='orders'&&<p className="flex flex-wrap items-center gap-2 rounded-ctl border border-info/20 bg-info-transparent px-3 py-2 text-[13px] text-info"><AppIcon name="search" size={14}/>Đơn nguồn · {(filters.employee==='unassigned'?'Chưa phân công':context.employees.find(e=>e.uuid===filters.employee)?.name)||'Tất cả nhân sự'} · {dateLabel(filters.from)} – {dateLabel(filters.to)}</p>}
 {filters.report_product && <div className="crm-legacy"><ProductHistoryNotice query={query}/></div>}
 {filters.team&&!context.teams.some(t=>t.uuid===teamOf(filters.team))&&<p className="text-[13px] text-warning" role="status">Team không còn trong phạm vi được xem</p>}

 <div className={cx(surface,'min-w-0 overflow-hidden')}>
  <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
   <SearchField wrapperClassName="min-w-0 flex-[1_1_320px] max-w-[460px] max-sm:max-w-none" aria-label="Tìm đơn hàng" placeholder={canWrite?'Mã đơn, khách, SĐT, địa chỉ, sản phẩm':'Mã đơn, sản phẩm, vận đơn'} value={filters.search} onChange={e=>filter('search',e.target.value)}/>
   <Select aria-label="Nhân sự" className="max-w-[220px]" value={filters.employee} onChange={e=>filter('employee',e.target.value)}><option value="">Tất cả nhân sự</option>{canWrite&&!unitOf(context,filters.team)&&<option value="unassigned">Chưa phân công</option>}{oncePerPerson(context.employees.filter(e=>!filters.team||(e.team_uuid===teamOf(filters.team)&&inUnit(e,unitOf(context,filters.team))))).map(e=><option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</Select>
   <Select aria-label="Kỳ" title="Lọc theo tháng" className="max-w-[170px]" value={monthOf(filters.from,filters.to)||(filters.from||filters.to?'custom':'')} onChange={e=>{const v=e.target.value;if(v==='custom')return;setFilters(f=>({...f,...(v?monthPeriod(v):{from:'',to:''})}));setPage(1)}}><option value="">Mọi kỳ</option>{(filters.from||filters.to)&&!monthOf(filters.from,filters.to)&&<option value="custom">{dateLabel(filters.from)||'…'} – {dateLabel(filters.to)||'…'}</option>}{monthChoices(context).map(m=><option key={m} value={m}>Tháng {m.slice(5)}/{m.slice(0,4)}</option>)}</Select>
   <button type="button" aria-expanded={expanded} aria-controls="ow-filters" onClick={()=>setExpanded(v=>!v)} className={cx('inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-ctl border px-3 text-sm font-medium whitespace-nowrap shadow-xs transition-colors focus-visible:shadow-ring focus-visible:outline-none',active||expanded?'border-primary/40 bg-primary-transparent text-primary':'border-line-2 bg-surface text-ink hover:bg-surface-2')}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Bộ lọc{active?` (${active})`:''}</button>
  </div>
  {expanded&&<div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] items-end gap-3 border-b border-line bg-surface-2 px-3 py-3" id="ow-filters">
   <label className={fieldLabel}>Từ ngày<input className={control} type="date" min={bounds.min} max={bounds.max} value={filters.from} onChange={e=>filter('from',e.target.value)}/></label>
   <label className={fieldLabel}>Đến ngày<input className={control} type="date" min={bounds.min} max={bounds.max} value={filters.to} onChange={e=>filter('to',e.target.value)}/></label>
   {tab==='accepted'&&<>
    <label className={fieldLabel}>Giao hàng<Select wrapperClassName="w-full" className={control} value={filters.status} onChange={e=>filter('status',e.target.value)}><option value="">Tất cả</option>{['Chưa có dữ liệu giao hàng','Chưa giao','Đang giao','Giao thành công','Giao thất bại','Hoàn hàng','Đã hủy'].map(s=><option key={s}>{s}</option>)}</Select></label>
    <label className={fieldLabel}>Sản phẩm<input className={control} value={filters.product} onChange={e=>filter('product',e.target.value)} placeholder="Tên sản phẩm đầy đủ"/></label>
    <label className={fieldLabel}>Nguồn<input className={control} value={filters.source} onChange={e=>filter('source',e.target.value)}/></label>
    <label className={fieldLabel}>Sắp xếp<Select wrapperClassName="w-full" className={control} aria-label="Sắp xếp" value={filters.ordering} onChange={e=>filter('ordering',e.target.value)}><option value="-date">Mới nhất</option><option value="date">Cũ nhất</option><option value="code">Mã A–Z</option><option value="-code">Mã Z–A</option></Select></label>
   </>}
   <div><Button variant="ghost" icon="close" onClick={()=>{setFilters({...defaults,team:filters.team,employee:filters.employee,search:filters.search});setPage(1)}}>Xóa lọc</Button></div>
  </div>}

  {tab!=='accepted'&&canWrite?<div className="min-w-0 p-3"><UnifiedOrderReview key={reviewScope} scopeQuery={reviewScope} refresh={revision} onChanged={changed} onCount={setReviewPending} tab={tab==='checked'?'history':'pending'} search={filters.search}/></div>:<>
  {error?<div className="p-3"><Notice tone="danger"><div className="flex flex-wrap items-center justify-between gap-3"><span>{error}</span><Button size="sm" variant="danger-soft" onClick={changed}>Thử lại</Button></div></Notice></div>:busy?<div className="grid gap-2 p-3" role="status"><span className="sr-only">Đang tải đơn hàng…</span>{Array.from({length:8},(_,i)=><Skeleton key={i} className="h-9 w-full"/>)}</div>:<>
  {rows.length?<div className="h-[calc(100dvh-240px)] min-h-[320px] overflow-auto overscroll-contain [scrollbar-gutter:stable] focus-visible:shadow-ring focus-visible:outline-none max-lg:h-[calc(100dvh-300px)] max-sm:h-[62dvh]" tabIndex={0} role="region" aria-label="Danh sách đơn hàng">
   <table className="w-max min-w-full border-separate border-spacing-0 text-[13px]"><thead><tr>
    <th className={cx(denseTh,'left-0 z-[4] w-[104px] border-r')}>Ngày / Thời gian</th>
    {canWrite&&<><th className={denseTh}>Khách hàng</th><th className={denseTh}>Số điện thoại</th><th className={denseTh}>Địa chỉ</th></>}
    <th className={denseTh}>Gói mua</th><th className={denseTh}>Sản phẩm</th><th className={denseTh}>Nhân sự / Team</th>
    <th className={cx(denseTh,'text-right')}>Tiền hàng</th><th className={cx(denseTh,'text-right')}>Phí ship</th><th className={denseTh}>Nguồn</th><th className={denseTh}>Campaign / Landing page</th>
   </tr></thead><tbody>{rows.map(r=>{const products=r.lines?.map(l=>l.product).filter(Boolean).join(' · ')??'';const platform=r.source_platform==='Ladipage'||r.source_platform==='Sheet'?r.source_platform:'Webcake';return <tr key={r.uuid} className="group cursor-pointer" onClick={e=>{if(!(e.target as HTMLElement).closest('a,button'))detail(r,e.currentTarget.querySelector<HTMLElement>('.order-link')??e.currentTarget)}}>
    <td className={cx(denseTd,'sticky left-0 z-[1] w-[104px] border-r bg-surface whitespace-nowrap group-hover:bg-surface-2')}><b className="block font-semibold text-ink tabular-nums">{dateLabel(r.date)}</b><small className="block text-xs text-ink-3 tabular-nums">{clock(r)}</small></td>
    {canWrite&&<><td className={col('w-[150px] min-w-[130px] max-w-[170px] font-medium text-ink group-hover:bg-surface-2')}><span className={clamp} title={r.customer_name||undefined}>{r.customer_name||none()}</span></td><td className={col('whitespace-nowrap tabular-nums group-hover:bg-surface-2')}>{r.customer_phone||none()}</td><td className={col('w-[220px] min-w-[180px] max-w-[260px] group-hover:bg-surface-2')}><span className={clamp} title={r.customer_address||undefined}>{r.customer_address||none()}</span></td></>}
    <td className={col('w-[220px] min-w-[180px] max-w-[260px] group-hover:bg-surface-2')}><span className={clamp} title={r.order_context?.package||undefined}>{r.order_context?.package||none()}</span></td>
    <td className={col('w-[220px] min-w-[180px] max-w-[260px] group-hover:bg-surface-2')}><span className={clamp} title={products||undefined}>{products||none()}</span></td>
    <td className={col('min-w-[130px] group-hover:bg-surface-2')}><span className="block text-ink">{r.employee_name||none('Chưa phân công')}</span><small className="block text-xs text-ink-3">{r.team_name}</small></td>
    <td className={col(cx(num,'font-medium text-ink group-hover:bg-surface-2'))}>{nativeMoney(r.pricing?.amount,r.pricing?.currency)}</td><td className={col(cx(num,'group-hover:bg-surface-2'))}>{nativeMoney(r.pricing?.shipping,r.pricing?.currency)}</td>
    <td className={col('group-hover:bg-surface-2')}><Badge tone={sourceTone[platform]}>{platform}</Badge></td>
    <td className={col('w-[240px] min-w-[200px] max-w-[280px] group-hover:bg-surface-2')}><button type="button" className={cx('order-link block',linkButton,'text-[13px] font-semibold')} onClick={e=>detail(r,e.currentTarget)}>{r.marketing?.campaign_name||'Chưa có tên campaign'}</button>{r.marketing?.landing_url&&/^https?:\/\//i.test(r.marketing.landing_url)&&<a className="mt-0.5 block max-w-[260px] truncate text-xs text-ink-3 hover:text-primary hover:underline" href={r.marketing.landing_url} target="_blank" rel="noopener noreferrer" title={r.marketing.landing_url}>{r.marketing.landing_url.replace(/^https?:\/\/(www\.)?/i,'')}</a>}</td>
   </tr>})}</tbody></table></div>:<div className="grid justify-items-center gap-2 px-6 py-14 text-center"><span className="grid size-11 place-items-center rounded-full bg-surface-2 text-ink-3 ring-8 ring-surface-2/50"><AppIcon name="search" size={20}/></span><p className="empty text-sm font-semibold text-ink">Không có đơn phù hợp.</p></div>}
  <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/60 px-3 py-2 text-xs text-ink-2"><span className="tabular-nums">{count} đơn khách gửi{active||filters.search?' · Theo bộ lọc hiện tại':''}</span>{count>50&&<div className="flex items-center gap-2"><Button size="xs" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Trước</Button><span className="tabular-nums"> {page} / {Math.ceil(count/50)} </span><Button size="xs" disabled={page*50>=count} onClick={()=>setPage(p=>p+1)}>Sau</Button></div>}</footer></>}
  </>}
 </div>
 </div>
 {selected&&<CRMDetail row={selected} kind="orders" onClose={closeDetail} onChanged={r=>{setSelected(r);changed()}}/>}
 {overlay&&<OrderOverlay kit={overlay!=='import'||'auto'} title={overlay==='blacklist'?'Blacklist':overlay==='import'?'Nhập Excel':overlay==='history'?'Lịch sử nhập':'Số đơn & doanh số khách đặt'} wide={overlay==='import'} onClose={()=>setOverlay('')}>
 {overlay==='blacklist'&&<PhoneBlacklist/>}
 {overlay==='import'&&<CRMImport kind="orders" onClose={()=>setOverlay('')} onCommitted={changed}/>}
 {overlay==='stats'&&<div className="ow-panel grid gap-4 p-6 max-sm:p-4">
  <div className="flex flex-wrap items-end justify-between gap-3"><label className={fieldLabel}>Nhóm theo<Select wrapperClassName="min-w-[180px]" className={control} value={group} onChange={e=>setGroup(e.target.value)}>{[['employee_day','Ngày · Nhân sự'],['employee','Nhân sự'],['team','Team'],['date','Ngày'],['product','Sản phẩm']].map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label><p className="text-[13px] text-ink-2 tabular-nums">{count} đơn · Theo bộ lọc hiện tại</p></div>
  {!!sales.total?.length&&<div className="grid gap-1 rounded-xl border border-line bg-surface-2 px-4 py-3"><span className="text-xs font-medium text-ink-3">Doanh số khách đặt</span>{sales.total.map(g=><div key={g.key} className="text-[22px] leading-tight font-semibold text-ink tabular-nums"><SalesAmount row={g}/></div>)}</div>}
  <p className="text-xs text-ink-3">Tiền hàng + ship khách đặt; chưa phải tiền đã thu.</p>
  <div className="overflow-auto rounded-xl border border-line"><table className="w-full border-separate border-spacing-0"><thead><tr>{group==='employee_day'&&<th className={denseTh}>Ngày</th>}<th className={denseTh}>{group==='employee_day'?'Nhân sự':'Nhóm'}</th><th className={cx(denseTh,'text-right')}>Số đơn</th><th className={cx(denseTh,'text-right')}>Doanh số</th></tr></thead><tbody>{(sales[group]??[]).map(g=><tr key={g.key} className="hover:bg-surface-2">{group==='employee_day'&&<td className={cx(denseTd,'whitespace-nowrap tabular-nums')}>{dateLabel(g.date??null)}</td>}<td className={cx(denseTd,'text-ink')}>{g.name}</td><td className={cx(denseTd,num)}>{g.count}</td><td className={cx(denseTd,num,'text-ink')}><SalesAmount row={g}/></td></tr>)}</tbody></table></div>
 </div>}
 {overlay==='history'&&<div className="ow-panel grid gap-2 p-6 max-sm:p-4">{historyBusy?<div role="status" className="grid gap-2"><span className="sr-only">Đang tải…</span>{Array.from({length:4},(_,i)=><Skeleton key={i} className="h-14 w-full"/>)}</div>:historyError?<Notice tone="danger"><div className="flex flex-wrap items-center justify-between gap-3"><span>{historyError}</span><Button size="sm" variant="danger-soft" onClick={loadHistory}>Thử lại</Button></div></Notice>:history.length?history.map(h=><article key={h.uuid} className="flex items-start justify-between gap-3 rounded-xl border border-line px-4 py-3"><div className="grid min-w-0 gap-0.5"><h3 className="text-sm font-semibold [overflow-wrap:anywhere] text-ink">{h.filename}</h3><p className="text-xs text-ink-3">{dateLabel(h.created_at)} · {h.committed_at?'Đã nhập':h.error_count?`${h.error_count} lỗi`:'Chưa xác nhận'}</p></div>{h.source_available?<a className="shrink-0 text-[13px] font-medium text-primary hover:underline" href={`/api/v1/crm/imports/${h.uuid}/source/`}>Tải nguồn</a>:<small className="shrink-0 text-xs text-ink-3">Hết hạn lưu file</small>}</article>):<p className="py-8 text-center text-sm text-ink-3">Chưa có lịch sử nhập.</p>}</div>}
 </OrderOverlay>}
 </section>
}
