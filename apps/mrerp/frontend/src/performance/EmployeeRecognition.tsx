import { useEffect, useState } from 'react'
import { request } from '../api'
import type { Page, Recognition } from '../types'
import { cx, field } from '../ui/tw'
import { Avatar, Button, Notice } from '../ui/kit'

const initialsOf = (name: string) => (name || '?').split(' ').filter(Boolean).map(part => part[0]).join('').slice(-2).toUpperCase()

export function EmployeeRecognition({ employee, month, canCreate }: {employee:string;month:string;canCreate:boolean}) {
  const [rows,setRows]=useState<Recognition[]>([])
  const [category,setCategory]=useState('')
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [reload,setReload]=useState(0)
  useEffect(()=>{let live=true;setRows([]);setError('');request<Page<Recognition>>(`/api/v1/rewards/recognitions/?employee_uuid=${employee}&month=${month}`).then(p=>{if(live)setRows(p.results)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[employee,month,reload])
  return <details className="employee-recognition group mt-3 overflow-hidden rounded-card border border-line bg-surface">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13.5px] font-semibold text-ink select-none hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-90"><path d="m9 6 6 6-6 6"/></svg>Ghi nhận đóng góp ({rows.length})
    </summary>
    <div className="grid gap-3 border-t border-line px-4 pt-3 pb-4">
      
      {rows.length>0&&<div className="grid gap-2">{rows.map(r=><article key={r.uuid} className="flex gap-3 rounded-ctl border border-line bg-surface-2 p-3">
        <Avatar name={initialsOf(r.sender_name)} seed={r.sender_code || r.sender_name} size={30}/>
        <div className="grid min-w-0 gap-0.5"><strong className="text-[13px] font-semibold text-ink">{r.category} · {r.sender_name}</strong><p className="text-[13px] break-words whitespace-pre-wrap text-ink-2">{r.message}</p><small className="text-xs text-ink-3 tabular-nums">{new Date(r.created_at).toLocaleDateString('vi-VN')}</small></div>
      </article>)}</div>}
      {!rows.length&&<p className="rounded-ctl border border-dashed border-line-2 px-3 py-4 text-center text-[13px] text-ink-3">Chưa có ghi nhận trong kỳ này.</p>}
      {error&&<Notice>{error}</Notice>}
      {canCreate&&<form className="grid gap-3 border-t border-line pt-3" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await request('/api/v1/rewards/recognitions/',{method:'POST',body:JSON.stringify({recipient_uuids:[employee],category,message})});setCategory('');setMessage('');setReload(n=>n+1)}catch(e){setError(e instanceof Error?e.message:'Không gửi được ghi nhận.')}finally{setBusy(false)}}}>
        <label className={field.label}>Chủ đề ghi nhận<input className={field.input} required maxLength={80} value={category} onChange={e=>setCategory(e.target.value)}/></label>
        <label className={field.label}>Đóng góp của nhân sự<textarea className={cx(field.textarea,'resize-y')} required maxLength={3000} value={message} onChange={e=>setMessage(e.target.value)}/></label>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className={field.hint}>Ghi nhận mới được lưu theo ngày hôm nay.</p><Button type="submit" size="sm" icon="sparkle" disabled={busy}>Ghi nhận đóng góp</Button></div>
      </form>}
    </div>
  </details>
}
