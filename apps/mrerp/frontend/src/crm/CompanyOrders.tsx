import { Select } from '../ui/kit'
import { oncePerPerson } from './people'
import {PriceEditor,nativeMoney,type ComboPricing} from './ComboPrice'
import { useEffect, useState } from 'react'
import { request } from '../api'
import { crm, type CRMContext } from './crm-api'
import { kitRoot } from './ops-ui'

type SourceRow = {pricing?:ComboPricing;row_number:number;state:string;errors:string[];excluded_reason?:string;source_code?:string;unmapped?:boolean;date?:string;placed_at?:string;customer_name?:string;customer_phone?:string;product?:string;package?:string;employee_name?:string;team_name?:string}
type Preview = {uuid:string;version:number;rows:SourceRow[];counts:Record<string,number>;errors:unknown[];committed_at?:string;result:Record<string,number>}
const labels:Record<string,string>={ready:'Sẵn sàng nhập',pending:'Cần kiểm tra',existing:'Đã có',excluded:'Bị loại',error:'Lỗi'}
const base='/api/v1/crm/'
export function CompanyOrderImport({onCommitted,onClose}:{onCommitted:()=>void;onClose:()=>void}) {
  const [file,setFile]=useState<File|null>(null),[zone,setZone]=useState('Asia/Ho_Chi_Minh'),[mapping,setMapping]=useState<Record<string,string>>({})
  const [ctx,setCtx]=useState<CRMContext|null>(null),[preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [editingPrice,setEditingPrice]=useState<SourceRow|null>(null)
  const [group,setGroup]=useState('ready'),[page,setPage]=useState(1)
  useEffect(()=>{crm.context().then(setCtx).catch(e=>setError(e.message))},[])
  async function inspect(){
    if(!file)return
    setBusy(true);setError('')
    const body=new FormData();body.append('kind','company_orders');body.append('file',file);body.append('timezone',zone);body.append('mapping',JSON.stringify(mapping))
    try{const p=await request<Preview>(base+'imports/',{method:'POST',body});setPreview(p);setEditingPrice(null);setGroup(p.errors.length?'error':'ready');setPage(1)}catch(e){setError(e instanceof Error?e.message:'Không đọc được file.')}finally{setBusy(false)}
  }
  async function commit(){
    if(!preview)return
    setBusy(true);setError('')
    try{const p=await request<Preview>(base+`imports/${preview.uuid}/commit/`,{method:'POST',body:JSON.stringify({version:preview.version})});setPreview(p);onCommitted()}catch(e){setError(e instanceof Error?e.message:'Không nhập được.')}finally{setBusy(false)}
  }
  const visible=preview?.rows.filter(r=>r.state===group)??[]
  const codes=[...new Set(preview?.rows.filter(r=>r.unmapped).map(r=>r.source_code??'')??[])]
  return <section {...kitRoot} className="tw kit-auto company-orders grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" aria-busy={busy}>
    <p className="ow-import-steps text-[13px] font-medium text-ink-2">{preview?.committed_at?'✓ Chọn file → ✓ Kiểm tra → Hoàn tất':preview?'✓ Chọn file → Kiểm tra → Nhập':'Chọn file → Kiểm tra → Nhập'}</p>
    {error&&<p className="crm-error" role="alert">{error}</p>}
    {preview?.committed_at?<div className="crm-success grid justify-items-start gap-2" role="status"><h3>Đã nhập dữ liệu</h3><p>{preview.result.created} đơn mới · {preview.result.pending} cần kiểm tra · {preview.result.excluded} bị loại · {preview.result.unchanged} đã có</p><button onClick={onClose}>Xem đơn hàng</button></div>:<>
    <div className="company-import-controls flex flex-wrap items-end gap-4 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)]"><label>File XLSX<input type="file" accept=".xlsx" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setPreview(null);setMapping({})}}/></label><label>Múi giờ nguồn<Select wrapperClassName="w-full" value={zone} disabled={busy} onChange={e=>{setZone(e.target.value);setPreview(null)}}><option value="Asia/Ho_Chi_Minh">Việt Nam (UTC+7)</option><option value="Asia/Manila">Philippines (UTC+8)</option><option value="Asia/Kuala_Lumpur">Malaysia (UTC+8)</option><option value="Asia/Bangkok">Thái Lan (UTC+7)</option></Select></label><button className="crm-primary" disabled={!file||busy||!ctx} onClick={inspect}>{busy?'Đang xử lý…':'Xem trước'}</button></div>
    <p className="muted">XLSX không tiêu đề · Tối đa 10 MB / 5.000 dòng</p>
    {codes.map(code=><label key={code}>Ghép mã {code||'(trống)'}<Select wrapperClassName="w-full" value={mapping[code]??''} disabled={busy} onChange={e=>{setMapping({...mapping,[code]:e.target.value});setPreview(p=>p?{...p,errors:[{}]}:p)}}><option value="">Chọn nhân sự và Team</option>{oncePerPerson(ctx?.employees??[]).map(e=><option key={e.uuid} value={e.uuid}>{e.name} · {e.code} · {ctx?.teams.find(t=>t.uuid===e.team_uuid)?.name}</option>)}</Select></label>)}
    {codes.length>0&&<p className="muted">Ghép xong, bấm Xem trước để kiểm tra lại.</p>}
    {preview&&<><label className="max-w-xs">Nhóm kết quả<Select wrapperClassName="w-full" value={group} onChange={e=>{setGroup(e.target.value);setPage(1)}}>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v} ({preview.counts[k]??0})</option>)}</Select></label>
    <div className="table-wrap max-h-[60dvh] [&_td]:max-w-[320px] [&_td]:[overflow-wrap:anywhere]"><table><thead><tr><th>Dòng / Ngày</th><th>Khách / SĐT</th><th>Sản phẩm</th><th>Nhân sự / Team</th><th>Tiền hàng / Phí ship</th><th>Kết quả</th></tr></thead><tbody>{visible.slice((page-1)*50,page*50).map(r=><tr key={r.row_number}><td>{r.row_number}<small>{r.date}</small></td><td>{r.customer_name}<small>{r.customer_phone}</small></td><td>{r.product}<small>{r.package}</small></td><td>{r.employee_name||r.source_code||'—'}<small>{r.team_name}</small></td><td>{r.pricing?.amount!=null?nativeMoney(r.pricing.amount,r.pricing.currency):'Cần xác nhận giá'}<small>Ship: {nativeMoney(r.pricing?.shipping,r.pricing?.currency)}</small>{['ready','pending'].includes(r.state)&&<button className="mt-1 h-7 px-2.5 text-xs" disabled={busy} onClick={()=>setEditingPrice(r)}>Sửa giá</button>}</td><td>{r.errors.length?r.errors.join(' '):labels[r.state]}{r.excluded_reason&&<small>{r.excluded_reason}</small>}</td></tr>)}</tbody></table></div>
    {editingPrice&&<PriceEditor key={`${preview.uuid}-${editingPrice.row_number}`} price={editingPrice.pricing} version={preview.version} url={base+`imports/${preview.uuid}/rows/${editingPrice.row_number}/price/`} onClose={()=>setEditingPrice(null)} onSaved={value=>{setPreview(value as Preview);setEditingPrice(null)}}/>}
    {!visible.length&&<p>Không có dòng trong nhóm này.</p>}
    {visible.length>50&&<div className="pagination flex flex-wrap items-center gap-3 text-[13px] tabular-nums"><button disabled={page===1} onClick={()=>setPage(page-1)}>Trước</button><span>Trang {page} / {Math.ceil(visible.length/50)}</span><button disabled={page*50>=visible.length} onClick={()=>setPage(page+1)}>Sau</button></div>}
    <div className="crm-import-footer flex items-center justify-between gap-4 border-t border-line pt-4 text-[13px] text-ink-3 max-sm:flex-col max-sm:items-stretch"><span>{preview.counts.ready??0} đơn · {preview.counts.pending??0} cần kiểm tra</span><button className="crm-primary" disabled={busy||!!editingPrice||preview.errors.length>0} onClick={commit}>Xác nhận nhập</button></div></>}
    </>}
  </section>
}

type Pending={uuid:string;version:number;row:SourceRow;matches?:{code:string;placed_at?:string;customer_name?:string;package?:string;employee_name?:string}[]}
export function CompanyOrderReview({onChanged,onClose}:{onChanged:()=>void;onClose:()=>void}){
  const [rows,setRows]=useState<Pending[]>([]),[count,setCount]=useState(0),[page,setPage]=useState(1),[revision,setRevision]=useState(0)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reason,setReason]=useState<Record<string,string>>({})
  useEffect(()=>{let current=true;setBusy(true);request<{count:number;results:Pending[]}>(base+`company-orders/review/?page=${page}`).then(r=>{if(current){setRows(r.results);setCount(r.count)}}).catch(e=>{if(current)setError(e.message)}).finally(()=>{if(current)setBusy(false)});return()=>{current=false}},[page,revision])
  async function resolve(item:Pending,action:string){setBusy(true);setError('');try{await request(base+`company-orders/review/${item.uuid}/`,{method:'POST',body:JSON.stringify({version:item.version,action,reason:reason[item.uuid]??''})});setRevision(x=>x+1);onChanged()}catch(e){setError(e instanceof Error?e.message:'Chưa xử lý được.');setBusy(false)}}
  return <section {...kitRoot} className="tw kit-auto crm-import company-orders company-review grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-card border border-line bg-surface p-4 shadow-card" aria-busy={busy}><div className="crm-section-heading mb-2 flex items-center justify-between gap-4"><h2 className="text-[17px]">Cần kiểm tra ({count})</h2><button onClick={onClose}>Đóng</button></div>
    {error&&<p className="crm-error flex! flex-wrap items-center justify-between gap-3" role="alert">{error}<button onClick={()=>{setError('');setRevision(x=>x+1)}}>Thử lại</button></p>}
    {!rows.length&&!busy&&<p>Không có đơn chờ kiểm tra.</p>}
    {rows.map(item=><details className="company-review-row group border-b border-line last:border-b-0" key={item.uuid}><summary className="flex list-none items-center gap-4 py-3 text-[13px] font-normal max-sm:flex-wrap max-sm:gap-2 [&::-webkit-details-marker]:hidden"><span aria-hidden className="flex-none text-ink-3 transition-transform group-open:rotate-90">▸</span><span className="min-w-0 flex-1"><strong>{item.row.customer_name}</strong><small className="mt-1 block">{item.row.customer_phone} · Dòng {item.row.row_number}</small></span><span className="company-review-product min-w-0 flex-[1.4] [overflow-wrap:anywhere] max-sm:basis-full max-sm:pl-5">{item.row.product}</span><span className="company-review-owner min-w-0 flex-1 text-ink-3 max-sm:hidden">{item.row.employee_name} · {item.row.team_name}</span></summary><div className="company-review-body grid gap-3 px-5 pb-4 text-[13px] [overflow-wrap:anywhere] max-sm:px-0"><p>{item.row.product} · {item.row.date}</p><p>{item.row.employee_name} · {item.row.team_name} · Dòng {item.row.row_number}</p><p>{item.row.package} · {item.row.placed_at}</p><details><summary>Đơn liên quan ({item.matches?.length??0})</summary>{item.matches?.map((m,i)=><p key={i}>{m.code} · {m.customer_name} · {m.employee_name} · {m.placed_at}<br/>{m.package}</p>)}{!item.matches?.length&&<p>Không có chi tiết đơn liên quan trong phạm vi được xem.</p>}</details><label>Lý do xử lý<input maxLength={1000} value={reason[item.uuid]??''} onChange={e=>setReason({...reason,[item.uuid]:e.target.value})}/></label><div className="company-review-actions flex flex-wrap gap-3"><button disabled={busy||!reason[item.uuid]?.trim()} onClick={()=>resolve(item,'keep')}>Giữ là đơn riêng</button><button disabled={busy||!reason[item.uuid]?.trim()} onClick={()=>resolve(item,'exclude')}>Loại trùng</button></div></div></details>)}
    {count>50&&<div className="pagination mt-3 flex flex-wrap items-center gap-3 text-[13px] tabular-nums"><button disabled={busy||page===1} onClick={()=>setPage(page-1)}>Trước</button><span>Trang {page}</span><button disabled={busy||page*50>=count} onClick={()=>setPage(page+1)}>Sau</button></div>}
  </section>
}
