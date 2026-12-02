import {useEffect,useState} from 'react'
import {request} from '../api'
import './webcake-sweep.css'

// ADR-0119 (user 01/12/2026): orders in the company Sheet that Webcake never sent to the CRM are added by themselves.
// The Leader pastes the Sheet link once a month (Enter adds it). The CRM reads it, never writes it.
type Source={uuid:string;title:string;gid:string;link:string;enabled:boolean;last_ok_at?:string|null;last_error?:string;error?:string;rows_seen:number;added_today:number}
type Data={service_account:string;sources:Source[]}
export const sheetsPath='/api/v1/crm/webcake/manage/sheets/'
const hm=(s?:string|null)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''

export function SheetSourcesSettings({team}:{team:string}){
 const [data,setData]=useState<Data|null>(null),[link,setLink]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{const c=new AbortController();setData(null);setError('');request<Data>(`${sheetsPath}?${new URLSearchParams({team})}`,{signal:c.signal}).then(setData).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Không tải được Sheet.')});return()=>c.abort()},[team])
 async function add(){
  if(!link.trim()||busy)return
  setBusy(true);setError('')
  try{setData(await request<Data>(sheetsPath,{method:'POST',body:JSON.stringify({team,link:link.trim()})}));setLink('')}
  catch(e){setError(e instanceof Error?e.message:'Không thêm được Sheet.')}
  finally{setBusy(false)}
 }
 async function remove(s:Source){
  setBusy(true);setError('')
  try{setData(await request<Data>(`${sheetsPath}${s.uuid}/`,{method:'DELETE'}))}
  catch(e){setError(e instanceof Error?e.message:'Không bỏ được Sheet.')}
  finally{setBusy(false)}
 }
 if(!data)return error?<p className="crm-error" role="alert">{error}</p>:null
 return <section className="sw" aria-label="Sheet data công ty">
  <div className="sw-row"><span>Sheet data công ty</span><div>
   {data.sources.map(s=><p key={s.uuid} className="sw-sheet"><a href={s.link} target="_blank" rel="noreferrer">{s.title||'Sheet'}</a>
    {s.error?<span className="sw-status"><i className="sw-dot bad"/><b>{s.error}</b></span>
     :<span className="sw-status"><i className={`sw-dot${s.last_ok_at?'':' off'}`}/><small>{s.last_ok_at?`đọc lúc ${hm(s.last_ok_at)} · ${s.rows_seen.toLocaleString('vi-VN')} dòng · hôm nay bổ sung ${s.added_today.toLocaleString('vi-VN')} đơn`:'chờ lượt đọc đầu'}</small></span>}
    <button type="button" className="sw-remove" aria-label={`Bỏ ${s.title||'Sheet'}`} disabled={busy} onClick={()=>void remove(s)}>✕</button></p>)}
   <input aria-label="Link Sheet data" value={link} disabled={busy} placeholder="Dán link Sheet rồi Enter" onChange={e=>{setLink(e.target.value);setError('')}} onKeyDown={e=>{if(e.key==='Enter')void add()}}/>
   {data.service_account&&<small className="sw-hint">Chia sẻ Sheet quyền Người xem cho <b>{data.service_account}</b>. Đơn có trong Sheet mà Webcake chưa gửi sẽ tự vào doanh số sau 30 phút.</small>}
   {error&&<p className="crm-error" role="alert">{error}</p>}
  </div></div>
 </section>
}
