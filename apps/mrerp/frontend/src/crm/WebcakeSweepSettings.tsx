import {useEffect,useState} from 'react'
import {request} from '../api'
import './webcake-sweep.css'

// ADR-0107 (26/11): "Cấu hình chung" of a Team. The Leader types the real Webcake workspace and a read key once;
// CRM then reads the orders of every page by itself. The key is write-only: only its last 4 characters come back.
export type SweepStatus={configured:boolean;enabled:boolean;webcake_org_id:string;key_hint:string;state:'off'|'no_key'|'key_expired'|'running'|'ok'|'error';pages_seen?:number;last_ok_at?:string|null;last_error?:string;orders_added_today?:number;progress?:{pages_done:number;pages_total:number}|null}
export const sweepPath='/api/v1/crm/webcake/manage/sweep/'
const hm=(s?:string|null)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''
const errors:Record<string,string>={no_order_access:'Khóa thấy page nhưng không xem được đơn: dán khóa của tài khoản có quyền xem đơn',rate_limited:'Webcake báo gọi quá nhanh, CRM sẽ đọc lại sau',upstream_unavailable:'Webcake tạm lỗi, CRM sẽ đọc lại sau',invalid_response:'Webcake trả dữ liệu lạ, đã dừng',configuration_changed:'Cấu hình vừa đổi, lượt sau đọc lại',permission_denied:'Thiếu quyền ERP của người cấu hình',no_pages_visible:'Khóa không thấy page nào · kiểm tra workspace và khóa'}

function Status({s}:{s:SweepStatus}){
 const n=(v?:number)=>(v??0).toLocaleString('vi-VN')
 if(s.state==='off')return <span className="sw-status"><i className="sw-dot off"/>Chưa bật</span>
 if(s.state==='no_key')return <span className="sw-status"><i className="sw-dot bad"/><b>Chưa có khóa đọc</b></span>
 if(s.state==='key_expired')return <span className="sw-status"><i className="sw-dot bad"/><b>Khóa hết hạn</b><small>· dán khóa mới, CRM tự đọc bù</small></span>
 if(s.state==='running')return <span className="sw-status"><i className="sw-dot run"/><b>Đang đọc</b><small>{s.progress?.pages_total?` · page ${n(s.progress.pages_done)} / ${n(s.progress.pages_total)}`:' · đang lấy danh sách page'}</small></span>
 if(s.state==='error')return <span className="sw-status"><i className="sw-dot warn"/><b>{errors[s.last_error??'']??'Lần đọc trước lỗi'}</b></span>
 return <span className="sw-status"><i className="sw-dot"/><b>Đang chạy</b><small> · {n(s.pages_seen)} page{s.last_ok_at?` · đọc lúc ${hm(s.last_ok_at)}`:''} · hôm nay tự lấy {n(s.orders_added_today)} đơn</small></span>
}

export function WebcakeSweepSettings({team}:{team:string}){
 const [s,setS]=useState<SweepStatus|null>(null),[org,setOrg]=useState(''),[key,setKey]=useState(''),[on,setOn]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('')
 const apply=(r:SweepStatus)=>{setS(r);setOrg(r.webcake_org_id);setOn(r.enabled)}
 useEffect(()=>{const c=new AbortController();setS(null);setError('');request<SweepStatus>(`${sweepPath}?${new URLSearchParams({team})}`,{signal:c.signal}).then(apply).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Không tải được cấu hình.')});return()=>c.abort()},[team])
 useEffect(()=>{if(s?.state!=='running')return;const t=setInterval(()=>{request<SweepStatus>(`${sweepPath}?${new URLSearchParams({team})}`).then(apply).catch(()=>undefined)},5000);return()=>clearInterval(t)},[team,s?.state])
 async function save(enabled=on){
  setBusy(true);setError('');setSaved('')
  try{apply(await request<SweepStatus>(sweepPath,{method:'PUT',body:JSON.stringify({team_uuid:team,webcake_org_id:org.trim(),token:key.trim(),enabled})}));setKey('');setSaved('Đã lưu')}
  catch(e){setError(e instanceof Error?e.message:'Không lưu được.');setOn(s?.enabled??false)}
  finally{setBusy(false)}
 }
 if(!s)return error?<p className="crm-error" role="alert">{error}</p>:<p role="status">Đang tải cấu hình…</p>
 return <section className="sw" aria-label="Cấu hình chung">
  <div className="sw-row"><label htmlFor="sw-org">Workspace Webcake</label><input id="sw-org" value={org} placeholder="Mã workspace, ví dụ 102285" onChange={e=>setOrg(e.target.value)} autoComplete="off"/></div>
  <div className="sw-row"><label htmlFor="sw-key">Khóa đọc</label><div className="sw-key"><input id="sw-key" type="password" value={key} autoComplete="off" placeholder={s.key_hint?`Đã lưu · …${s.key_hint}`:'Dán khóa của người quản trị workspace'} onChange={e=>setKey(e.target.value)}/><button type="button" className="crm-primary" disabled={busy||!org.trim()} onClick={()=>void save()}>{busy?'Đang lưu…':'Lưu'}</button></div></div>
  <div className="sw-row"><span>Tự đọc đơn mọi page</span><label className="sw-switch"><input type="checkbox" role="switch" checked={on} disabled={busy||!org.trim()} onChange={e=>{setOn(e.target.checked);void save(e.target.checked)}}/><i aria-hidden="true"/><span>{on?'Bật':'Tắt'}</span></label></div>
  <div className="sw-row"><span>Tình trạng</span><div><Status s={s}/>{(error||saved)&&<p className={error?'crm-error':'sw-saved'} role={error?'alert':'status'}>{error||saved}</p>}</div></div>
 </section>
}
