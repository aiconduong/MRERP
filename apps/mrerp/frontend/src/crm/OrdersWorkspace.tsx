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
import './orders-workspace.css'
const defaults={search:'',team:'',employee:'',from:'',to:'',source:'',product:'',report_product:'',status:'',ordering:'-date'}
// User 05/12/2026: "Quản lý đơn hàng đang thiếu bộ lọc theo kỳ (tháng)". The month only fills Từ ngày / Đến ngày.
function monthChoices(context:CRMContext){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7),{min,max}=historyBounds(context),last=(max||today).slice(0,7),first=min?.slice(0,7);const out:string[]=[];let [y,m]=last.split('-').map(Number);while(out.length<24){const v=`${y}-${String(m).padStart(2,'0')}`;if(first&&v<first)break;out.push(v);m--;if(!m){m=12;y--}}return out}
// User 05/12/2026: the screen opens on the current month; "Mọi kỳ" stays chosen (empty from/to kept in the URL).
function currentMonth(){return monthPeriod(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7))}
function monthOf(from:string,to:string){if(!from||!to||from.slice(0,7)!==to.slice(0,7))return '';const p=monthPeriod(from.slice(0,7));return p.from===from&&p.to===to?from.slice(0,7):''}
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
 return <section className="orders-workspace">
 <div inert={!!selected}>
 <div className="ow-topline">
 <div className="ow-tabs" role="group" aria-label="Danh sách đơn"><button aria-pressed={tab==='accepted'} onClick={()=>setTab('accepted')}>Đã ghi nhận <b>{busy?'…':count}</b></button>{canWrite&&<><button aria-pressed={tab==='review'} onClick={()=>setTab('review')}>Cần kiểm tra <b className="ow-hot">{busy&&!reviewPending?'…':reviewPending||pending}</b></button><button aria-pressed={tab==='checked'} onClick={()=>setTab('checked')}>Đã kiểm tra</button></>}</div>
 <div className="ow-quick">
 {context.teams.length?<select className="ow-team" aria-label="Team" title="Chuyển Team" value={filters.team} onChange={e=>filter('team',e.target.value)}>{context.teams.length>1&&<option value="">Tất cả Team</option>}{teamChoices(context).map(c=><option key={c.value} value={c.value}>{c.label}</option>)}{filters.team&&!teamChoices(context).some(c=>c.value===filters.team)&&<option value={filters.team}>Team ngoài phạm vi</option>}</select>:<span className="ow-note">Chưa có Team được xem</span>}
 <label className="ow-search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input aria-label="Tìm đơn hàng" type="search" placeholder={canWrite?'Mã đơn, khách, SĐT, địa chỉ, sản phẩm':'Mã đơn, sản phẩm, vận đơn'} value={filters.search} onChange={e=>filter('search',e.target.value)}/></label>
 <select className="ow-person" aria-label="Nhân sự" value={filters.employee} onChange={e=>filter('employee',e.target.value)}><option value="">Tất cả nhân sự</option>{canWrite&&!unitOf(context,filters.team)&&<option value="unassigned">Chưa phân công</option>}{context.employees.filter(e=>!filters.team||(e.team_uuid===teamOf(filters.team)&&inUnit(e,unitOf(context,filters.team)))).map(e=><option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</select>
 <select className="ow-month" aria-label="Kỳ" title="Lọc theo tháng" value={monthOf(filters.from,filters.to)||(filters.from||filters.to?'custom':'')} onChange={e=>{const v=e.target.value;if(v==='custom')return;setFilters(f=>({...f,...(v?monthPeriod(v):{from:'',to:''})}));setPage(1)}}><option value="">Mọi kỳ</option>{(filters.from||filters.to)&&!monthOf(filters.from,filters.to)&&<option value="custom">{dateLabel(filters.from)||'…'} – {dateLabel(filters.to)||'…'}</option>}{monthChoices(context).map(m=><option key={m} value={m}>Tháng {m.slice(5)}/{m.slice(0,4)}</option>)}</select>
 <button aria-expanded={expanded} aria-controls="ow-filters" onClick={()=>setExpanded(v=>!v)}>Bộ lọc{active?` (${active})`:''}</button>
 <button onClick={changed} disabled={busy}>Tải lại</button>
 <details className="ow-menu" ref={menu}><summary aria-label="Thao tác khác" title="Thao tác khác">•••</summary><div>{canWrite&&<button onClick={()=>openOverlay('import')}>Nhập Excel</button>}{['ceo','accountant'].includes(context.role)&&<button onClick={()=>openOverlay('blacklist')}>Blacklist</button>}<a href={`/api/v1/crm/exports/orders/?${query}`}>Xuất Excel</a>{canWrite&&<button onClick={loadHistory}>Lịch sử nhập</button>}{tab==='accepted'&&<button disabled={busy||!!error} onClick={()=>openOverlay('stats')}>Thống kê số đơn</button>}</div></details>
 </div></div>
 {new URLSearchParams(location.search).get('trace')==='orders'&&<p className="ow-source-trace">Đơn nguồn · {(filters.employee==='unassigned'?'Chưa phân công':context.employees.find(e=>e.uuid===filters.employee)?.name)||'Tất cả nhân sự'} · {dateLabel(filters.from)} – {dateLabel(filters.to)}</p>}
 {filters.report_product && <ProductHistoryNotice query={query}/>}
 {filters.team&&!context.teams.some(t=>t.uuid===teamOf(filters.team))&&<p className="ow-note" role="status">Team không còn trong phạm vi được xem</p>}
 {expanded&&<div className="filters ow-filters" id="ow-filters"><label>Từ ngày<input type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={filters.from} onChange={e=>filter('from',e.target.value)}/></label><label>Đến ngày<input type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={filters.to} onChange={e=>filter('to',e.target.value)}/></label>{tab==='accepted'&&<><label>Giao hàng<select value={filters.status} onChange={e=>filter('status',e.target.value)}><option value="">Tất cả</option>{['Chưa có dữ liệu giao hàng','Chưa giao','Đang giao','Giao thành công','Giao thất bại','Hoàn hàng','Đã hủy'].map(s=><option key={s}>{s}</option>)}</select></label><label>Sản phẩm<input value={filters.product} onChange={e=>filter('product',e.target.value)} placeholder="Tên sản phẩm đầy đủ"/></label><label>Nguồn<input value={filters.source} onChange={e=>filter('source',e.target.value)}/></label><label>Sắp xếp<select aria-label="Sắp xếp" value={filters.ordering} onChange={e=>filter('ordering',e.target.value)}><option value="-date">Mới nhất</option><option value="date">Cũ nhất</option><option value="code">Mã A–Z</option><option value="-code">Mã Z–A</option></select></label></>}<button onClick={()=>{setFilters({...defaults,team:filters.team,employee:filters.employee,search:filters.search});setPage(1)}}>Xóa lọc</button></div>}
 {tab!=='accepted'&&canWrite?<UnifiedOrderReview key={reviewScope} scopeQuery={reviewScope} refresh={revision} onChanged={changed} onCount={setReviewPending} tab={tab==='checked'?'history':'pending'} search={filters.search}/>:<>
 {error?<div className="crm-error" role="alert">{error}<button onClick={changed}>Thử lại</button></div>:busy?<div className="empty" role="status">Đang tải đơn hàng…</div>:<>
 {rows.length?<div className="ow-table" tabIndex={0} role="region" aria-label="Danh sách đơn hàng"><table><thead><tr><th className="ow-when">Ngày / Thời gian</th>{canWrite&&<><th>Khách hàng</th><th>Số điện thoại</th><th className="ow-wide">Địa chỉ</th></>}<th className="ow-wide">Gói mua</th><th className="ow-wide">Sản phẩm</th><th>Nhân sự / Team</th><th className="number">Tiền hàng</th><th className="number">Phí ship</th><th>Nguồn</th><th className="ow-wide">Campaign / Landing page</th></tr></thead><tbody>{rows.map(r=>{const products=r.lines?.map(l=>l.product).filter(Boolean).join(' · ')??'';return <tr key={r.uuid} onClick={e=>{if(!(e.target as HTMLElement).closest('a,button'))detail(r,e.currentTarget.querySelector<HTMLElement>('.order-link')??e.currentTarget)}}>
 <td className="ow-when"><b>{dateLabel(r.date)}</b><small>{r.order_context?.placed_at?new Date(r.order_context.placed_at).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}):'Chưa có giờ'}</small></td>
 {canWrite&&<><td className="ow-name"><span className="ow-clamp" title={r.customer_name||undefined}>{r.customer_name||<i>Chưa có</i>}</span></td><td className="ow-phone">{r.customer_phone||<i>Chưa có</i>}</td><td><span className="ow-clamp" title={r.customer_address||undefined}>{r.customer_address||<i>Chưa có</i>}</span></td></>}
 <td><span className="ow-clamp" title={r.order_context?.package||undefined}>{r.order_context?.package||<i>Chưa có</i>}</span></td>
 <td><span className="ow-clamp" title={products||undefined}>{products||<i>Chưa có</i>}</span></td>
 <td>{r.employee_name||<i>Chưa phân công</i>}<small>{r.team_name}</small></td>
 <td className="number">{nativeMoney(r.pricing?.amount,r.pricing?.currency)}</td><td className="number">{nativeMoney(r.pricing?.shipping,r.pricing?.currency)}</td>
 <td><span className="ow-status">{r.source_platform==='Ladipage'||r.source_platform==='Sheet'?r.source_platform:'Webcake'}</span></td>
 <td><button className="order-link" onClick={e=>detail(r,e.currentTarget)}>{r.marketing?.campaign_name||'Chưa có tên campaign'}</button>{r.marketing?.landing_url&&/^https?:\/\//i.test(r.marketing.landing_url)&&<a className="ow-landing" href={r.marketing.landing_url} target="_blank" rel="noopener noreferrer" title={r.marketing.landing_url}>{r.marketing.landing_url.replace(/^https?:\/\/(www\.)?/i,'')}</a>}</td>
 </tr>})}</tbody></table></div>:<div className="empty">Không có đơn phù hợp.</div>}
 <footer className="ow-footer"><span>{count} đơn khách gửi{active||filters.search?' · Theo bộ lọc hiện tại':''}</span>{count>50&&<div><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>Trước</button><span> {page} / {Math.ceil(count/50)} </span><button disabled={page*50>=count} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}</footer></>}
 </>}
 </div>
 {selected&&<CRMDetail row={selected} kind="orders" onClose={closeDetail} onChanged={r=>{setSelected(r);changed()}}/>}
 {overlay&&<OrderOverlay title={overlay==='blacklist'?'Blacklist':overlay==='import'?'Nhập Excel':overlay==='history'?'Lịch sử nhập':'Số đơn & doanh số khách đặt'} wide={overlay==='import'} onClose={()=>setOverlay('')}>
 {overlay==='blacklist'&&<PhoneBlacklist/>}
 {overlay==='import'&&<CRMImport kind="orders" onClose={()=>setOverlay('')} onCommitted={changed}/>}
 {overlay==='stats'&&<div className="ow-panel"><label>Nhóm theo<select value={group} onChange={e=>setGroup(e.target.value)}>{[['employee_day','Ngày · Nhân sự'],['employee','Nhân sự'],['team','Team'],['date','Ngày'],['product','Sản phẩm']].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><p>{count} đơn · Theo bộ lọc hiện tại</p>{sales.total?.map(g=><p key={g.key}><SalesAmount row={g}/></p>)}<p className="muted">Tiền hàng + ship khách đặt; chưa phải tiền đã thu.</p><table><thead><tr>{group==='employee_day'&&<th>Ngày</th>}<th>{group==='employee_day'?'Nhân sự':'Nhóm'}</th><th>Số đơn</th><th>Doanh số</th></tr></thead><tbody>{(sales[group]??[]).map(g=><tr key={g.key}>{group==='employee_day'&&<td>{dateLabel(g.date??null)}</td>}<td>{g.name}</td><td>{g.count}</td><td><SalesAmount row={g}/></td></tr>)}</tbody></table></div>}
 {overlay==='history'&&<div className="ow-panel">{historyBusy?<p role="status">Đang tải…</p>:historyError?<p role="alert">{historyError}<button onClick={loadHistory}>Thử lại</button></p>:history.length?history.map(h=><article key={h.uuid}><h3>{h.filename}</h3><p>{dateLabel(h.created_at)} · {h.committed_at?'Đã nhập':h.error_count?`${h.error_count} lỗi`:'Chưa xác nhận'}</p>{h.source_available?<a href={`/api/v1/crm/imports/${h.uuid}/source/`}>Tải nguồn</a>:<small>Hết hạn lưu file</small>}</article>):<p>Chưa có lịch sử nhập.</p>}</div>}
 </OrderOverlay>}
 </section>
}
