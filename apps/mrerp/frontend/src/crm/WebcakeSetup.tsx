// Operate: extend the existing CRM ledger; one row per owner, one copy drawer.
// Preserve Statistics and orders. No decorative cards or page registration.
import {useEffect, useState} from 'react'
import {request} from '../api'
import {OrderOverlay} from './OrderOverlay'
import './webcake-setup.css'

type Person = {uuid:string; name:string; code:string; source_code:string; state:string; pages:number; date_from:string|null}
type Setup = {results:Person[]; can_create:boolean; today:string; endpoint:string}
type Configuration = {name:string; endpoint:string; method:string; content_type:string; header:Record<string,string>; fields:{source:string;target:string}[]; date_from:string}
const labels:Record<string,string> = {ready:'Đã cấp',unconfigured:'Chưa cấp',disabled:'Đã tắt',conflict:'Cần đối chiếu'}

export function WebcakeSetup(){
 const [manualHeader,setManualHeader]=useState(false),[showHeader,setShowHeader]=useState(false)
 const [data,setData]=useState<Setup|null>(null),[error,setError]=useState(''),[search,setSearch]=useState(''),[revision,setRevision]=useState(0)
 const [selected,setSelected]=useState<Person|null>(null),[config,setConfig]=useState<Configuration|null>(null),[day,setDay]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(''),[detailError,setDetailError]=useState('')
 useEffect(()=>{let live=true;request<Setup>('/api/v1/crm/webcake/setup/').then(r=>{if(live){setData(r);setError('')}}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[revision])
 function close(){if(busy)return;setManualHeader(false);setShowHeader(false);setSelected(null);setConfig(null);setDetailError('');setCopied('')}
 async function load(person:Person,action:'create'|'configuration'){
  setBusy(true);setDetailError('');setCopied('')
  try{const result=await request<Configuration>('/api/v1/crm/webcake/setup/',{method:'POST',body:JSON.stringify({action,employee_uuid:person.uuid,...(action==='create'?{date_from:day}:{})})});setConfig(result);setRevision(v=>v+1)}catch(e){setDetailError((e as Error).message)}finally{setBusy(false)}
 }
 function open(person:Person){setManualHeader(false);setShowHeader(false);setSelected(person);setConfig(null);setDay(data?.today??'');setDetailError('');setCopied('');if(person.state==='ready')void load(person,'configuration')}
 async function copy(label:string,value:string){try{await navigator.clipboard.writeText(value);setCopied(`Đã sao chép ${label}`)}catch{if(label==='header')setManualHeader(true);setCopied(label==='header'?'Không sao chép được. Bấm Hiện header để sao chép thủ công.':'Không sao chép được. Chọn nội dung trong ô rồi sao chép.')}}
 const needle=search.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
 const rows=data?.results.filter(p=>`${p.name} ${p.code} ${p.source_code}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(needle))??[]
 return <section className="wc-setup">
  <div className="wc-setup-tools"><input type="search" aria-label="Tìm nhân sự Webcake" placeholder="Tìm tên hoặc mã nhân sự…" value={search} onChange={e=>setSearch(e.target.value)}/><button onClick={()=>setRevision(v=>v+1)}>Làm mới</button></div>
  <p className="wc-setup-note">Mỗi người một cấu hình. Dùng lại cho mọi page trong tài khoản Webcake của mình.</p>
  {error?<p role="alert" className="crm-error">{error}</p>:!data?<p role="status">Đang tải kết nối…</p>:!rows.length?<p>Chưa có nhân sự phù hợp trong Team đã cấu hình.</p>:<div className="table-wrap"><table><thead><tr><th>Nhân sự</th><th>Trạng thái</th><th>Page đã nhận</th><th><span className="sr-only">Cấu hình</span></th></tr></thead><tbody>{rows.map(p=><tr key={p.uuid}><td><strong>{p.source_code}</strong><small>{p.name} · {p.code}</small></td><td>{labels[p.state]}{p.date_from&&<small>Từ {p.date_from.split('-').reverse().join('/')}</small>}</td><td>{p.pages}</td><td>{p.state==='ready'?<button onClick={()=>open(p)}>Lấy cấu hình</button>:p.state==='unconfigured'&&data.can_create?<button className="crm-primary" onClick={()=>open(p)}>Cấp cấu hình</button>:p.state==='unconfigured'?<span>Liên hệ CEO/Leader</span>:<span>Liên hệ quản trị</span>}</td></tr>)}</tbody></table></div>}
  {selected&&<OrderOverlay title={`Webcake · ${selected.source_code}`} onClose={close}>
   <div className="ow-panel wc-configuration">
    <p>{selected.name}</p>
    {detailError&&<p className="crm-error" role="alert">{detailError}</p>}
    {busy?<p role="status">Đang lấy cấu hình…</p>:config?<>
     <p>Lưu một lần trong Webcake → chọn cấu hình này cho các page.</p>
     <label>Tên gợi nhớ<input readOnly value={config.name}/></label>
     <label>API URL · {config.method}<textarea rows={2} readOnly value={config.endpoint}/></label><button onClick={()=>copy('URL',config.endpoint)}>Sao chép URL</button>
     <p>Content type: <code>{config.content_type}</code></p>
     <label>API Request Header<input type={showHeader?'text':'password'} readOnly value={JSON.stringify(config.header)} autoComplete="off" spellCheck={false}/></label><button onClick={()=>copy('header',JSON.stringify(config.header))}>Sao chép header</button>{manualHeader&&<button onClick={()=>setShowHeader(v=>!v)}>{showHeader?'Ẩn header':'Hiện header'}</button>}
     <p className="wc-setup-note">Header này chỉ dành cho {selected.source_code}. Không dùng cho nhân sự khác.</p>
     <details><summary>Mapping trường · dùng chung mọi page</summary><p>Cột nguồn bên trái → tên gửi sang CRM bên phải.</p><table><thead><tr><th>Nguồn Webcake</th><th>Gửi sang CRM</th></tr></thead><tbody>{config.fields.map(f=><tr key={f.source}><td>{f.source}</td><td>{f.target}</td></tr>)}</tbody></table><button onClick={()=>copy('mapping',config.fields.map(f=>`${f.source}\t${f.target}`).join('\n'))}>Sao chép bảng mapping</button></details>
     <p><strong>Trên từng page:</strong> Hoàn thành form → Tất cả form → {config.name}.</p><p>Tắt “Đồng bộ đơn chưa hoàn tất” và “Chỉ gửi khi thanh toán hoàn tất”.</p>
     <p role="status" aria-live="polite">{copied}</p>
    </>:selected.state==='unconfigured'?<form onSubmit={e=>{e.preventDefault();void load(selected,'create')}}><label>Bắt đầu ghi doanh số từ<input type="date" required min={data?.today} value={day} onChange={e=>setDay(e.target.value)}/></label><p>Giữ số liệu trước ngày này. Không cấp nếu trùng kỳ đã có doanh số Sheet.</p><button className="crm-primary">Cấp cấu hình cho {selected.source_code}</button></form>:<button onClick={()=>void load(selected,'configuration')}>Thử lại</button>}
   </div>
  </OrderOverlay>}
 </section>
}
