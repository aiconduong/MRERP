import {useEffect,useState} from 'react'
import {request} from '../api'
import './webcake-sweep.css'

// ADR-0119 + user 02/12/2026 ("cho nhập nhiều sheet như sheet đơn hàng, sheet chi phí và có nút là lưu"): a Team keeps
// several Sheets. "Đơn hàng" adds the orders Webcake never sent; "Chi phí" is only compared with the Facebook/Google
// cost, never added to CPQC. The CRM reads the Sheets, never writes them.
type Kind='orders'|'costs'
type Source={uuid:string;kind:Kind;kind_label:string;title:string;gid:string;link:string;enabled:boolean;last_ok_at?:string|null;last_error?:string;error?:string;rows_seen:number;added_today:number}
type Data={service_account:string;sources:Source[]}
export const sheetsPath='/api/v1/crm/webcake/manage/sheets/'
const hm=(s?:string|null)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''
const n=(v:number)=>v.toLocaleString('vi-VN')
const KIND:Record<Kind,string>={orders:'Sheet đơn hàng',costs:'Sheet chi phí'}

function status(s:Source){
 if(s.error)return <span className="sw-status"><i className="sw-dot bad"/><b>{s.error}</b></span>
 if(!s.last_ok_at)return <span className="sw-status"><i className="sw-dot off"/><small>Chờ lượt đọc đầu</small></span>
 return <span className="sw-status"><i className="sw-dot"/><small>{s.kind==='costs'
  ?`Đọc được · ${n(s.rows_seen)} dòng · dùng để đối chiếu CPQC`
  :`Đọc lúc ${hm(s.last_ok_at)} · ${n(s.rows_seen)} dòng · hôm nay bổ sung ${n(s.added_today)} đơn`}</small></span>
}

export function SheetSourcesSettings({team}:{team:string}){
 const [data,setData]=useState<Data|null>(null),[link,setLink]=useState(''),[kind,setKind]=useState<Kind>('orders'),[busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{const c=new AbortController();setData(null);setError('');request<Data>(`${sheetsPath}?${new URLSearchParams({team})}`,{signal:c.signal}).then(setData).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Không tải được Sheet.')});return()=>c.abort()},[team])
 async function save(){
  if(!link.trim()||busy)return
  setBusy(true);setError('')
  try{setData(await request<Data>(sheetsPath,{method:'POST',body:JSON.stringify({team,link:link.trim(),kind})}));setLink('')}
  catch(e){setError(e instanceof Error?e.message:'Không lưu được Sheet.')}
  finally{setBusy(false)}
 }
 async function remove(s:Source){
  if(!window.confirm(`Bỏ ${KIND[s.kind]||'Sheet'} "${s.title||'Sheet'}"? Đơn đã bổ sung từ Sheet vẫn giữ.`))return
  setBusy(true);setError('')
  try{setData(await request<Data>(`${sheetsPath}${s.uuid}/`,{method:'DELETE'}))}
  catch(e){setError(e instanceof Error?e.message:'Không bỏ được Sheet.')}
  finally{setBusy(false)}
 }
 if(!data)return error?<p className="crm-error" role="alert">{error}</p>:<p role="status">Đang tải Sheet…</p>
 return <section className="sw sh" aria-label="Sheet của Team">
  {data.sources.length>0?<div className="table-wrap"><table className="sh-table" aria-label="Sheet đã lưu">
   <thead><tr><th>Loại</th><th>Sheet</th><th>Tình trạng</th><th><span className="sr-only">Bỏ</span></th></tr></thead>
   <tbody>{data.sources.map(s=><tr key={s.uuid}>
    <td className="sh-kind">{KIND[s.kind]||s.kind_label}</td>
    <td><a href={s.link} target="_blank" rel="noreferrer">{s.title||'Sheet'}</a></td>
    <td>{status(s)}</td>
    <td><button type="button" className="sw-remove" aria-label={`Bỏ ${s.title||'Sheet'}`} disabled={busy} onClick={()=>void remove(s)}>✕</button></td>
   </tr>)}</tbody>
  </table></div>:<p className="sh-empty">Chưa có Sheet nào.</p>}
  <form className="sh-add" onSubmit={e=>{e.preventDefault();void save()}}>
   <select aria-label="Loại Sheet" value={kind} disabled={busy} onChange={e=>setKind(e.target.value as Kind)}>
    <option value="orders">{KIND.orders}</option><option value="costs">{KIND.costs}</option>
   </select>
   <input aria-label="Link Sheet" value={link} disabled={busy} placeholder="Dán link Google Sheet (đúng trang tính)" onChange={e=>{setLink(e.target.value);setError('')}}/>
   <button type="submit" className="crm-primary" disabled={busy||!link.trim()}>{busy?'Đang lưu…':'Lưu'}</button>
  </form>
  {error&&<p className="crm-error" role="alert">{error}</p>}
  {data.service_account&&<SheetGuide account={data.service_account}/>}
 </section>
}

// User 02/12/2026: the steps sit behind one row the Leader opens and closes, not as fine print under the form.
function SheetGuide({account}:{account:string}){
 const [copied,setCopied]=useState(false)
 const project=account.split('@')[1]?.split('.')[0]||''
 const api=`https://console.cloud.google.com/apis/library/sheets.googleapis.com${project?`?project=${encodeURIComponent(project)}`:''}`
 async function copy(){try{await navigator.clipboard.writeText(account);setCopied(true);window.setTimeout(()=>setCopied(false),1500)}catch{/* the email stays on screen to copy by hand */}}
 return <details className="sh-guide">
  <summary>Hướng dẫn đối chiếu với Sheet</summary>
  <ol>
   <li><b>Chia sẻ Sheet</b> quyền <b>Người xem</b> cho <code>{account}</code> <button type="button" className="sh-copy" onClick={()=>void copy()}>{copied?'Đã chép':'Chép email'}</button></li>
   <li><b>Bật Google Sheets API</b> một lần cho cả công ty: mở <a href={api} target="_blank" rel="noreferrer">trang Google Sheets API</a>, bấm <b>Enable</b>. Cần người quản trị Google Cloud{project?<> của dự án <code>{project}</code></>:null}.</li>
   <li>Đợi 2–5 phút, chọn loại Sheet, dán link đúng trang tính rồi bấm <b>Lưu</b>.</li>
  </ol>
  <p><b>Sheet đơn hàng:</b> đơn có trong Sheet mà Webcake chưa gửi sẽ tự vào doanh số sau 30 phút. <b>Sheet chi phí:</b> chỉ để đối chiếu với CPQC Facebook/Google, không cộng thêm. CRM chỉ đọc Sheet, không sửa.</p>
 </details>
}
