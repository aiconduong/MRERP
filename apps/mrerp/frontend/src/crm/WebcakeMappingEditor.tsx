import {useEffect,useState} from 'react'
import {request} from '../api'
import {OrderOverlay} from './OrderOverlay'
type Mapping={version:number;default_currency?:string;structured_price_meaning?:string;product_aliases:Record<string,string>}
export function WebcakeMappingEditor({connection,onClose,onSaved}:{connection:string;onClose:()=>void;onSaved:()=>void}){
 const [value,setValue]=useState<Mapping|null>(null),[alias,setAlias]=useState(''),[product,setProduct]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const url=`/api/v1/crm/webcake/connections/${connection}/mapping/`
 useEffect(()=>{let live=true;request<Mapping>(url).then(v=>{if(live)setValue(v)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[url])
 async function save(){if(!value)return;setBusy(true);setError('');try{await request(url,{method:'POST',body:JSON.stringify({...value,reason,product_aliases:{...value.product_aliases,[alias.trim()]:product.trim()}})});onSaved()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <OrderOverlay kit="auto" title="Mapping sản phẩm dùng chung" onClose={onClose}><form className="ow-panel" onSubmit={e=>{e.preventDefault();save()}}>{error&&<p className="crm-error" role="alert">{error}</p>}{value?<><p>Áp dụng các trang cùng kết nối. Không dùng tên chung như “váy”, “sách”.</p><label>Giá trị sản phẩm nguồn đã xác minh<input required maxLength={200} value={alias} onChange={e=>setAlias(e.target.value)}/></label><label>Sản phẩm CRM<input required maxLength={200} value={product} onChange={e=>setProduct(e.target.value)}/></label><label>Lý do xác nhận<input required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><details><summary>Alias hiện có ({Object.keys(value.product_aliases).length})</summary>{Object.entries(value.product_aliases).map(([a,p])=><p key={a}>{a} → {p}</p>)}</details><button disabled={busy||!reason.trim()} className="crm-primary">{busy?'Đang lưu…':'Lưu mapping'}</button></>:!error&&<p role="status">Đang tải…</p>}</form></OrderOverlay>
}
