import {Fragment,useEffect,useState,type ReactNode} from 'react'
import {request} from '../api'
import {pullPath,rejectionsPath,type GapRow,type RejectionLog,type RejectionRow} from './webcake-rejection-api'
import {DetailLines,briefLine,dot} from './review-detail'
import './unified-order-review.css'  // ADR-0119: shown in Cấu hình chung now, with the review table look

// ADR-0107 (26/11): "Nhật ký nhận đơn" lives inside "Cần kiểm tra" as two more reasons, with the same look:
// orders Webcake made but never sent ("Đơn chưa về CRM") and deliveries the CRM refused ("Lượt gửi bị từ chối").
const OPEN_GAP=['missing','failed','pulling','paused']
const PICK=['missing','failed']
const refusal:Record<RejectionRow['reason'],string>={too_large:'Đơn quá lớn',bad_key:'Sai khóa API',invalid_request:'Nội dung không hợp lệ'}
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10)
const hm=(s:string|null|undefined)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''
const dm=(d:string)=>d.split('-').reverse().slice(0,2).join('/')
const state=(g:GapRow)=>g.state||(g.recovered_at?'added':'missing')

function Section({label,tone,count,action,children}:{label:string;tone:'wait'|'risk';count:string;hint:string;action?:ReactNode;children:ReactNode}){
 const [shut,setShut]=useState(false)
 return <section className={`rr${shut?' rr-closed':''}`} aria-label={label}>
  <div className="rr-head"><div className="rr-c"/>
   <button type="button" className="rr-title" aria-expanded={!shut} onClick={()=>setShut(v=>!v)}><i className={`rv-mk rv-${tone}`}/><h3>{label}</h3><span className="rr-count">{count}</span><svg className="rr-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
   {!shut&&action}
   </div>
  {!shut&&children}
 </section>
}

export function WebcakeDeliveryReview({team,date,search='',refresh=0}:{team:string;date?:string;search?:string;refresh?:number}){
 const day=date||today()
 const [data,setData]=useState<RejectionLog|null>(null),[error,setError]=useState(''),[picked,setPicked]=useState<string[]>([]),[busy,setBusy]=useState(false),[version,setVersion]=useState(0),[open,setOpen]=useState('')
 useEffect(()=>{const c=new AbortController();setError('');request<RejectionLog>(`${rejectionsPath}?${new URLSearchParams({team,date:day})}`,{signal:c.signal}).then(setData).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Không tải được nhật ký nhận đơn.')});return()=>c.abort()},[team,day,version,refresh])
 if(error)return <p className="crm-error" role="alert">{error}</p>
 if(!data)return null
 const needle=search.trim().toLowerCase()
 const gaps=(Array.isArray(data.gaps)?data.gaps:[]).filter(g=>OPEN_GAP.includes(state(g))&&(!needle||('#'+g.display_id).includes(needle)))
 const refused=(Array.isArray(data.results)?data.results:[]).filter(r=>!r.recovered_at&&(!needle||`#${r.display_id} ${r.page_name}`.toLowerCase().includes(needle)))
 const choosable=gaps.filter(g=>PICK.includes(state(g))).map(g=>g.display_id)
 const chosen=picked.filter(id=>choosable.includes(id))
 const pull=async()=>{if(!chosen.length)return;setBusy(true);setError('');try{await request(pullPath,{method:'POST',body:JSON.stringify({team,date:day,display_ids:chosen})});setPicked([]);setVersion(v=>v+1)}catch(e){setError(e instanceof Error?e.message:'Không lấy được đơn.')}finally{setBusy(false)}}
 const toggle=(id:string,on:boolean)=>setPicked(p=>on?[...new Set([...p,id])]:p.filter(x=>x!==id))
 return <div className="unified-review rv rv-delivery">
  {gaps.length>0&&<Section label="Đơn chưa về CRM" tone="wait" count={`${gaps.length} đơn · ${dm(day)}`}
   hint="Webcake có đơn nhưng không gửi sang. Khi bật Tự đọc đơn (Cấu hình kết nối → Cấu hình chung), CRM tự lấy ở lượt đọc kế tiếp."
   action={choosable.length>0&&<button type="button" className="rr-recheck crm-primary" disabled={busy||!chosen.length} onClick={()=>void pull()}>{busy?'Đang gửi…':`Lấy về CRM${chosen.length?` (${chosen.length})`:''}`}</button>}>
   <div className="ur-table"><table><thead><tr><th className="rv-check"><input type="checkbox" aria-label="Chọn tất cả đơn chưa về CRM" checked={choosable.length>0&&chosen.length===choosable.length} disabled={!choosable.length} onChange={e=>setPicked(e.target.checked?choosable:[])}/></th><th>Thời gian</th><th>Đơn</th><th>Ghi chú</th><th>Nguồn</th><th>Tình trạng</th><th></th></tr></thead>
   <tbody>{gaps.map(g=>{const s=state(g),can=PICK.includes(s);const k="g"+g.display_id,on=open===k;return <Fragment key={g.display_id}><tr className={`rv-row rd-click${on?" rv-open":""}`} aria-expanded={on} onClick={()=>setOpen(on?"":k)}>
    <td className="rv-check">{can&&<input type="checkbox" onClick={e=>e.stopPropagation()} aria-label={`Chọn đơn #${g.display_id}`} checked={chosen.includes(g.display_id)} onChange={e=>toggle(g.display_id,e.target.checked)}/>}</td>
    <td>{dm(day)} {hm(g.from)}{g.to?`–${hm(g.to)}`:''}</td>
    <td><strong>#{g.display_id}</strong></td>
    <td>{g.note||(s==='failed'?'Lần lấy trước chưa được':'Page chưa gửi về CRM')}</td>
    <td>Webcake</td>
    <td><span className="badge">{g.state_label||'Chưa về CRM'}</span></td><td/></tr>
    {on&&<tr className="rv-expanded"><td colSpan={7} className="rd-cell"><DetailLines lines={[["Mã",`Webcake #${g.display_id} · CRM chưa có dữ liệu đơn này`],["Đơn liền trước",g.before&&`${briefLine(g.before)} (đã có trong CRM)`],["Đơn liền sau",g.after&&`${briefLine(g.after)} (đã có trong CRM)`]]}/></td></tr>}</Fragment>})}</tbody></table></div>
  </Section>}
  {refused.length>0&&<Section label="Lượt gửi bị từ chối" tone="risk" count={`${refused.length} lượt · ${dm(day)}`}
   hint="Page gửi tới CRM nhưng sai khóa hoặc sai nội dung. Leader dán lại khóa Team trên page; lượt không có mã đơn không lấy lại được.">
   <div className="ur-table"><table><thead><tr><th className="rv-check"><span className="rv-sr">Chọn</span></th><th>Thời gian</th><th>Đơn</th><th>Page</th><th>Lý do</th><th>Tình trạng</th><th></th></tr></thead>
   <tbody>{refused.map(r=>{const k="r"+r.id,on=open===k;return <Fragment key={r.id}><tr className={`rv-row rd-click${on?" rv-open":""}`} aria-expanded={on} onClick={()=>setOpen(on?"":k)}><td className="rv-check"/>
    <td>{dm(day)} {hm(r.seen_at)}</td>
    <td>{r.display_id?<strong>#{r.display_id}</strong>:'—'}</td>
    <td>{r.page_name||'Chưa rõ'}</td>
    <td>{refusal[r.reason]}{r.attempts>1?` · ${r.attempts} lần`:''}</td>
    <td><span className="badge">{r.display_id?'Chưa về CRM':'Bỏ qua được'}</span></td><td/></tr>
    {on&&<tr className="rv-expanded"><td colSpan={7} className="rd-cell"><DetailLines lines={[["Mã",r.display_id?`Webcake #${r.display_id}`:"không có số đơn"],["Lượt gửi",dot(r.page_name||"page chưa rõ",r.key_config&&`cấu hình "${r.key_config}"`,r.key_hint&&`khóa …${r.key_hint}`,`${r.attempts} lần ${hm(r.seen_at)}${r.last_seen_at&&r.attempts>1?"–"+hm(r.last_seen_at):""}`,`${r.size} byte`)],["Ads",dot(r.ads_code,r.ads_name,r.campaign)]]}/></td></tr>}</Fragment>})}</tbody></table></div>
  </Section>}
 </div>
}
