import { useState } from 'react'
import { request } from '../api'

export type MonthSummary = {workdays:string|null;leave_days:string|null;late_days:number|null;early_days:number|null}
const fields = [
  ['workdays','Số công',0.0001], ['leave_days','Số ngày nghỉ',0.0001],
  ['late_days','Số ngày muộn',1], ['early_days','Số ngày về sớm',1],
] as const

export function AttendanceSummaryEditor({employee,month,summary,source,maxWorkdays,revision,lastEdit,onSaved,onCancel}:{
  employee:string;month:string;summary:MonthSummary;source:MonthSummary;maxWorkdays?:string|null;revision:string;
  lastEdit?:{actor_name?:string;at?:string;reason?:string};onSaved:()=>void;onCancel:()=>void
}) {
  const [values,setValues]=useState(Object.fromEntries(fields.map(([key])=>[key,String(summary[key]??'')])))
  const [resets,setResets]=useState<string[]>([]),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const max=new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate()
  const changes:Record<string,string|null>={}
  for(const [key] of fields){
    if(resets.includes(key))changes[key]=null
    else if(values[key]!==''&&(summary[key]===null||Number(values[key])!==Number(summary[key])))changes[key]=values[key]
  }
  async function save(e:React.FormEvent){
    e.preventDefault();setBusy(true);setError('')
    try{await request(`/api/v1/leave/actual-attendance/${employee}/month-summary/`,{method:'PATCH',body:JSON.stringify({month,revision,changes,reason})});onSaved()}
    catch(e){setError(e instanceof Error?e.message:'Không lưu được. Hãy thử lại.')}
    finally{setBusy(false)}
  }
  return <form className="attendance-summary-editor" onSubmit={save} aria-label="Chỉnh số liệu công tháng" aria-busy={busy}>
    <h4>Chỉnh số liệu tháng {month.slice(5)}/{month.slice(0,4)}</h4>
    <p>Chỉnh từng số cần cập nhật. Các ngày và giờ chấm gốc được giữ để đối chiếu.</p>
    <div className="attendance-summary-fields">{fields.map(([key,label,step])=><div key={key}>
      <label>{label}<input type="number" min="0" max={key==='workdays'&&maxWorkdays!=null?Number(maxWorkdays):max} step={step} disabled={busy||resets.includes(key)} value={values[key]} onChange={e=>setValues({...values,[key]:e.target.value})}/></label>
      <small>Nguồn: {source[key]??'Chưa có số liệu'}{resets.includes(key)?' · Sẽ dùng lại nguồn':''}</small>
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>{setResets(resets.includes(key)?resets.filter(k=>k!==key):[...resets,key])}}>{resets.includes(key)?'Hủy dùng nguồn':'Dùng nguồn HR'}<span className="sr-only"> · {label}</span></button>
    </div>)}</div>
    <label>Lý do chỉnh sửa<textarea required maxLength={500} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Ghi căn cứ để HR đối chiếu lịch sử"/></label>
    {lastEdit?.at&&<p className="attendance-note">Lần chỉnh gần nhất: {lastEdit.actor_name} · {new Date(lastEdit.at).toLocaleString('vi-VN')}<br/>{lastEdit.reason}</p>}
    {error&&<p role="alert" className="alert alert--error">{error}</p>}
    <footer><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Hủy chỉnh sửa</button><button className="primary-button" disabled={busy||!reason.trim()||!Object.keys(changes).length}>{busy?'Đang lưu…':'Lưu chỉnh sửa'}</button></footer>
  </form>
}
