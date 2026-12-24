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
import './report-legacy.css'
import { Select } from '../ui/kit'
import { ReportEmpty, ReportError, kit } from './report-ui'
import { cx } from '../ui/tw'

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
  const selectStyle = 'h-[30px] rounded-md px-2 text-[12px]!'
  const selectWrap = 'min-w-[110px] max-[700px]:w-full max-[700px]:max-w-none max-[700px]:min-w-0'
  const filter = 'ads-filter m-0 block min-w-0 max-[700px]:w-auto'
  const button = 'inline-flex h-[30px] cursor-pointer items-center justify-center rounded-md border px-2.5 text-[12px] font-medium shadow-xs disabled:cursor-not-allowed disabled:opacity-50 max-[700px]:w-full'
  const floating = 'absolute right-2.5 bottom-[35px] z-[4] m-0 max-w-[calc(100%-20px)] rounded-lg border px-3 py-2 text-[12px] shadow-pop'
  return <section {...kit} className="crm-report-workspace crm-advertising tw flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Chi phí quảng cáo theo sản phẩm">
    {canSync && <div className="crm-legacy contents"><SelectiveSyncPanel key={team} lastUpdated={lastUpdated} team={team} from={from} to={to} actionsTarget={actions} onRefresh={refresh} loading={loading} deferPolling={initialPending} onData={() => setDataOpen(true)}/></div>}
    {context.role === 'ads' && <ReportFacebookReset key={`${team}/${from}/${to}`} team={team} from={from} to={to} open={dataOpen} deferPolling={initialPending && !dataOpen} onComplete={refresh} actionsTarget={actions} onOpen={() => setDataOpen(true)}/>}
    {dataOpen && <section className="report-data-panel mt-3 mb-3 rounded-card border border-line bg-surface p-3 shadow-card" aria-label="Cấu hình chi phí"><header className="mb-2.5 flex items-center justify-between gap-3"><strong className="text-[14px] font-semibold text-ink">Cấu hình chi phí</strong><button className={cx(button, 'w-auto border-line-2 bg-surface text-ink hover:bg-surface-2 max-[700px]:w-auto')} onClick={() => setDataOpen(false)}>Đóng</button></header>{context.role === 'ceo' && unit !== 'GG' ? <div className="crm-legacy"><CpqcSettings key={`${team}/${from}/${to}`} team={team} from={from} to={to} onSaved={refresh}/></div> : <p className="text-[13px] leading-relaxed text-ink-2">{unit === 'GG' ? 'Chi phí Google (USD) đổi theo ô USD/VND, góc trái bảng Tổng hợp MKT trong Báo cáo chi phí. Mã Ads trên tên camp gắn với nhân sự ở Cấu hình kết nối → Google Ads.' : 'Quy tắc chi phí do CEO quản lý. Lịch và tiến độ nằm trong Chi tiết đồng bộ.'}</p>}</section>}
    {unit === 'GG' && !!report?.product_costs?.unrecognized_codes?.length && <p className="crm-sales-sample-note mb-1.5 rounded-lg border border-warning/30 bg-warning-transparent px-3 py-2 text-[12px] text-ink" role="status">Mã Ads chưa gắn người đang tiêu tiền: <b className="font-semibold">{report.product_costs.unrecognized_codes.join(', ')}</b>. Điền mã ở hồ sơ ERP.</p>}
    <section ref={frame} className="crm-sales-frame crm-advertising-frame relative m-0 flex min-h-0 min-w-0 flex-1 flex-col fullscreen:overflow-auto fullscreen:bg-canvas fullscreen:p-4" aria-label="Bảng chi phí sản phẩm">
      <div className="ads-primary-toolbar ads-compact-toolbar m-0 flex flex-none flex-wrap items-center gap-1.5 border-b border-line py-1 max-[700px]:grid max-[700px]:grid-cols-2">
        <h1 className="sr-only">Quảng cáo</h1>
        <label className={filter}><span className="sr-only">Kỳ báo cáo</span><input className="h-[30px] w-[138px] rounded-md border border-line-2 bg-surface px-2 text-[12px] text-ink tabular-nums shadow-xs outline-none focus:border-primary focus:shadow-ring max-[700px]:w-full max-[700px]:max-w-none max-[700px]:min-w-0" aria-label="Kỳ báo cáo" type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={from.slice(0, 7)} onChange={e => { if (e.target.value) apply(monthPeriod(e.target.value)) }}/></label>
        <label className={filter}><span className="sr-only">Team</span><Select wrapperClassName={cx(selectWrap, 'max-w-[220px]')} className={selectStyle} aria-label="Team" value={teamValue} onChange={e => apply({ team: e.target.value })}><option value="">Chọn một Team</option>{teamChoices(context).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></label>
        <label className={cx(filter, 'ads-employee-filter')}><span className="sr-only">Nhân sự</span><Select wrapperClassName={cx(selectWrap, 'max-w-[200px]')} className={selectStyle} aria-label="Nhân sự" value={params.get('employee') || ''} onChange={e => apply({ employee: e.target.value })}><option value="">Tất cả nhân sự</option>{people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}{params.get('employee') && !people.some(p => p.uuid === params.get('employee')) && <option value={params.get('employee')!}>Nhân sự đã chọn</option>}</Select></label>
        <label className={filter}><span className="sr-only">Tài khoản chạy</span><Select wrapperClassName={cx(selectWrap, 'max-w-[220px]')} className={selectStyle} aria-label="Tài khoản chạy" value={params.get('account') || ''} onChange={e => apply({ account: e.target.value })}><option value="">Tất cả tài khoản</option>{report?.accounts?.map(a => <option key={a.uuid} value={a.uuid}>{a.name}</option>)}{params.get('account') && !report?.accounts?.some(a => a.uuid === params.get('account')) && <option value={params.get('account')!}>Tài khoản đã chọn</option>}</Select></label>
        <span className="ads-product-tools contents" ref={setProductTools}/>
        <div className="report-collection-actions crm-legacy ml-auto flex items-center gap-1.5 max-[700px]:col-span-full max-[700px]:ml-0 max-[700px]:[&>*]:flex-1" ref={setActions}/>
        {manualOptions?.can_add && <button className={cx('manual-cost-add', button, 'border-primary bg-primary text-white hover:enabled:bg-primary/90')} disabled={!report} onClick={() => setEditor({})}>+ Thêm dòng</button>}
        <button className={cx(button, 'border-line-2 bg-surface text-ink hover:enabled:bg-surface-2')} disabled={!team || loading} onClick={refresh}>{loading ? 'Đang tải…' : 'Làm mới bảng'}</button>
      </div>
      {error && !report ? <ReportError className="m-3" onRetry={refresh}><p>{error}</p></ReportError> : !team ? <ReportEmpty status icon="people" title="Chọn Team để xem chi phí"><p>Chọn Team và kỳ báo cáo ở phía trên.</p></ReportEmpty> : <>
        {loading && <p className={cx('advertising-refresh-status pointer-events-none border-line bg-surface text-ink-2', floating)} role="status">{report ? 'Đang cập nhật · Đang hiển thị bản đã tải trước đó.' : 'Đang tải chi phí…'}</p>}
        {error && report && <div className={cx('advertising-refresh-error flex items-center gap-2.5 border-danger/30 bg-danger-transparent text-danger', floating)} role="alert">{error} <button className={cx(button, 'h-7 w-auto border-line-2 bg-surface text-ink hover:bg-surface-2 max-[700px]:w-auto')} onClick={refresh}>Thử lại</button></div>}
        {report?.product_costs ? <CRMProductCosts key={search} data={report.product_costs} density="compact" accountFilter={false} toolsTarget={productTools} manual={manualOptions ? { canChange: row => canChangeManual(manualOptions, row, context.employee_uuid), onEdit: row => setEditor({ row }), onDelete: row => setEditor({ row, remove: true }) } : undefined}/> : report && !loading && <ReportEmpty status icon="chart" title="Chưa có chi phí chi tiết"><p>Nguồn đã công bố chưa có chi tiết sản phẩm trong kỳ này.</p></ReportEmpty>}
      </>}
    </section>
    {editor && manualOptions && <div className="crm-legacy contents"><ManualCostEditor key={editor.row?.manual_uuid ?? 'new'} team={team} options={manualOptions} row={editor.row} startDelete={editor.remove} products={(report?.product_costs?.rows ?? []).map(r => r.name)} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); refresh() }}/></div>}
  </section>
}
