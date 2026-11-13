import {currentMonthAllowed} from './current-month'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { request } from '../api'
import { FacebookTokenConfiguration } from './FacebookTokenConfiguration'

type Collection = {uuid:string;status:string;from:string;to:string;expected:number;fetched:number;published:number;retry_at:string|null;error:string;error_code:string;can_publish?:boolean;can_cancel?:boolean}
type Source = {uuid:string;name:string;account_id:string;covered_days:number;expected_days:number;covered_from:string|null;covered_to:string|null;coverage_complete:boolean}
const base='/api/v1/crm/campaigns/collections/'
export function ReportFacebookReset({team,from,to,onComplete,open,updateLabel='Lấy dữ liệu mới',actionsTarget,onOpen,deferPolling=false}:{team:string;from:string;to:string;onComplete:()=>void;open:boolean;updateLabel?:string;actionsTarget?:HTMLElement|null;onOpen?:()=>void;deferPolling?:boolean}) {
  const [batch,setBatch]=useState<Collection|null>(null)
  const [sources,setSources]=useState<Source[]|null>(null), [sourceError,setSourceError]=useState('')
  const [loaded,setLoaded]=useState(false), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const [busyElsewhere,setBusyElsewhere]=useState(false)
  const complete=useRef(onComplete), notified=useRef(''), publishing=useRef(false)
  const mutation=useRef(0), acting=useRef(false)
  useEffect(()=>{complete.current=onComplete},[onComplete])
  const writable=()=>currentMonthAllowed(from,to);
  const closed=!writable();
  const url=`${base}?${new URLSearchParams({team,from,to})}`
  useEffect(()=>{
    if (!team || !from || !to || deferPolling) return
    let active=true, pending=false
    mutation.current++;setBatch(null);setLoaded(false);setError('');setBusyElsewhere(false)
    async function poll() {
      if (pending || document.hidden || acting.current) return
      pending=true
      const version=mutation.current
      try {
        const data=await request<{collection:Collection|null;busy_elsewhere?:boolean}>(url)
        if (!active || version!==mutation.current) return
        let next=data.collection
        setLoaded(true);setBatch(next)
        setBusyElsewhere(!!data.busy_elsewhere)
        if (next) setError('')
        if (writable() && next?.status==='ready' && next.can_publish!==false && (!next.retry_at || Date.parse(next.retry_at)<=Date.now()) && !publishing.current) {
          publishing.current=true
          try {
            next=await request<Collection>(`${base}${next.uuid}/action/`,{method:'POST',body:JSON.stringify({action:'publish'})})
            if (!active) return
            setBatch(next);setError('')
          } finally {publishing.current=false}
        }
        if (next?.status==='complete' && notified.current!==next.uuid) {
          notified.current=next.uuid;complete.current()
        }
      } catch(e) {if(active)setError(e instanceof Error?e.message:'Không đọc được tiến độ')}
      finally {pending=false}
    }
    void poll();const timer=setInterval(poll,5000)
    return ()=>{active=false;clearInterval(timer)}
  },[team,from,to,url,deferPolling])
  useEffect(()=>{
    if (!open || !team || !from || !to) return
    let active=true, pending=false
    setSources(null);setSourceError('')
    async function readCoverage() {
      if (pending || document.hidden) return
      pending=true
      try {
        const result=await request<{accounts:Source[]}>(`/api/v1/crm/campaigns/reset-progress/?${new URLSearchParams({team,from,to})}`)
        if(active){setSources(result.accounts);setSourceError('')}
      } catch(e) {if(active)setSourceError(e instanceof Error?e.message:'Không đọc được nguồn đã lưu')}
      finally {pending=false}
    }
    void readCoverage();const timer=setInterval(readCoverage,10000)
    return ()=>{active=false;clearInterval(timer)}
  },[open,team,from,to])
  async function act(action:string) {
    if (acting.current) return
    if (['start','refresh','resume','publish'].includes(action)&&!writable()) {setError('Chỉ cập nhật tháng hiện tại');return}
    acting.current=true;const version=++mutation.current
    setBusy(true);setError('')
    try {
      const result=action==='start' || action==='refresh'
        ? await request<Collection>(base,{method:'POST',body:JSON.stringify({team,from,to,refresh:action==='refresh'})})
        : await request<Collection>(`${base}${batch!.uuid}/action/`,{method:'POST',body:JSON.stringify({action})})
      if(version===mutation.current)setBatch(result)
    } catch(e) {if(version===mutation.current)setError(e instanceof Error?e.message:'Không cập nhật được nguồn')}
    finally {acting.current=false;setBusy(false)}
  }
  const active=batch && ['collecting','ready','paused','blocked'].includes(batch.status)
  const batchPeriod = batch ? `${batch.from.slice(8)}/${batch.from.slice(5,7)}–${batch.to.slice(8)}/${batch.to.slice(5,7)}` : ''
  return <div className="report-refresh">
    {closed&&<span>Chỉ cập nhật tháng hiện tại</span>}
    {actionsTarget && createPortal(<>
      <button className="crm-primary" disabled={closed||!team||!from||!to||!loaded||busy||busyElsewhere||!!active} title={!team?'Chọn một Team để lấy dữ liệu':undefined} onClick={()=>act(batch?.status==='complete'?'refresh':'start')}>{busy?'Đang gửi…':updateLabel}</button>
      {busyElsewhere && <span role="status">Đợt đang chạy bằng tài khoản khác. Dùng tài khoản đã bắt đầu để tạm dừng.</span>}
      {active && <span role="status">{batch.status==='collecting'?`Đang lấy ${batch.fetched}/${batch.expected}`:batch.status==='ready'?(batch.can_publish===false?'Chờ người tạo công bố':'Đang công bố…'):batch.status==='paused'?'Đã tạm dừng':'Lỗi nguồn'} · {batchPeriod} · <button onClick={onOpen}>Xem tiến độ</button></span>}
      {batch?.status==='collecting' && <button disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}
      {batch && ['paused','blocked'].includes(batch.status) && <button disabled={closed||busy} onClick={()=>act('resume')}>Tiếp tục</button>}
      {batch?.status==='complete' && <span role="status">Đã cập nhật</span>}
      {!open && (error||batch?.error) && <span role="alert">{error||batch?.error}</span>}
    </>,actionsTarget)}
    {open && !team && <p>Chọn Team để xem kết nối và tiến độ Facebook.</p>}
    {open && team && <section className="report-refresh-panel" aria-label="Cập nhật chi phí Facebook">
      <header><strong>Facebook</strong></header>
      <p>{from} → {to}</p>
      {sources && <div role="status">
        <p><strong>Có dữ liệu {sources.filter(s=>s.covered_days>0).length}/{sources.length}</strong> · Chưa lấy {sources.filter(s=>s.covered_days===0).length} TKQC</p>
        <progress aria-label="Tài khoản đủ kỳ" max={Math.max(1,sources.length)} value={sources.filter(s=>s.coverage_complete).length}/>
        <details><summary>Đủ kỳ {sources.filter(s=>s.coverage_complete).length}/{sources.length} · Chi tiết</summary><ul>{sources.map(s=><li key={s.uuid}>{s.name}<br/>{s.covered_days ? `${s.covered_from} → ${s.covered_to} · ${s.covered_days}/${s.expected_days} ngày` : 'Chưa có dữ liệu'}</li>)}</ul></details>
      </div>}
      {sourceError && <p role="alert">{sourceError}</p>}
      {!sources && !sourceError && <p role="status">Đang đọc số liệu đã lưu…</p>}
      <FacebookTokenConfiguration key={team} team={team}/>
      {batch && <p>Đợt {batchPeriod}: đã lấy {batch.fetched}/{batch.expected} tài khoản · {batch.status==='complete'?'Đã công bố':batch.status==='ready'?'Đang kiểm quyền để công bố':batch.status==='collecting'?'Backend đang xử lý':batch.status==='paused'?'Đã tạm dừng':batch.status==='blocked'?'Đã dừng do lỗi nguồn':'Đợt đã kết thúc'}</p>}
      {batch?.retry_at && batch.status==='collecting' && <p>Tiếp tục sớm nhất lúc {new Date(batch.retry_at).toLocaleTimeString('vi-VN')}.</p>}
      {actionsTarget === undefined && !active && <button className="crm-primary" disabled={closed||!loaded||busy||busyElsewhere} onClick={()=>act(updateLabel !== 'Lấy dữ liệu mới' || batch?.status==='complete'?'refresh':'start')}>{updateLabel}</button>}
      {actionsTarget === undefined && busyElsewhere && <p>Đợt đang chạy bằng tài khoản khác. Dùng tài khoản đã bắt đầu để tạm dừng.</p>}
      {!actionsTarget && batch?.status==='collecting' && <button disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}
      {!actionsTarget && batch && ['paused','blocked'].includes(batch.status) && <button disabled={closed||busy} onClick={()=>act('resume')}>Tiếp tục</button>}
      {active && batch.can_cancel!==false && <button disabled={busy} onClick={()=>act('cancel')}>Kết thúc đợt</button>}
      {(error||batch?.error) && <p role="alert">{error||batch?.error}</p>}
    </section>}
  </div>
}
