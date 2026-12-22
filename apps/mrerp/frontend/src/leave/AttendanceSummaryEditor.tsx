import { useState } from 'react'
import { request } from '../api'
import { cx } from '../ui/tw'
import { Button, control } from '../ui/kit'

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
  return <form className="grid gap-3 rounded-ctl border border-line bg-surface-2 p-3.5" onSubmit={save} aria-label="Chỉnh số liệu công tháng" aria-busy={busy}>
    <div className="grid gap-0.5"><h4 className="text-sm font-semibold text-ink">Chỉnh số liệu tháng {month.slice(5)}/{month.slice(0,4)}</h4>
    </div>
    <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">{fields.map(([key,label,step])=><div key={key} className={cx('grid content-start gap-1.5 rounded-ctl border bg-surface p-3',resets.includes(key)?'border-warning/40':'border-line')}>
      <label className="grid gap-1.5 text-[13px] font-medium text-ink">{label}<input className={cx(control,'tabular-nums')} type="number" min="0" max={key==='workdays'&&maxWorkdays!=null?Number(maxWorkdays):max} step={step} disabled={busy||resets.includes(key)} value={values[key]} onChange={e=>setValues({...values,[key]:e.target.value})}/></label>
      <small className="text-[11px] text-ink-3 tabular-nums">Nguồn: {source[key]??'Chưa có số liệu'}{resets.includes(key)?' · Sẽ dùng lại nguồn':''}</small>
      <Button size="xs" variant={resets.includes(key)?'secondary':'ghost'} className="justify-self-start" disabled={busy} onClick={()=>{setResets(resets.includes(key)?resets.filter(k=>k!==key):[...resets,key])}}>{resets.includes(key)?'Hủy dùng nguồn':'Dùng nguồn HR'}<span className="sr-only"> · {label}</span></Button>
    </div>)}</div>
    <label className="grid gap-1.5 text-[13px] font-medium text-ink">Lý do chỉnh sửa<textarea className={cx(control,'h-auto min-h-20 resize-y py-2')} required maxLength={500} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Ghi căn cứ để HR đối chiếu lịch sử"/></label>
    {lastEdit?.at&&<p className="text-xs leading-relaxed text-ink-3">Lần chỉnh gần nhất: {lastEdit.actor_name} · {new Date(lastEdit.at).toLocaleString('vi-VN')}<br/>{lastEdit.reason}</p>}
    {error&&<p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3 py-2 text-[13px] text-danger">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onCancel}>Hủy chỉnh sửa</Button><Button type="submit" variant="primary" disabled={busy||!reason.trim()||!Object.keys(changes).length}>{busy?'Đang lưu…':'Lưu chỉnh sửa'}</Button></footer>
  </form>
}
