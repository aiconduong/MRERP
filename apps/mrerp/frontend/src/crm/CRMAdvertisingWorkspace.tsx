import { isAdsTitle } from '../components/PlatformIcons'
import { historyBounds, limitHistory } from './history-access'
import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { type CRMContext, type ProductCostDetail, type Report } from './crm-api'
import { canChangeManual, ManualCostEditor, type ManualOptions } from './ManualCostEditor'
import { CRMProductCosts } from './CRMProductCosts'
import { SelectiveSyncPanel } from './SelectiveSyncPanel'
import { ReportFacebookReset } from './ReportFacebookReset'
import { CpqcSettings } from './CpqcSettings'
import { monthPeriod, salesSearch } from './sales-period'
import { withDefaultCRMTeam } from './team-selection'
import { inUnit, teamChoices, teamOf, unitOf } from './team-units'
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
  const [actions, setActions] = useState<HTMLDivElement | null>(null), [productTools, setProductTools] = useState<HTMLSpanElement | null>(null)
  const frame = useRef<HTMLElement>(null)
  const params = new URLSearchParams(search)
  // ADR-0092: `teamValue` may carry an Ads unit (`<team>:FB`) for reads; panels that write get the Team itself.
  const teamValue = params.get('team') || '', team = teamOf(teamValue), unit = unitOf(context, teamValue), from = params.get('from') || '', to = params.get('to') || ''
  const reportScope = `${teamValue}/${from}/${to}`, initialPending = settledScope !== reportScope
  const report = result?.search === search && result.context === context ? result.report : null
  const canSync = context.role === 'ceo' || context.role === 'leader'
  const people = (context.performance_employees ?? context.employees).filter(person => person.team_uuid === team && inUnit(person, unit) && isAdsTitle(person.job_title) && !['leader', 'manager', 'ceo'].includes(person.rank ?? ''))
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  // ADR-0112: typed ad costs (Leader/CEO for the Team, Ads staff for themselves). Not in the GG unit.
  const [manual, setManual] = useState<{ team: string; options: ManualOptions } | null>(null)
  const [editor, setEditor] = useState<{ row?: ProductCostDetail; remove?: boolean } | null>(null)
  useEffect(() => {
    if (!team || unit === 'GG') { setManual(null); return }
    let live = true
    request<ManualOptions>(`/api/v1/crm/ads/manual-costs/?team=${encodeURIComponent(team)}`).then(options => { if (live) setManual({ team, options }) }).catch(() => { if (live) setManual(null) })
    return () => { live = false }
  }, [team, unit, context])
  const manualOptions = manual?.team === team ? manual.options : null
  useEffect(() => {
    const pop = () => { setSearch(advertisingSearch(window.location.search, context)); setDataOpen(false) }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [context])
  useEffect(() => { window.history.replaceState(null, '', `/crm/ads${search}`) }, [search])
  useEffect(() => { setDataOpen(false) }, [team, context])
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
  // Shown only inside "Chi tiết đồng bộ" (user request 18/11/2026), not in the working bar.
  const lastUpdated = freshness ? <small className="crm-sales-source ads-last-updated" role="status" title="Thời điểm hoàn tất lượt đồng bộ Facebook gần nhất của Team, theo giờ Việt Nam. Không xác nhận mọi tài khoản trong kỳ đều đã cập nhật mới.">Cập nhật gần nhất: {freshness.published_at ? new Date(freshness.published_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit' }) : 'Chưa có'}</small> : freshnessError ? <small className="crm-sales-source" role="status">Chưa kiểm tra được cập nhật</small> : null
  function apply(values: Record<string, string>) {
    const next = new URLSearchParams(search)
    if ('team' in values) { next.delete('employee'); next.delete('account') }
    for (const [key, value] of Object.entries(values)) { if (value || key === 'team') next.set(key, value); else next.delete(key) }
    const normalized = advertisingSearch(`?${next}`, context)
    window.history.pushState(null, '', `/crm/ads${normalized}`)
    setSearch(normalized)
  }
  return <section className="crm-report-workspace crm-advertising" aria-label="Chi phí quảng cáo theo sản phẩm">
    {canSync && <SelectiveSyncPanel key={team} lastUpdated={lastUpdated} team={team} from={from} to={to} actionsTarget={actions} onRefresh={refresh} loading={loading} deferPolling={initialPending} onData={() => setDataOpen(true)}/>}
    {context.role === 'ads' && <ReportFacebookReset key={`${team}/${from}/${to}`} team={team} from={from} to={to} open={dataOpen} deferPolling={initialPending && !dataOpen} onComplete={refresh} actionsTarget={actions} onOpen={() => setDataOpen(true)}/>}
    {dataOpen && <section className="report-data-panel" aria-label="Cấu hình chi phí"><header><strong>Cấu hình chi phí</strong><button onClick={() => setDataOpen(false)}>Đóng</button></header>{context.role === 'ceo' && unit !== 'GG' ? <CpqcSettings key={`${team}/${from}/${to}`} team={team} from={from} to={to} onSaved={refresh}/> : <p>{unit === 'GG' ? 'Chi phí Google (USD) đổi theo ô USD/VND, góc trái bảng Tổng hợp MKT trong Báo cáo chi phí. Mã Ads trên tên camp gắn với nhân sự ở Cấu hình kết nối → Google Ads.' : 'Quy tắc chi phí do CEO quản lý. Lịch và tiến độ nằm trong Chi tiết đồng bộ.'}</p>}</section>}
    {unit === 'GG' && !!report?.product_costs?.unrecognized_codes?.length && <p className="crm-sales-sample-note" role="status">Mã Ads chưa gắn người đang tiêu tiền: <b>{report.product_costs.unrecognized_codes.join(', ')}</b>. Chi phí tạm vào "Chưa nhận diện"; gắn mã thì chi phí cũ tự về đúng người. <a href={`/crm/webcake?team=${encodeURIComponent(team)}&tab=cpqc&source=google`}>Gắn mã</a></p>}
    <section ref={frame} className="crm-sales-frame crm-advertising-frame" aria-label="Bảng chi phí sản phẩm">
      <div className="ads-primary-toolbar ads-compact-toolbar">
        <h1 className="sr-only">Quảng cáo</h1>
        <label className="ads-filter"><span className="sr-only">Kỳ báo cáo</span><input aria-label="Kỳ báo cáo" type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={from.slice(0, 7)} onChange={e => { if (e.target.value) apply(monthPeriod(e.target.value)) }}/></label>
        <label className="ads-filter"><span className="sr-only">Team</span><select aria-label="Team" value={teamValue} onChange={e => apply({ team: e.target.value })}><option value="">Chọn một Team</option>{teamChoices(context).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label className="ads-filter ads-employee-filter"><span className="sr-only">Nhân sự</span><select aria-label="Nhân sự" value={params.get('employee') || ''} onChange={e => apply({ employee: e.target.value })}><option value="">Tất cả nhân sự</option>{people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}{params.get('employee') && !people.some(p => p.uuid === params.get('employee')) && <option value={params.get('employee')!}>Nhân sự đã chọn</option>}</select></label>
        <label className="ads-filter"><span className="sr-only">Tài khoản chạy</span><select aria-label="Tài khoản chạy" value={params.get('account') || ''} onChange={e => apply({ account: e.target.value })}><option value="">Tất cả tài khoản</option>{report?.accounts?.map(a => <option key={a.uuid} value={a.uuid}>{a.name}</option>)}{params.get('account') && !report?.accounts?.some(a => a.uuid === params.get('account')) && <option value={params.get('account')!}>Tài khoản đã chọn</option>}</select></label>
        <span className="ads-product-tools" ref={setProductTools}/>
        <div className="report-collection-actions" ref={setActions}/>
        {manualOptions?.can_add && <button className="manual-cost-add" disabled={!report} onClick={() => setEditor({})}>+ Thêm dòng</button>}
        <button disabled={!team || loading} onClick={refresh}>{loading ? 'Đang tải…' : 'Làm mới bảng'}</button>
      </div>
      {error && !report ? <div className="crm-error" role="alert"><p>{error}</p><button onClick={refresh}>Thử lại</button></div> : !team ? <div className="empty" role="status"><h2>Chọn Team để xem chi phí</h2><p>Chọn Team và kỳ báo cáo ở phía trên.</p></div> : <>
        {loading && <p className="advertising-refresh-status" role="status">{report ? 'Đang cập nhật · Đang hiển thị bản đã tải trước đó.' : 'Đang tải chi phí…'}</p>}
        {error && report && <div className="advertising-refresh-error" role="alert">{error} <button onClick={refresh}>Thử lại</button></div>}
        {report?.product_costs ? <CRMProductCosts key={search} data={report.product_costs} density="compact" accountFilter={false} toolsTarget={productTools} manual={manualOptions ? { canChange: row => canChangeManual(manualOptions, row, context.employee_uuid), onEdit: row => setEditor({ row }), onDelete: row => setEditor({ row, remove: true }) } : undefined}/> : report && !loading && <div className="empty" role="status"><h2>Chưa có chi phí chi tiết</h2><p>Nguồn đã công bố chưa có chi tiết sản phẩm trong kỳ này.</p></div>}
      </>}
    </section>
    {editor && manualOptions && <ManualCostEditor key={editor.row?.manual_uuid ?? 'new'} team={team} options={manualOptions} row={editor.row} startDelete={editor.remove} products={(report?.product_costs?.rows ?? []).map(r => r.name)} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); refresh() }}/>}
  </section>
}
