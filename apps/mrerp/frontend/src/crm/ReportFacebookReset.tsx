import {currentMonthAllowed} from './current-month'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { request } from '../api'
import { FacebookTokenConfiguration } from './FacebookTokenConfiguration'
import { kit } from './report-ui'
import { cx } from '../ui/tw'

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
  const text = 'my-2.5 text-[13px] leading-normal text-ink-2 [.report-data-panel_&]:my-2'
  const button = 'mr-2 mt-1 inline-flex h-8 cursor-pointer items-center rounded-md border border-line-2 bg-surface px-3 text-[13px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
  const primary = cx(button, 'crm-primary border-primary bg-primary text-white hover:enabled:bg-primary/90')
  const alert = 'my-2 rounded-md border border-danger/30 bg-danger-transparent px-2.5 py-1.5 text-[12px] text-danger'
  const fullCount = sources?.filter(s=>s.coverage_complete).length ?? 0
  return <div {...kit} className="report-refresh tw relative">
    {closed&&<span className="text-[12px] text-ink-3">Chỉ cập nhật tháng hiện tại</span>}
    {actionsTarget && createPortal(<>
      <button className="crm-primary" disabled={closed||!team||!from||!to||!loaded||busy||busyElsewhere||!!active} title={!team?'Chọn một Team để lấy dữ liệu':undefined} onClick={()=>act(batch?.status==='complete'?'refresh':'start')}>{busy?'Đang gửi…':updateLabel}</button>
      {busyElsewhere && <span role="status">Đợt đang chạy bằng tài khoản khác. Dùng tài khoản đã bắt đầu để tạm dừng.</span>}
      {active && <span role="status">{batch.status==='collecting'?`Đang lấy ${batch.fetched}/${batch.expected}`:batch.status==='ready'?(batch.can_publish===false?'Chờ người tạo công bố':'Đang công bố…'):batch.status==='paused'?'Đã tạm dừng':'Lỗi nguồn'} · {batchPeriod} · <button onClick={onOpen}>Xem tiến độ</button></span>}
      {batch?.status==='collecting' && <button disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}
      {batch && ['paused','blocked'].includes(batch.status) && <button disabled={closed||busy} onClick={()=>act('resume')}>Tiếp tục</button>}
      {batch?.status==='complete' && <span role="status">Đã cập nhật</span>}
      {!open && (error||batch?.error) && <span role="alert">{error||batch?.error}</span>}
    </>,actionsTarget)}
    {open && !team && <p className={text}>Chọn Team để xem kết nối và tiến độ Facebook.</p>}
    {open && team && <section className="report-refresh-panel absolute top-[calc(100%+6px)] right-0 z-30 max-h-[min(650px,80dvh)] w-[min(430px,calc(100vw-32px))] overflow-auto rounded-card border border-line bg-surface p-3.5 text-ink shadow-pop max-[600px]:right-auto max-[600px]:left-0 [.report-data-panel_&]:static [.report-data-panel_&]:m-0 [.report-data-panel_&]:max-h-none [.report-data-panel_&]:w-full [.report-data-panel_&]:max-w-none [.report-data-panel_&]:rounded-none [.report-data-panel_&]:border-0 [.report-data-panel_&]:px-0 [.report-data-panel_&]:pt-3 [.report-data-panel_&]:pb-0 [.report-data-panel_&]:shadow-none" aria-label="Cập nhật chi phí Facebook">
      <header className="flex items-center justify-between gap-3"><strong className="text-[14px] font-semibold">Facebook</strong></header>
      <p className={cx(text, 'tabular-nums')}>{from} → {to}</p>
      {sources && <div role="status">
        <p className={cx(text, 'tabular-nums')}><strong className="font-semibold text-ink">Có dữ liệu {sources.filter(s=>s.covered_days>0).length}/{sources.length}</strong> · Chưa lấy {sources.filter(s=>s.covered_days===0).length} TKQC</p>
        <progress className="block h-2 w-full accent-primary" aria-label="Tài khoản đủ kỳ" max={Math.max(1,sources.length)} value={fullCount}/>
        <details className="mt-2.5 max-h-[180px] overflow-auto"><summary className="cursor-pointer text-[12px] text-ink-2 tabular-nums">Đủ kỳ {fullCount}/{sources.length} · Chi tiết</summary><ul className="my-2 list-disc pl-[18px]">{sources.map(s=><li className="mb-2 text-[12px] [overflow-wrap:anywhere] text-ink-2" key={s.uuid}><span className="text-ink">{s.name}</span><br/><span className="tabular-nums">{s.covered_days ? `${s.covered_from} → ${s.covered_to} · ${s.covered_days}/${s.expected_days} ngày` : 'Chưa có dữ liệu'}</span></li>)}</ul></details>
      </div>}
      {sourceError && <p className={alert} role="alert">{sourceError}</p>}
      {!sources && !sourceError && <p className={text} role="status">Đang đọc số liệu đã lưu…</p>}
      <div className="crm-legacy"><FacebookTokenConfiguration key={team} team={team}/></div>
      {batch && <p className={cx(text, 'tabular-nums')}>Đợt {batchPeriod}: đã lấy {batch.fetched}/{batch.expected} tài khoản · {batch.status==='complete'?'Đã công bố':batch.status==='ready'?'Đang kiểm quyền để công bố':batch.status==='collecting'?'Backend đang xử lý':batch.status==='paused'?'Đã tạm dừng':batch.status==='blocked'?'Đã dừng do lỗi nguồn':'Đợt đã kết thúc'}</p>}
      {batch?.retry_at && batch.status==='collecting' && <p className={text}>Tiếp tục sớm nhất lúc {new Date(batch.retry_at).toLocaleTimeString('vi-VN')}.</p>}
      {actionsTarget === undefined && !active && <button className={primary} disabled={closed||!loaded||busy||busyElsewhere} onClick={()=>act(updateLabel !== 'Lấy dữ liệu mới' || batch?.status==='complete'?'refresh':'start')}>{updateLabel}</button>}
      {actionsTarget === undefined && busyElsewhere && <p className={text}>Đợt đang chạy bằng tài khoản khác. Dùng tài khoản đã bắt đầu để tạm dừng.</p>}
      {!actionsTarget && batch?.status==='collecting' && <button className={button} disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}
      {!actionsTarget && batch && ['paused','blocked'].includes(batch.status) && <button className={button} disabled={closed||busy} onClick={()=>act('resume')}>Tiếp tục</button>}
      {active && batch.can_cancel!==false && <button className={button} disabled={busy} onClick={()=>act('cancel')}>Kết thúc đợt</button>}
      {(error||batch?.error) && <p className={alert} role="alert">{error||batch?.error}</p>}
    </section>}
  </div>
}
