import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { sheetMoney } from './crm-api'
import { cx } from '../ui/tw'
import { kit } from './report-ui'
export type CpqcCell = { team: string; employee: string; date: string; label: string; account?: string | null }
type Refresh = { uuid: string; status: string; published: number; expected: number; error: string; retry_at: string | null; checked?: number; reconciled?: boolean; scope_changed?: boolean; known_only?: boolean }
type SourceStatus = { expected: number; published: number; last_fetched_at: string | null }
type Trace = { calculation: { ad_cost: string | null; policy_uuid: string; cost_complete: boolean } | null; count: number; page: number; currencies?: string[]; issues: string[]; rows: { account_id: string; campaign_id: string; name: string; currency: string; spend: string; rate: string; amount: string; website_leads?: string | null; cpa?: string | null; lead_query?: { action_type?: string }; snapshot: string; fetched_at: string }[] }
function compactNumber(value: string | null | undefined, cpa = false) {
  if (value == null) return '—'
  if (cpa) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(value))
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}
function campaignLabel(name: string) {
  return name.replace(/\s*-?\s*\[AD[A-Z0-9]+\]\s*-?\s*/gi, ' - ').replace(/\s+/g, ' ').trim()
}
function sourceTime(value: string | null | undefined) {
  if (!value) return 'Chưa có'
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hourCycle: 'h23' }).format(new Date(value))
}
// ADR-0096: the report URL carries the Ads unit (`team=<uuid>:GG`); a GG cell's detail is Google spend.
function urlUnit() {
  if (typeof window === 'undefined') return ''
  return (new URLSearchParams(window.location.search).get('team') || '').split(':')[1] || ''
}
export function CpqcTrace({ cell, onClose }: { cell: CpqcCell; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState(1), [data, setData] = useState<(Trace & { can_refresh?: boolean; refresh_unavailable_reason?: string; source_status?: SourceStatus | null }) | null>(null), [error, setError] = useState('')
  const [refresh, setRefresh] = useState<Refresh | null>(null), [busy, setBusy] = useState(false), [refreshError, setRefreshError] = useState(''), [revision, setRevision] = useState(0)
  const lastPublished = useRef('')
  const lastTraceKey = useRef('')
  const running = !!refresh && ['collecting', 'ready', 'waiting'].includes(refresh.status)
  const query = new URLSearchParams({ team: cell.team, employee: cell.employee, date: cell.date }).toString()
  useEffect(() => {
    if (!data?.can_refresh) return
    const controller = new AbortController()
    let inFlight = false
    const poll = async () => {
      if (inFlight || document.hidden) return
      inFlight = true
      try {
        const value = await request<Refresh | null>(`/api/v1/crm/cpqc/refresh/?${query}`, { signal: controller.signal })
        if (controller.signal.aborted) return
        setRefresh(value?.uuid ? value : null)
        const stamp = value?.uuid ? `${value.uuid}:${value.published}` : ''
        if (lastPublished.current && stamp !== lastPublished.current) setRevision(v => v + 1)
        lastPublished.current = stamp
      } catch (e) { if (!controller.signal.aborted) setRefreshError((e as Error).message) }
      finally { inFlight = false }
    }
    void poll()
    const timer = window.setInterval(poll, 5000)
    window.addEventListener('focus', poll)
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', poll) }
  }, [data?.can_refresh, query])
  async function fetchAgain(mode: 'known' | 'missing') {
    setBusy(true); setRefreshError('')
    try {
      setRefresh(await request<Refresh>('/api/v1/crm/cpqc/refresh/', { method: 'POST', body: JSON.stringify({ team: cell.team, employee: cell.employee, date: cell.date, mode }) }))
    } catch (e) { setRefreshError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function control(action: 'pause' | 'resume') {
    if (!refresh) return
    setBusy(true); setRefreshError('')
    try { setRefresh(await request<Refresh>(`/api/v1/crm/campaigns/collections/${refresh.uuid}/action/`, { method: 'POST', body: JSON.stringify({ action }) })) }
    catch (e) { setRefreshError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const update = () => { if (!document.hidden) setRevision(v => v + 1) }
    const timer = window.setInterval(update, 30000)
    window.addEventListener('focus', update)
    return () => { clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const key = `${query}:${cell.account ?? ''}:${page}`
    if (lastTraceKey.current !== key) setData(null)
    lastTraceKey.current = key
    setError('')
    request<Trace>(`/api/v1/crm/cpqc/trace/?${new URLSearchParams({ team: cell.team, employee: cell.employee, date: cell.date, ...(cell.account ? {account: cell.account} : {}), ...(urlUnit() ? {unit: urlUnit()} : {}), page: String(page) })}`, { signal: controller.signal }).then(setData).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [cell, page, revision])
  const currencies = data?.currencies ?? [...new Set(data?.rows.map(r => r.currency) ?? [])]
  const currency = currencies.length === 1 ? currencies[0] : null
  const roleRestricted = data?.refresh_unavailable_reason === 'Chỉ CEO/Leader được lấy lại dữ liệu.'
  const th = 'sticky top-0 z-[1] h-9 border-b border-line bg-surface-2 px-3 text-left text-[11px] font-medium whitespace-nowrap text-ink-2'
  const td = 'h-10 border-b border-line px-3 text-[13px] text-ink tabular-nums'
  const num = 'text-right'
  const quiet = 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-3 text-[13px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
  return <dialog ref={dialog} {...kit} className="cpqc-trace tw m-auto max-h-[85vh] w-[min(1000px,95vw)] max-w-[95vw] overflow-auto rounded-2xl border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-ink/40 open:animate-pop-in" aria-labelledby="cpqc-trace-title" onCancel={onClose} onClose={onClose}>
    <header className="sticky top-0 z-[5] flex items-start justify-between gap-4 border-b border-line bg-surface px-5 py-3.5">
      <div className="grid min-w-0 gap-0.5"><span className="text-xs font-medium text-ink-3">Căn cứ tính CPQC</span><h2 id="cpqc-trace-title" className="text-base font-semibold text-ink">CPQC · {cell.label}</h2></div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button className={cx(quiet, 'order-2')} autoFocus onClick={onClose}>Đóng chi tiết</button>
        <div className="cpqc-refresh-controls order-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
          <button className={quiet} aria-label="Reload CPQC của nhân sự ngày này" title={roleRestricted ? 'Tài khoản của bạn chưa được phép Reload.' : data?.refresh_unavailable_reason || 'Lấy lại các tài khoản quảng cáo của nhân sự trong ngày này'} disabled={!data?.can_refresh || busy || running} onClick={() => void (refresh?.known_only && ['paused', 'blocked'].includes(refresh.status) ? control('resume') : fetchAgain('known'))}>{refresh?.known_only && ['paused', 'blocked'].includes(refresh.status) ? 'Tiếp tục' : 'Reload'}</button>
          {data && !data.can_refresh && !roleRestricted && <span>{data.refresh_unavailable_reason || 'Bạn chưa có quyền lấy lại dữ liệu.'}</span>}
          {data?.can_refresh && running && <button className={quiet} disabled={busy} onClick={() => void control('pause')}>Tạm dừng</button>}
          {refresh?.expected ? <span role="status" className="rounded-full bg-primary-transparent px-2 py-0.5 font-medium text-primary" title={`${refresh.published}/${refresh.expected} nguồn`}>
            {refresh.scope_changed ? 'Danh sách nguồn đã thay đổi · Cần Reload lại' : `Đã cập nhật ${refresh.checked ?? 0}/${refresh.expected} nguồn đã biết`}
            {refresh.status === 'waiting' ? ' · Đang chờ lượt nguồn' : refresh.status === 'paused' ? ' · Tạm dừng' : refresh.status === 'blocked' ? ' · Cần thử lại' : refresh.retry_at ? ' · Chờ nguồn' : ''}
          </span> : busy ? <span role="status">Đang gửi yêu cầu…</span> : null}
        </div>
      </div>
    </header>
    <div className="grid gap-3 px-5 py-4">
      {(refreshError || refresh?.error) && <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3 py-2 text-[13px] text-danger">{refreshError || refresh?.error}</p>}
      {error && <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3 py-2 text-[13px] text-danger">{error}</p>}
      {!data ? <p role="status" className="text-[13px] text-ink-3">{error ? 'Chưa tải được chi tiết.' : 'Đang tải căn cứ tính…'}</p> : <>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
          <p className="grid gap-0.5 text-xs text-ink-3">Tổng ngày: <strong className="text-[22px] leading-tight font-semibold tracking-tight text-ink tabular-nums">{sheetMoney(data.calculation?.ad_cost)}</strong></p>
          <p role="status" className="text-xs text-ink-3 [&_strong]:font-semibold [&_strong]:text-ink [&_strong]:tabular-nums" title={`Nguồn đã công bố cho ngày đang xem trong các tài khoản đã biết của nhân sự${cell.account ? ', theo bộ lọc tài khoản' : ''}. Thời gian theo giờ Việt Nam. Không phải tất cả nguồn của Team. ${data.issues.join(' ')}`}>
            Lấy gần nhất: <strong>{sourceTime(data.source_status?.last_fetched_at)}</strong> · Tài khoản quảng cáo: <strong>{data.source_status ? `${data.source_status.published}/${data.source_status.expected}` : '—'}</strong>
          </p>
        </div>
        <div className="overflow-auto rounded-xl border border-line"><table className="w-full border-separate border-spacing-0"><thead><tr><th className={th}>Campaign</th><th className={cx(th, num)}>Chi phí Ads{currency ? ` (${currency})` : ''}</th><th className={cx(th, num)}>Lượt đăng ký web</th><th className={cx(th, num)}>CPA{currency ? ` (${currency})` : ''}</th><th className={cx(th, num)}>CPQC (VND)</th></tr></thead><tbody>{data.rows.map(r => <tr key={`${r.account_id}/${r.campaign_id}`} className="hover:bg-surface-2"><td className={cx(td, 'min-w-[220px] text-ink-2')}>{campaignLabel(r.name)}</td><td className={cx(td, num)}>{compactNumber(r.spend)}{!currency && ` ${r.currency}`}</td><td className={cx(td, num)}>{compactNumber(r.website_leads)}</td><td className={cx(td, num)}>{compactNumber(r.cpa, true)}{!currency && r.cpa != null && ` ${r.currency}`}</td><td className={cx(td, num, 'font-medium')}>{sheetMoney(r.amount)}</td></tr>)}</tbody></table>
          {!data.count && <p className="px-4 py-8 text-center text-[13px] text-ink-3">Không có campaign phát sinh chi phí.</p>}
        </div>
        <div className="flex items-center justify-end gap-2 text-xs text-ink-3"><button className={quiet} disabled={page === 1} onClick={() => setPage(page - 1)}>Trang trước</button><span className="tabular-nums"> {page} / {Math.max(1, Math.ceil(data.count / 50))} </span><button className={quiet} disabled={page * 50 >= data.count} onClick={() => setPage(page + 1)}>Trang sau</button></div>
      </>}
    </div>
  </dialog>
}
