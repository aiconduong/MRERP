import { historyBounds, limitHistory } from './history-access'
import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { type CRMContext, type Report } from './crm-api'
import { CRMProductCosts } from './CRMProductCosts'
import { SelectiveSyncPanel } from './SelectiveSyncPanel'
import { ReportFacebookReset } from './ReportFacebookReset'
import { CpqcSettings } from './CpqcSettings'
import { monthPeriod, salesSearch } from './sales-period'
import { withDefaultCRMTeam } from './team-selection'
import './crm-report-table.css'
import './crm-performance.css'
import './crm-advertising.css'

// The existing product_day API remains the cost-detail contract. The new
// product summary in Reports owns a separate surface and is not changed here.
function advertisingSearch(search: string, context: CRMContext) {
  const incoming = new URLSearchParams(search), params = new URLSearchParams()
  for (const key of ['from', 'to', 'team', 'employee', 'account']) {
    const value = incoming.get(key)
    if (value !== null && (value || key === 'team')) params.set(key, value)
  }
  params.set('view', 'product_day')
  params.set('report_source', 'facebook_sheet')
  withDefaultCRMTeam(params, context)
  return salesSearch(`?${limitHistory(params, context)}`)
}

type Freshness = { version: string; enabled: boolean; fetched_at: string | null; published_at?: string | null; state: string }

export function CRMAdvertisingWorkspace({ context }: { context: CRMContext }) {
  const [search, setSearch] = useState(() => advertisingSearch(window.location.search, context))
  const [result, setResult] = useState<{ search: string; context: CRMContext; report: Report } | null>(null)
  const [loading, setLoading] = useState(false), [error, setError] = useState('')
  const [settledScope, setSettledScope] = useState('')
  const [revision, setRevision] = useState(0), [freshness, setFreshness] = useState<Freshness | null>(null)
  const [freshnessError, setFreshnessError] = useState(false), [dataOpen, setDataOpen] = useState(false)
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const frame = useRef<HTMLElement>(null)
  const params = new URLSearchParams(search)
  const team = params.get('team') || '', from = params.get('from') || '', to = params.get('to') || ''
  const reportScope = `${team}/${from}/${to}`, initialPending = settledScope !== reportScope
  const report = result?.search === search && result.context === context ? result.report : null
  const canSync = context.role === 'ceo' || context.role === 'leader'
  const people = (context.performance_employees ?? context.employees).filter(person => person.team_uuid === team && person.job_title === 'Nhân sự chạy Ads' && !['leader', 'manager', 'ceo'].includes(person.rank ?? ''))
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    const pop = () => { setSearch(advertisingSearch(window.location.search, context)); setDataOpen(false) }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [context])
  useEffect(() => { window.history.replaceState(null, '', `/crm/ads${search}`) }, [search])
  useEffect(() => { setDataOpen(false) }, [team, context])
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  useEffect(() => {
    setError('')
    if (!team) { setLoading(false); return }
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 45000)
    let active = true
    setLoading(true)
    request<Report>(`/api/v1/crm/reports/${search}`, { signal: controller.signal })
      .then(report => { if (active) setResult({ search, context, report }) })
      .catch(e => {
        if (!active) return
        if ([401, 403].includes(e.status)) setResult(null)
        setError(e instanceof Error && e.name !== 'AbortError' ? e.message : 'Tải chi phí quá lâu. Vui lòng thử lại.')
      }).finally(() => { clearTimeout(timeout); if (active) { setLoading(false); setSettledScope(reportScope) } })
    return () => { active = false; clearTimeout(timeout); controller.abort() }
  }, [search, context, revision, team, reportScope])
  useEffect(() => {
    setFreshness(null); setFreshnessError(false)
    // Keep the publication baseline concurrent with the report so a later
    // publication still triggers the existing refresh path.
    if (!team) return
    let active = true, busy = false, version: string | null = null
    const poll = async () => {
      if (document.hidden || busy) return
      busy = true
      try {
        const data = await request<Freshness>(`/api/v1/crm/reports/freshness/${search}`)
        if (active) {
          setFreshness(data); setFreshnessError(false)
          if (version !== null && version !== data.version) refresh()
          version = data.version
        }
      } catch { if (active) setFreshnessError(true) }
      finally { busy = false }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 30000)
    window.addEventListener('focus', poll)
    document.addEventListener('visibilitychange', poll)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', poll); document.removeEventListener('visibilitychange', poll) }
  }, [search, context, team, refresh])
  function apply(values: Record<string, string>) {
    const next = new URLSearchParams(search)
    if ('team' in values) { next.delete('employee'); next.delete('account') }
    for (const [key, value] of Object.entries(values)) { if (value || key === 'team') next.set(key, value); else next.delete(key) }
    const normalized = advertisingSearch(`?${next}`, context)
    window.history.pushState(null, '', `/crm/ads${normalized}`)
    setSearch(normalized)
  }
  async function toggleFullscreen() {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await frame.current?.requestFullscreen() }
    catch { setError('Không mở được toàn màn hình trên trình duyệt này.') }
  }
  return <section className="crm-report-workspace crm-advertising" aria-label="Chi phí quảng cáo theo sản phẩm">
    <div className="report-tools-bar"><div className="sheet-source-tools">
      <h1 className="advertising-title">Quảng cáo</h1>
      <div className="report-collection-actions" ref={setActions}/>
      <button disabled={!team || loading} onClick={refresh}>{loading ? 'Đang tải…' : 'Làm mới bảng'}</button>
    </div></div>
    {freshness && <p className="crm-sales-source" role="status" title="Thời điểm hoàn tất lượt đồng bộ Facebook gần nhất của Team, theo giờ Việt Nam. Không xác nhận mọi tài khoản trong kỳ đều đã cập nhật mới; xem Chi tiết đồng bộ để kiểm tra.">{freshness.enabled ? 'Đồng bộ tự động đang bật' : 'Tự động đang tắt'} · Lượt hoàn tất gần nhất: {freshness.published_at ? new Date(freshness.published_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa có'}{freshness.state === 'collecting' ? ' · Đang lấy dữ liệu' : ['error', 'blocked'].includes(freshness.state) ? ' · Nguồn cần kiểm tra' : ''}</p>}
    {freshnessError && <p className="crm-sales-source" role="status">Chưa kiểm tra được cập nhật · Sẽ tự thử lại</p>}
    {canSync && <SelectiveSyncPanel key={team} team={team} from={from} to={to} actionsTarget={actions} onRefresh={refresh} loading={loading} deferPolling={initialPending} onData={() => setDataOpen(true)}/>}
    {context.role === 'ads' && <ReportFacebookReset key={`${team}/${from}/${to}`} team={team} from={from} to={to} open={dataOpen} deferPolling={initialPending && !dataOpen} onComplete={refresh} actionsTarget={actions} onOpen={() => setDataOpen(true)}/>}
    {dataOpen && <section className="report-data-panel" aria-label="Cấu hình chi phí"><header><strong>Cấu hình chi phí</strong><button onClick={() => setDataOpen(false)}>Đóng</button></header>{context.role === 'ceo' ? <CpqcSettings key={`${team}/${from}/${to}`} team={team} from={from} to={to} onSaved={refresh}/> : <p>Quy tắc chi phí do CEO quản lý. Lịch và tiến độ nằm trong Chi tiết đồng bộ.</p>}</section>}
    <section ref={frame} className="crm-sales-frame crm-advertising-frame" aria-label="Bảng chi phí sản phẩm">
      <div className="ads-primary-toolbar">
        <label>Kỳ báo cáo<input type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={from.slice(0, 7)} onChange={e => { if (e.target.value) apply(monthPeriod(e.target.value)) }}/></label>
        <label>Team<select value={team} onChange={e => apply({ team: e.target.value })}><option value="">Chọn một Team</option>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label>
        <label className="ads-employee-filter">Nhân sự<select value={params.get('employee') || ''} onChange={e => apply({ employee: e.target.value })}><option value="">Tất cả nhân sự</option>{people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}{params.get('employee') && !people.some(p => p.uuid === params.get('employee')) && <option value={params.get('employee')!}>Nhân sự đã chọn</option>}</select></label>
        <label>Tài khoản chạy<select value={params.get('account') || ''} onChange={e => apply({ account: e.target.value })}><option value="">Tất cả tài khoản</option>{report?.accounts?.map(a => <option key={a.uuid} value={a.uuid}>{a.name}</option>)}{params.get('account') && !report?.accounts?.some(a => a.uuid === params.get('account')) && <option value={params.get('account')!}>Tài khoản đã chọn</option>}</select></label>
        {document.fullscreenEnabled && <button className="ads-fullscreen-button" aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>{fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</button>}
      </div>
      {error && !report ? <div className="crm-error" role="alert"><p>{error}</p><button onClick={refresh}>Thử lại</button></div> : !team ? <div className="empty" role="status"><h2>Chọn Team để xem chi phí</h2><p>Chọn Team và kỳ báo cáo ở phía trên.</p></div> : <>
        {loading && <p className="advertising-refresh-status" role="status">{report ? 'Đang cập nhật · Đang hiển thị bản đã tải trước đó.' : 'Đang tải chi phí…'}</p>}
        {error && report && <div className="advertising-refresh-error" role="alert">{error} <button onClick={refresh}>Thử lại</button></div>}
        {report?.product_costs ? <CRMProductCosts key={search} data={report.product_costs} density="compact" accountFilter={false}/> : report && !loading && <div className="empty" role="status"><h2>Chưa có chi phí chi tiết</h2><p>Nguồn đã công bố chưa có chi tiết sản phẩm trong kỳ này.</p></div>}
      </>}
    </section>
  </section>
}
