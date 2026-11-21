import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { sheetMoney } from './crm-api'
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
  return <dialog ref={dialog} className="cpqc-trace" aria-labelledby="cpqc-trace-title" onCancel={onClose} onClose={onClose}>
    <div className="cpqc-trace-actions"><button autoFocus onClick={onClose}>Đóng chi tiết</button></div><h2 id="cpqc-trace-title">CPQC · {cell.label}</h2>
    <div className="cpqc-refresh-controls">
      <button aria-label="Reload CPQC của nhân sự ngày này" title={roleRestricted ? 'Tài khoản của bạn chưa được phép Reload.' : data?.refresh_unavailable_reason || 'Lấy lại các tài khoản quảng cáo của nhân sự trong ngày này'} disabled={!data?.can_refresh || busy || running} onClick={() => void (refresh?.known_only && ['paused', 'blocked'].includes(refresh.status) ? control('resume') : fetchAgain('known'))}>{refresh?.known_only && ['paused', 'blocked'].includes(refresh.status) ? 'Tiếp tục' : 'Reload'}</button>
      {data && !data.can_refresh && !roleRestricted && <span>{data.refresh_unavailable_reason || 'Bạn chưa có quyền lấy lại dữ liệu.'}</span>}
      {data?.can_refresh && running && <button disabled={busy} onClick={() => void control('pause')}>Tạm dừng</button>}
      {refresh?.expected ? <span role="status" title={`${refresh.published}/${refresh.expected} nguồn của lượt lấy này; không phải phần trăm số tiền`}>
        {refresh.scope_changed ? 'Danh sách nguồn đã thay đổi · Cần Reload lại' : `Đã cập nhật ${refresh.checked ?? 0}/${refresh.expected} nguồn đã biết`}
        {refresh.status === 'waiting' ? ' · Đang chờ lượt nguồn' : refresh.status === 'paused' ? ' · Tạm dừng' : refresh.status === 'blocked' ? ' · Cần thử lại' : refresh.retry_at ? ' · Chờ nguồn' : ''}
      </span> : busy ? <span role="status">Đang gửi yêu cầu…</span> : null}
    </div>
    {(refreshError || refresh?.error) && <p role="alert">{refreshError || refresh?.error}</p>}
    {error && <p role="alert">{error}</p>}
    {!data ? <p role="status">{error ? 'Chưa tải được chi tiết.' : 'Đang tải căn cứ tính…'}</p> : <>
      <p>Tổng ngày: <strong>{sheetMoney(data.calculation?.ad_cost)}</strong></p>
      <p role="status" title={`Nguồn đã công bố cho ngày đang xem trong các tài khoản đã biết của nhân sự${cell.account ? ', theo bộ lọc tài khoản' : ''}. Thời gian theo giờ Việt Nam. Không phải tất cả nguồn của Team. ${data.issues.join(' ')}`}>
        Lấy gần nhất: <strong>{sourceTime(data.source_status?.last_fetched_at)}</strong> · Tài khoản quảng cáo: <strong>{data.source_status ? `${data.source_status.published}/${data.source_status.expected}` : '—'}</strong>
      </p>
      <div className="table-wrap"><table><thead><tr><th>Campaign</th><th>Chi phí Ads{currency ? ` (${currency})` : ''}</th><th>Lượt đăng ký web</th><th>CPA{currency ? ` (${currency})` : ''}</th><th>CPQC (VND)</th></tr></thead><tbody>{data.rows.map(r => <tr key={`${r.account_id}/${r.campaign_id}`}><td>{campaignLabel(r.name)}</td><td>{compactNumber(r.spend)}{!currency && ` ${r.currency}`}</td><td>{compactNumber(r.website_leads)}</td><td>{compactNumber(r.cpa, true)}{!currency && r.cpa != null && ` ${r.currency}`}</td><td>{sheetMoney(r.amount)}</td></tr>)}</tbody></table></div>
      {!data.count && <p>Không có campaign phát sinh chi phí.</p>}
      <button disabled={page === 1} onClick={() => setPage(page - 1)}>Trang trước</button><span> {page} / {Math.max(1, Math.ceil(data.count / 50))} </span><button disabled={page * 50 >= data.count} onClick={() => setPage(page + 1)}>Trang sau</button>
    </>}
  </dialog>
}
