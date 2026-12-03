import {useEffect,useState,type ReactNode} from 'react'
import {request} from '../api'
import './webcake-sweep.css'

// ADR-0119 + user 02/12/2026 ("cho nhập nhiều sheet như sheet đơn hàng, sheet chi phí và có nút là lưu"): a Team keeps
// several Sheets. "Đơn hàng" adds the orders Webcake never sent; "Chi phí" is only compared with the Facebook/Google
// cost, never added to CPQC. The CRM reads the Sheets, never writes them.
// ADR-0125 (user 03/12/2026): "Danh sách đen" is the Team's `sdt` tab; its numbers block that Team's orders only.
// ADR-0126 (user 03/12/2026): "từ dropdown của sheet đơn hàng hoặc chi phí thì mở ra sẽ thấy các vấn đề tương ứng";
// each Sheet kind opens to its tasks, why the numbers differ, and the orders / ad accounts on one side only.
type Kind='orders'|'costs'|'blacklist'
type Source={uuid:string;kind:Kind;kind_label:string;title:string;gid:string;link:string;enabled:boolean;last_ok_at?:string|null;last_error?:string;error?:string;rows_seen:number;added_today:number}
type Data={service_account:string;sources:Source[]}
type Action={label:string;target:'erp_people'|'review'|'cpqc';reason?:string}
type Task={kind:string;level:'bad'|'warn';title:string;detail?:string;steps?:string[];codes?:{code:string;orders?:number;amount?:string|null}[];accounts?:{id:string;name:string}[];action?:Action}
type Reason={kind:string;orders:number;amount:string|null;label:string;detail:string}
type SheetOnly={at:string;phone:string;code:string;product:string;option:string;amount:string|null;currency:string;why:string;why_text:string;note:string}
type CrmOnly={at:string|null;phone:string;page:string;amount:string|null;currency:string}
type Compare={error?:string;error_text?:string;crm_total?:string;sheet_total?:string;difference?:string;crm_orders?:number;sheet_orders?:number;reasons?:Reason[];sheet_only?:SheetOnly[];sheet_only_count?:number;crm_only?:CrmOnly[];crm_only_count?:number}
type SheetRead={read_at:string|null;error:string;error_text:string}|null
type Missing={id:string;name?:string;platform:string;why:string;why_text:string}
type Health={month:string;orders:{sheet:SheetRead;tasks:Task[];compare:Compare|null};costs:{sheet:SheetRead;tasks:Task[];missing_accounts:Missing[]|null;compare_note:string}}
export const sheetsPath='/api/v1/crm/webcake/manage/sheets/'
const ZONE='Asia/Ho_Chi_Minh'
const hm=(s?:string|null)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:ZONE}):''
const dm=(s?:string|null)=>s?new Date(s).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:ZONE}).replace(',',''):''
const n=(v:number)=>v.toLocaleString('vi-VN')
const vnd=(v?:string|null)=>v==null?'—':n(Number(v))
const signed=(v?:string|null)=>{const x=Number(v||0);return x===0?'0':(x>0?'+':'−')+n(Math.abs(x))}
const tone=(v?:string|null)=>Number(v||0)<0?'neg':Number(v||0)>0?'pos':'no'
const KIND:Record<Kind,string>={orders:'Sheet đơn hàng',costs:'Sheet chi phí',blacklist:'Danh sách đen'}
const thisMonth=()=>new Date().toLocaleDateString('sv-SE',{timeZone:ZONE}).slice(0,7)

function status(s:Source){
 if(s.error)return <span className="sw-status"><i className="sw-dot bad"/><b>{s.error}</b></span>
 if(!s.last_ok_at)return <span className="sw-status"><i className="sw-dot off"/><small>Chờ lượt đọc đầu</small></span>
 return <span className="sw-status"><i className="sw-dot"/><small>{s.kind==='costs'
  ?`Đọc được · ${n(s.rows_seen)} dòng · dùng để đối chiếu CPQC`
  :s.kind==='blacklist'?`Đọc lúc ${hm(s.last_ok_at)} · đang chặn ${n(s.rows_seen)} số của Team`
  :`Đọc lúc ${hm(s.last_ok_at)} · ${n(s.rows_seen)} dòng · hôm nay bổ sung ${n(s.added_today)} đơn`}</small></span>
}

export function SheetSourcesSettings({team,onCpqc}:{team:string;onCpqc?:()=>void}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [month,setMonth]=useState(thisMonth),[health,setHealth]=useState<Health|null>(null),[healthError,setHealthError]=useState(''),[revision,setRevision]=useState(0)
 useEffect(()=>{const c=new AbortController();setData(null);setError('');request<Data>(`${sheetsPath}?${new URLSearchParams({team})}`,{signal:c.signal}).then(setData).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Không tải được Sheet.')});return()=>c.abort()},[team])
 useEffect(()=>{const c=new AbortController();setHealth(null);setHealthError('');request<Health>(`${sheetsPath}health/?${new URLSearchParams({team,month})}`,{signal:c.signal}).then(setHealth).catch(e=>{if(!c.signal.aborted)setHealthError(e instanceof Error?e.message:'Chưa tải được việc cần làm.')});return()=>c.abort()},[team,month,revision])
 async function save(kind:Kind,link:string){
  setBusy(true);setError('')
  try{setData(await request<Data>(sheetsPath,{method:'POST',body:JSON.stringify({team,link,kind})}));setRevision(v=>v+1);return true}
  catch(e){setError(e instanceof Error?e.message:'Không lưu được Sheet.');return false}
  finally{setBusy(false)}
 }
 async function remove(s:Source){
  if(!window.confirm(`Bỏ ${KIND[s.kind]||'Sheet'} "${s.title||'Sheet'}"? ${s.kind==='blacklist'?'Các số đã đọc vẫn chặn cho đến khi dán tab mới.':'Đơn đã bổ sung từ Sheet vẫn giữ.'}`))return
  setBusy(true);setError('')
  try{setData(await request<Data>(`${sheetsPath}${s.uuid}/`,{method:'DELETE'}));setRevision(v=>v+1)}
  catch(e){setError(e instanceof Error?e.message:'Không bỏ được Sheet.')}
  finally{setBusy(false)}
 }
 function go(a:Action){
  if(a.target==='cpqc'){onCpqc?.();return}
  window.location.assign(a.target==='erp_people'?'/?workspace=people':`/crm/orders?${new URLSearchParams({view:'review',team})}`)
 }
 if(!data)return error?<p className="crm-error" role="alert">{error}</p>:<p role="status">Đang tải Sheet…</p>
 const mine=(k:Kind)=>data.sources.filter(s=>s.kind===k)
 const slot=(k:Kind)=><SheetSlot kind={k} sources={mine(k)} busy={busy} onSave={link=>save(k,link)} onRemove={remove}/>
 const o=health?.orders,c=health?.costs
 return <section className="sw sh" aria-label="Sheet của Team">
  <div className="shp-top"><label>Tháng<input type="month" aria-label="Tháng đối chiếu" value={month} max={thisMonth()} onChange={e=>e.target.value&&setMonth(e.target.value)}/></label>
   {healthError?<span className="crm-error" role="alert">{healthError}</span>:!health&&<span role="status" className="shp-muted">Đang kiểm tra…</span>}</div>
  {error&&<p className="crm-error" role="alert">{error}</p>}
  <Panel title={KIND.orders} sources={mine('orders')} read={o?.sheet} count={o?orderCount(o.tasks,o.compare):''} bad={!!o&&(o.tasks.length>0||Number(o.compare?.difference||0)!==0)} open>
   {slot('orders')}
   {o?.compare?.error?<p className="shp-note bad">{o.compare.error_text}</p>:o?.compare&&<OrderWhy c={o.compare} month={month}/>}
   <Tasks tasks={o?.tasks} onGo={go}/>
   {o?.compare&&!o.compare.error&&<OrderLists c={o.compare}/>}
  </Panel>
  <Panel title={KIND.costs} sources={mine('costs')} read={c?.sheet} count={c?costCount(c.tasks,c.missing_accounts):''} bad={!!c&&(c.tasks.length>0||!!c.missing_accounts?.length)} open={!!c&&c.tasks.length>0}>
   {slot('costs')}
   {c&&mine('costs').length>0&&<p className="shp-note">{c.compare_note}</p>}
   <Tasks tasks={c?.tasks} onGo={go}/>
   {c?.missing_accounts&&<Accounts rows={c.missing_accounts} onGo={()=>onCpqc?.()}/>}
  </Panel>
  <Panel title={KIND.blacklist} sources={mine('blacklist')} read={null} count={mine('blacklist').length?'Đang dùng':'Chưa có'} bad={false}>
   {slot('blacklist')}
  </Panel>
  {data.service_account&&<SheetGuide account={data.service_account}/>}
 </section>
}

function orderCount(tasks:Task[],c:Compare|null){
 const parts=[]
 if(c&&!c.error&&c.difference&&Number(c.difference)!==0)parts.push(`lệch ${signed(c.difference)} ₫`)
 if(tasks.length)parts.push(`${tasks.length} việc`)
 return parts.join(' · ')||'Ổn'
}
function costCount(tasks:Task[],missing:Missing[]|null){
 const parts=[]
 if(missing?.length)parts.push(`thiếu ${missing.length} tài khoản`)
 if(tasks.length)parts.push(`${tasks.length} việc`)
 return parts.join(' · ')||'Ổn'
}

function Panel({title,sources,read,count,bad,open,children}:{title:string;sources:Source[];read:SheetRead|undefined;count:string;bad:boolean;open?:boolean;children:ReactNode}){
 const name=sources.map(s=>s.title||'Sheet').join(', ')
 const line=!sources.length?'Chưa dán Sheet':read?.error?`${name} · chưa đọc được`:read?.read_at?`${name} · đọc lúc ${hm(read.read_at)}`:name
 return <details className="shp" open={open}>
  <summary><span className="shp-chev" aria-hidden="true"/><span><span className="shp-ttl">{title}</span><span className="shp-src">{line}</span></span><span className={`shp-count ${bad?'bad':'ok'}`}>{count}</span></summary>
  <div className="shp-body">{read?.error&&<p className="shp-note bad" role="alert">{read.error_text||'Chưa đọc được Sheet.'} Việc cần làm bên dưới vẫn tính từ dữ liệu CRM.</p>}{children}</div>
 </details>
}

function SheetSlot({kind,sources,busy,onSave,onRemove}:{kind:Kind;sources:Source[];busy:boolean;onSave:(link:string)=>Promise<boolean>;onRemove:(s:Source)=>void}){
 const [link,setLink]=useState('')
 return <div className="shp-slot">
  {sources.length>0&&<ul className="shp-saved" aria-label={`${KIND[kind]} đã lưu`}>{sources.map(s=><li key={s.uuid}>
   <a href={s.link} target="_blank" rel="noreferrer">{s.title||'Sheet'}</a>{status(s)}
   <button type="button" className="sw-remove" aria-label={`Bỏ ${s.title||'Sheet'}`} disabled={busy} onClick={()=>onRemove(s)}>Bỏ</button></li>)}</ul>}
  <form className="shp-link" onSubmit={async e=>{e.preventDefault();if(link.trim()&&!busy&&await onSave(link.trim()))setLink('')}}>
   <input aria-label={`Link ${KIND[kind]}`} value={link} disabled={busy} placeholder={sources.length?'Dán link Sheet khác (đúng trang tính)':'Dán link Google Sheet (đúng trang tính)'} onChange={e=>setLink(e.target.value)}/>
   <button type="submit" className="crm-primary" disabled={busy||!link.trim()}>{busy?'Đang lưu…':'Lưu'}</button>
  </form>
 </div>
}

function OrderWhy({c,month}:{c:Compare;month:string}){
 const total=(c.reasons||[]).reduce((s,r)=>s+Number(r.amount||0),0)
 return <div className="shp-why"><h3>Doanh số tháng {Number(month.slice(5))} {Number(c.difference||0)===0?'khớp':`lệch ${signed(c.difference)} ₫`} · vì sao</h3><table><tbody>
  <tr><td>CRM <b>{vnd(c.crm_total)}</b> ({n(c.crm_orders||0)} đơn) · Sheet <b>{vnd(c.sheet_total)}</b> ({n(c.sheet_orders||0)} đơn)</td><td className={`v ${tone(c.difference)}`}>{signed(c.difference)}</td></tr>
  {(c.reasons||[]).map(r=><tr key={r.kind}><td>{r.label}{r.detail&&<small>{r.detail}</small>}</td><td className={`v ${tone(r.amount)}`}>{signed(r.amount)}</td></tr>)}
  <tr className="tot"><td>Cộng các lý do</td><td className={`v ${tone(String(total))}`}>{signed(String(total))}</td></tr>
 </tbody></table></div>
}

function Tasks({tasks,onGo}:{tasks?:Task[];onGo:(a:Action)=>void}){
 if(!tasks)return null
 if(!tasks.length)return <p className="shp-done">Không có việc cần làm.</p>
 return <ol className="shp-tasks" aria-label="Việc cần làm">{tasks.map((t,i)=><li key={t.kind+i} className={`shp-task ${t.level}`}>
  <span className="shp-n" aria-hidden="true">{i+1}</span>
  <div><b>{t.title}</b>
   {!!t.codes?.length&&<div className="shp-chips">{t.codes.slice(0,4).map(x=><span key={x.code}><b>{x.code}</b>{x.orders!=null&&` ${n(x.orders)} đơn`}</span>)}{t.codes.length>4&&<span>+{t.codes.length-4} mã</span>}</div>}
   {!!t.accounts?.length&&<div className="shp-chips">{t.accounts.slice(0,4).map(a=><span key={a.id}>{a.name||a.id}</span>)}{t.accounts.length>4&&<span>+{t.accounts.length-4} tài khoản</span>}</div>}
   {t.detail&&<p>{t.detail}</p>}
   {!!t.steps?.length&&<ol>{t.steps.map(s=><li key={s}>{s}</li>)}</ol>}
  </div>
  {t.action&&<button type="button" className="shp-act" onClick={()=>onGo(t.action!)}>{t.action.label}</button>}
 </li>)}</ol>
}

function OrderLists({c}:{c:Compare}){
 const [tab,setTab]=useState<'sheet'|'crm'>('sheet'),[all,setAll]=useState(false)
 const sheet=c.sheet_only||[],crm=c.crm_only||[]
 if(!c.sheet_only_count&&!c.crm_only_count)return <p className="shp-done">Mọi đơn trong Sheet đều có trong CRM và ngược lại.</p>
 const rows=tab==='sheet'?sheet:crm,shown=all?rows:rows.slice(0,20),count=tab==='sheet'?c.sheet_only_count||0:c.crm_only_count||0
 return <div className="shp-lists">
  <div className="shp-ltabs" role="tablist" aria-label="Đơn chỉ có một bên">
   <button role="tab" aria-selected={tab==='sheet'} onClick={()=>{setTab('sheet');setAll(false)}}>Sheet có, CRM chưa cộng<span>{n(c.sheet_only_count||0)}</span></button>
   <button role="tab" aria-selected={tab==='crm'} onClick={()=>{setTab('crm');setAll(false)}}>CRM có, Sheet không<span>{n(c.crm_only_count||0)}</span></button>
  </div>
  <div className="shp-tw"><table aria-label={tab==='sheet'?'Đơn Sheet có, CRM chưa cộng':'Đơn CRM có, Sheet không'}>
   {tab==='sheet'?<><thead><tr><th>Giờ đặt</th><th>Khách</th><th>Mã Ads</th><th>Sản phẩm</th><th className="v">Tiền</th><th>Vì sao</th></tr></thead>
    <tbody>{(shown as SheetOnly[]).map((r,i)=><tr key={i}><td>{dm(r.at)}</td><td>{r.phone}</td><td>{r.code&&<span className="shp-code">{r.code}</span>}</td><td>{r.product||r.option}</td><td className="v">{r.amount!=null?`${n(Number(r.amount))} ${r.currency}`:'Không đọc được giá'}</td><td><span className={`shp-r ${r.why==='pending'||r.why==='recent'?'warn':'bad'}`}>{r.why_text}</span>{r.note&&<small>{r.note}</small>}</td></tr>)}</tbody></>
   :<><thead><tr><th>Giờ đặt</th><th>Khách</th><th>Page</th><th className="v">Tiền</th></tr></thead>
    <tbody>{(shown as CrmOnly[]).map((r,i)=><tr key={i}><td>{dm(r.at)}</td><td>{r.phone}</td><td>{r.page}</td><td className="v">{r.amount!=null?`${n(Number(r.amount))} ${r.currency}`:'—'}</td></tr>)}</tbody></>}
  </table></div>
  {rows.length>20&&!all&&<button type="button" className="shp-more" onClick={()=>setAll(true)}>Xem thêm {n(rows.length-20)} đơn</button>}
  {count>rows.length&&<p className="shp-muted">Đang hiện {n(rows.length)} / {n(count)} đơn mới nhất.</p>}
 </div>
}

function Accounts({rows,onGo}:{rows:Missing[];onGo:()=>void}){
 if(!rows.length)return <p className="shp-done">Mọi tài khoản quảng cáo trong Sheet đều có trong CRM.</p>
 return <div className="shp-lists"><h3>Tài khoản quảng cáo có trong Sheet, CRM chưa đọc · {rows.length}</h3><div className="shp-tw"><table aria-label="Tài khoản có trong Sheet, CRM chưa đọc">
  <thead><tr><th>Tài khoản</th><th>Nền tảng</th><th>Vì sao CRM chưa có</th><th><span className="sr-only">Thao tác</span></th></tr></thead>
  <tbody>{rows.map(r=><tr key={r.id}><td>{r.name||r.id}{r.name&&<small>{r.id}</small>}</td><td>{r.platform}</td><td><span className={`shp-r ${r.why==='not_added'?'bad':'warn'}`}>{r.why_text}</span></td>
   <td><button type="button" className="shp-act" onClick={onGo}>{r.platform==='Google'?'Xem MCC':'Thêm tài khoản'}</button></td></tr>)}</tbody>
 </table></div></div>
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
   <li>Đợi 2–5 phút, mở đúng mục Sheet, dán link đúng trang tính rồi bấm <b>Lưu</b>.</li>
  </ol>
  <p><b>Sheet đơn hàng:</b> đơn có trong Sheet mà Webcake chưa gửi sẽ tự vào doanh số sau 30 phút. <b>Sheet chi phí:</b> chỉ để đối chiếu với CPQC Facebook/Google, không cộng thêm. <b>Danh sách đen:</b> dán link tab số điện thoại (cột A); đơn mới có số trong danh sách bị loại, chỉ áp cho Team này, đọc lại mỗi 10 phút. Tháng mới dán link file tháng đó. CRM chỉ đọc Sheet, không sửa. Việc cần làm (mã chưa có nhân sự, người đã nghỉ, lệch mã, token lỗi) vẫn hiện khi không dán Sheet.</p>
 </details>
}
