import { isAdsTitle } from '../components/PlatformIcons'
import { historyBounds } from './history-access'
import { createPortal } from 'react-dom'
import { ReportFocus, ReportPeriod } from './ReportQuickControls'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { money, dateLabel, type Report, type CRMContext, type EmployeeMetrics } from './crm-api'
import { sampleSalesContext, sampleSalesReport } from './sampleSalesReport'
import { CRMProductCosts } from './CRMProductCosts'
import { ReportLedger } from './ReportOverview'
import { MarketReport, ReportMarket, ReportMarketTeam, currentMarket, marketBlocks } from './MarketReport'
import { ShopeeReportTable } from './ShopeeReportTable'
import { inUnit, teamChoices, teamOf, unitOf } from './team-units'
import { ReportMonthSide } from './ReportMonthSide'
import { rankSales } from './sales-ranking'
import { cpqcRatio } from './cpqc-ratio'
import { monthPeriod } from './sales-period'
import './crm-report-table.css'

type Filters = { from: string; to: string; team: string; employee: string; source: string; status: string; account: string; market: string }
const keys = ['from', 'to', 'team', 'employee', 'source', 'status', 'account', 'market'] as const
const StableLedger = ReportLedger
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function salesRatio(cost: string | number | null | undefined, value: string | number | null | undefined, sheet = false) {
  return cpqcRatio({ ad_cost: cost, value }, sheet).text
}
export function CRMReports({ report, context, search, loading, error, onApply, onRetry, onEmployee, compactTools, focused = false, onToggleFocus }: {
  compactTools?: HTMLDivElement | null; focused?: boolean; onToggleFocus?: () => void
  report: Report | null; context: CRMContext; search: string; loading: boolean; error: string
  onApply: (values: Filters & { sample?: string; view?: string; report_source?: string }) => void; onRetry: () => void; onEmployee: (id: string) => void
}) {
  const params = new URLSearchParams(search)
  const [draft, setDraft] = useState<Filters>(() => Object.fromEntries(keys.map(k => [k, params.get(k) || ''])) as Filters)
  const [expanded, setExpanded] = useState(() => new URLSearchParams(search).get('view') === 'employee_uuid' && !window.matchMedia('(max-width: 900px)').matches)
  const requestedView = params.get('view') || 'employee_day'
  const group = ['employee_day', 'product_day', 'employee_uuid', 'team_uuid', 'date'].includes(requestedView) ? requestedView : 'employee_day'
  const productView = group === 'product_day'
  const dailyView = group === 'employee_day' || productView
  const [page, setPage] = useState(1), [size, setSize] = useState(25)
  const [fullscreen, setFullscreen] = useState(false)
  const [density, setDensity] = useState('compact')
  const sort = 'revenue' as const
  const sample = import.meta.env.DEV && params.get('sample') === '1'
  const sideTeam = teamOf(params.get('team') || ''), sideUnit = unitOf(context, params.get('team') || ''), sideMonth = (params.get('from') || '').slice(0, 7)
  // Stable element so the memoized ledger does not re-render on every parent render.
  const side = useMemo(() => !sample && sideTeam && /^\d{4}-\d{2}$/.test(sideMonth)
    ? <ReportMonthSide key={`${sideTeam}/${sideUnit}/${sideMonth}`} team={sideTeam} unit={sideUnit} month={sideMonth} onFxSaved={onRetry}/> : undefined,
  [sample, sideTeam, sideUnit, sideMonth])
  const market = currentMarket(context, params)
  // ADR-0087: a market with no Team picked shows all its Teams; otherwise a Team is still required.
  const marketView = !sample && !params.get('team') && !!params.get('market') && marketBlocks(context, params.get('market')!).length > 1
  const waitingForTeam = !sample && params.get('report_source') === 'facebook_sheet' && !params.get('team') && !marketView
  const result = useRef<HTMLElement>(null), fullscreenButton = useRef<HTMLButtonElement>(null)
  const scroll = useRef({ top: 0, left: 0 })
  // Scope changes clear data, but retain the user's viewport in the next table.
  useLayoutEffect(() => {
    const node = result.current?.querySelector<HTMLElement>('.ads-ledger')
    if (node) { node.scrollTop = scroll.current.top; node.scrollLeft = scroll.current.left }
  }, [report])
  useEffect(() => {
    if (!fullscreen || !result.current) return
    const previousFocus = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    const siblings: { element: HTMLElement; inert: boolean }[] = []
    let node: HTMLElement | null = result.current
    while (node?.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (sibling !== node && sibling instanceof HTMLElement) { siblings.push({ element: sibling, inert: sibling.inert }); sibling.inert = true }
      }
      node = node.parentElement
    }
    document.body.style.overflow = 'hidden'
    fullscreenButton.current?.focus()
    return () => {
      for (const sibling of siblings) sibling.element.inert = sibling.inert
      document.body.style.overflow = overflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [fullscreen])
  useEffect(() => { const next = new URLSearchParams(search); setDraft(Object.fromEntries(keys.map(k => [k, next.get(k) || ''])) as Filters); setPage(1) }, [search])
  const heading = useRef<HTMLHeadingElement>(null), toggle = useRef<HTMLButtonElement>(null)
  const reportSource = params.get('report_source') || ''
  const refs = useMemo(() => sample ? sampleSalesContext(context) : ['sheet', 'facebook_sheet'].includes(reportSource) ? { ...context, employees: context.performance_employees ?? context.employees } : context, [sample, context, reportSource])
  const activeParams = params
  const visibleReport = sample ? sampleSalesReport(context, Object.fromEntries(keys.map(k => [k, params.get(k) || '']))) : report
  const people = refs.employees.filter(e => (sample || (isAdsTitle(e.job_title) && !['leader', 'manager', 'ceo'].includes(e.rank ?? ''))) && (!draft.team || (e.team_uuid === teamOf(draft.team) && inUnit(e, unitOf(refs, draft.team)))))
  const sourceRows = visibleReport?.groups[dailyView ? 'employee_uuid' : group] ?? []
  const rows = group === 'date' ? sourceRows : rankSales(sourceRows, undefined, 'revenue'), pages = Math.max(1, Math.ceil(rows.length / size)), current = Math.min(page, pages)
  const m = visibleReport?.metrics ?? {}, activeTeam = refs.teams.find(t => t.uuid === activeParams.get('team'))
  function apply(values: Filters) { onApply({ ...values, view: group, ...(sample ? { sample: '1' } : {}) }) }
  function changeView(value: string) { onApply({ ...Object.fromEntries(keys.map(k => [k, params.get(k) || ''])) as Filters, view: value, ...(sample ? { sample: '1' } : {}) }); setPage(1) }
  function toggleSample() {
    onApply({ ...Object.fromEntries(keys.map(k => [k, params.get(k) || ''])) as Filters, view: group, ...(!sample ? { sample: '1' } : {}) })
  }
  function field(key: keyof Filters, value: string) { setDraft(d => ({ ...d, [key]: value, ...(key === 'team' ? { employee: '', account: '' } : {}) })) }
  function quick(period: string) {
    const today = new Date(), start = new Date(today), end = new Date(today)
    if (period === 'Hôm qua') { start.setDate(today.getDate() - 1); end.setDate(today.getDate() - 1) }
    if (period === '7 ngày') start.setDate(today.getDate() - 6)
    if (period === 'Tuần này') start.setDate(today.getDate() - (today.getDay() + 6) % 7)
    if (period === 'Tháng này') { start.setDate(1); end.setMonth(end.getMonth() + 1, 0) }
    if (period === 'Tháng trước') { start.setDate(1); start.setMonth(start.getMonth() - 1); end.setDate(0) }
    apply({ ...draft, from: iso(start), to: iso(end) })
  }
  function toggleFilters() { setExpanded(!expanded); requestAnimationFrame(() => { if (!expanded) heading.current?.focus(); else toggle.current?.focus() }) }
  function name(row: { key: string }) {
    if (group === 'date') return dateLabel(row.key)
    if (group === 'team_uuid') return refs.teams.find(t => t.uuid === row.key)?.name ?? 'Team lưu trong lịch sử'
    return (row as EmployeeMetrics).name
  }
  const period = `${activeParams.get('from') ? dateLabel(activeParams.get('from')) : 'Từ đầu'} – ${activeParams.get('to') ? dateLabel(activeParams.get('to')) : 'hiện tại'}`
  const filterPanel = <aside className="crm-sales-filters">
      <div className="crm-sales-filter-heading"><h2 ref={heading} tabIndex={-1} id="crm-sales-filter-title">Bộ lọc</h2>{!dailyView && <button ref={toggle} type="button" onClick={toggleFilters} aria-expanded={expanded} aria-controls="crm-sales-filter-form" aria-label={expanded ? 'Thu gọn bộ lọc' : 'Mở bộ lọc'}>{expanded ? 'Thu gọn' : 'Bộ lọc'}</button>}</div>
      {expanded && <form id="crm-sales-filter-form" aria-labelledby="crm-sales-filter-title" onSubmit={e => { e.preventDefault(); apply(draft) }}>
        <p className="crm-sales-source">{sample ? 'Dữ liệu mẫu để thử giao diện' : visibleReport?.source === 'facebook_sheet' ? 'CPQC Facebook · Đơn và doanh số từ Sheet' : ['sheet', 'facebook_sheet'].includes(visibleReport?.source || '') ? 'Sheet đã xác nhận · Theo giá trị được dán' : 'Đơn & chi phí đã xác nhận nhập vào CRM'}</p>
        <div className="crm-sales-presets" role="group" aria-label="Chọn nhanh thời gian">{['Hôm nay', 'Hôm qua', '7 ngày', 'Tuần này', 'Tháng này', 'Tháng trước'].map(p => <button type="button" key={p} onClick={() => quick(p)}>{p}</button>)}</div>
        {!dailyView && <label>Xem theo<select aria-label="Xem theo" value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Nhân sự</option><option value="product_day">Sản phẩm</option>{!dailyView && <option value={group}>Tổng hợp hiện tại</option>}</select></label>}
        <label>Mật độ<select value={density} onChange={e => setDensity(e.target.value)}><option value="compact">Gọn</option><option value="comfortable">Thoáng</option></select></label>
        <label>Từ ngày<input type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={draft.from} onChange={e => field('from', e.target.value)}/></label>
        <label>Đến ngày<input type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={draft.to} onChange={e => field('to', e.target.value)}/></label>
        {!dailyView && <><label>Team<select value={draft.team} onChange={e => field('team', e.target.value)}><option value="">Tất cả Team được xem</option>{teamChoices(refs).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Nhân sự<select value={draft.employee} onChange={e => field('employee', e.target.value)}><option value="">Tất cả nhân sự được xem</option>{people.map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}{draft.employee && !people.some(e => e.uuid === draft.employee) && <option value={draft.employee}>{refs.employees.find(e => e.uuid === draft.employee)?.name ?? 'Nhân sự đã chọn'}</option>}</select></label></>}
        {!['sheet', 'facebook_sheet'].includes(params.get('report_source') || '') && <details><summary>Lọc thêm đơn hàng</summary><label>Nguồn dữ liệu<input value={draft.source} onChange={e => field('source', e.target.value)} placeholder="Webcake, POS, Google Sheet…"/></label><label>Giao hàng<select value={draft.status} onChange={e => field('status', e.target.value)}><option value="">Tất cả trạng thái</option>{['Chưa giao', 'Đang giao', 'Giao thành công', 'Giao thất bại', 'Hoàn hàng', 'Đã hủy'].map(s => <option key={s}>{s}</option>)}</select></label></details>}
        <div className="crm-sales-filter-actions"><button className="crm-primary" type="submit">Áp dụng</button><button type="button" onClick={() => apply({ from: '', to: '', team: '', employee: '', source: '', status: '', account: '', market: '' })}>Xóa lọc</button></div>
      </form>}
    </aside>
  return <div className={`crm-sales-layout ${dailyView ? 'crm-sales-grouped' : ''} ${expanded ? '' : 'crm-sales-collapsed'}`}>
    {!dailyView && filterPanel}
    <section ref={result} onScrollCapture={e => { const node = e.target as HTMLElement; if (node.classList.contains('ads-ledger')) scroll.current = { top: node.scrollTop, left: node.scrollLeft } }} className={`crm-sales-result ${fullscreen ? 'crm-sales-fullscreen' : ''}`} role={fullscreen ? 'dialog' : undefined} aria-modal={fullscreen || undefined} aria-label="Kết quả bán hàng" onKeyDown={e => {
      if (!fullscreen) return
      if (e.key === 'Escape') { e.preventDefault(); setFullscreen(false) }
      if (e.key === 'Tab' && result.current) {
        const focusable = Array.from(result.current.querySelectorAll<HTMLElement>('button:not(:disabled),select,input,summary,[tabindex="0"]')).filter(n => n.getClientRects().length && !n.closest('details:not([open]) > :not(summary)'))
        const first = focusable[0], last = focusable[focusable.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }}>
      <div className="crm-sales-frame">
      {dailyView && onToggleFocus && compactTools && createPortal(<><ReportMarket context={refs} market={market} onChange={code => { const own = marketBlocks(refs, code); apply({ ...draft, market: code, team: own.length === 1 ? own[0].value : '', employee: '', account: '' }) }}/><ReportMarketTeam context={refs} market={market} team={params.get('team') || ''} onChange={value => apply({ ...draft, market, team: value, employee: '', account: '' })}/><ReportPeriod min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} month={(params.get('from') || '').slice(0, 7)} onChange={value => apply({ ...draft, ...monthPeriod(value) })}/>{!marketView && <select className="report-quick-employee" aria-label="Nhân sự" value={params.get('employee') || ''} onChange={e => apply({ ...draft, employee: e.target.value })}><option value="">Tất cả nhân sự</option>{people.map(e => <option key={e.uuid} value={e.uuid}>{e.code} · {e.name}</option>)}</select>}<ReportFocus focused={focused} onClick={onToggleFocus}/></>, compactTools)}
      {dailyView && !onToggleFocus && <div className="ads-primary-toolbar">
        <label>Xem theo<select aria-label="Xem theo" value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Nhân sự</option><option value="product_day">Sản phẩm</option></select></label>
        <label>Kỳ báo cáo<input type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={(params.get('from') || '').slice(0, 7)} onChange={e => { if (e.target.value) apply({ ...draft, ...monthPeriod(e.target.value) }) }}/></label>
        <label>Team<select value={params.get('team') || ''} onChange={e => apply({ ...draft, team: e.target.value, employee: '', account: '' })}><option value="">Chọn một Team</option>{teamChoices(refs).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label className="ads-employee-filter">Nhân sự<select value={params.get('employee') || ''} onChange={e => apply({ ...draft, employee: e.target.value })}><option value="">Tất cả nhân sự</option>{people.map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</select></label>

        {params.get('report_source') === 'facebook_sheet' && <label>Tên TK chạy<select aria-label="Tên TK chạy" value={params.get('account') || ''} onChange={e => apply({ ...draft, account: e.target.value })}><option value="">Tất cả tài khoản</option>{visibleReport?.accounts?.map(a => <option key={a.uuid} value={a.uuid}>{a.name}</option>)}{params.get('account') && !visibleReport?.accounts?.some(a => a.uuid === params.get('account')) && <option value={params.get('account')!}>Tài khoản đã chọn</option>}</select></label>}
        <button ref={toggle} type="button" onClick={toggleFilters} aria-expanded={expanded} aria-controls="crm-sales-filter-form" aria-label={expanded ? 'Thu gọn bộ lọc' : 'Mở bộ lọc'}>{expanded ? 'Thu gọn bộ lọc' : 'Bộ lọc'}</button>
        <button className="ads-fullscreen-button" ref={fullscreenButton} type="button" onClick={() => setFullscreen(!fullscreen)} aria-pressed={fullscreen}>{fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</button>
      </div>}
      {!dailyView && <>
      {/* ADR-0149: a Team with a Shopee app gets its Shopee block above the table. */}
      {params.get('team') && <ShopeeReportTable team={teamOf(params.get('team') || '')} from={params.get('from') || ''} to={params.get('to') || ''}/>}
      <div className="crm-sales-result-heading"><div><h2>{period}</h2><p>{activeTeam?.name ?? 'Tất cả Team trong quyền'} · {rows.length} {(dailyView || group === 'employee_uuid') ? 'nhóm nhân sự' : group === 'date' ? 'ngày' : 'Team'} · Đơn vị: VND</p></div><div className="crm-sales-view-tools"><label>Tổng hợp theo<select value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Bảng Ads theo ngày</option><option value="employee_uuid">Nhân sự</option><option value="team_uuid">Team</option><option value="date">Ngày</option></select></label>{import.meta.env.DEV && <button type="button" onClick={toggleSample} aria-pressed={sample}>{sample ? 'Trở về dữ liệu thật' : 'Xem số liệu mẫu'}</button>}{!dailyView && <button ref={fullscreenButton} type="button" onClick={() => setFullscreen(!fullscreen)} aria-pressed={fullscreen}>{fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</button>}</div></div>
      </>}
      {dailyView && !onToggleFocus && expanded && filterPanel}
      {params.get('report_source') === 'facebook_sheet' && params.get('account') && !productView && <p className="crm-sales-source">CPQC theo tài khoản đã chọn · Doanh số và số đơn theo nhân sự từ Sheet đã xác nhận.</p>}
      {sample && <p className="crm-sales-sample-note" role="status">Dữ liệu minh họa · {refs.employees.length} nhân sự · Số liệu giả, không lưu vào CRM</p>}
      {!sample && loading && visibleReport && <small className="report-refresh-status" role="status">Đang cập nhật…</small>}
      {marketView && <MarketReport context={refs} market={params.get('market')!} from={params.get('from') || ''} to={params.get('to') || ''} refresh={0} onTeam={team => apply({ ...draft, market: params.get('market')!, team, employee: '', account: '' })}/>}
      {waitingForTeam && !loading && !error && !visibleReport && <div className="empty" role="status"><h3>Chọn Team để xem báo cáo</h3><p>Báo cáo chi phí cần một Team cụ thể để đối chiếu CPQC Facebook với số liệu Sheet.</p></div>}
      {!sample && error && <div className={`crm-error${visibleReport ? ' report-refresh-error' : ''}`} role="alert"><p>{visibleReport && 'Chưa cập nhật được. Đang giữ bảng trước đó. '}{error}</p><button onClick={onRetry}>Thử lại</button></div>}
      {!sample && loading && !visibleReport ? <div className="empty" role="status">Đang tải báo cáo…</div> : visibleReport && <>
        {productView && visibleReport.product_costs ? <CRMProductCosts key={search} data={visibleReport.product_costs} density={density}/> : productView && visibleReport.source === 'sheet' ? <div className="product-sheet-unavailable" role="status"><h3>Chưa có chi phí Sheet theo sản phẩm</h3><p>Bản đã nhập chỉ có ngày, nhân sự và tổng tiền. Cần các dòng ITEM, MARKETER, CPQC và tỷ giá từ bảng chi phí Sheet để hiện bảng chi tiết này.</p><button disabled={!params.get('team')} onClick={() => onApply({ ...draft, view: 'product_day', report_source: 'facebook_sheet' })}>Xem chi tiết từ Facebook</button> <button onClick={() => changeView('employee_day')}>Về bảng nhân sự</button></div> : productView && visibleReport.source === 'facebook_sheet' ? (visibleReport.product_costs ? <CRMProductCosts key={search} data={visibleReport.product_costs} density={density}/> : <p role="status">Chưa tải được chi tiết sản phẩm.</p>) : dailyView ? <StableLedger compact={!!onToggleFocus} side={productView ? undefined : side} sideLabel={sideMonth ? `Tháng ${Number(sideMonth.slice(5))}` : ''} report={visibleReport} context={refs} from={params.get('from') || ''} to={params.get('to') || ''} sample={sample} onEmployee={onEmployee} density={density} sort={sort}/> : <>
        <div className="table-wrap crm-sales-ledger" tabIndex={0} role="region" aria-label="Bảng theo dõi bán hàng, cuộn để xem thêm"><table>
          <caption className="sr-only">Báo cáo {period}. Dòng tổng cộng cho toàn bộ kết quả đã lọc.</caption>
          <colgroup><col className="crm-sales-index-col"/><col className="crm-sales-name-col"/><col/><col/><col/><col/></colgroup>
          <thead><tr><th scope="col" className="crm-sales-index">STT</th><th scope="col" className="crm-sales-identity">{group === 'employee_uuid' ? 'Nhân sự' : group === 'date' ? 'Ngày' : 'Team'}</th><th scope="col" className="number">CPQC</th><th scope="col" className="number">Giá trị đơn</th><th scope="col" className="number">Số đơn</th><th scope="col" className="number">% CPQC / Giá trị đơn</th></tr></thead>
          <tbody><tr className="crm-sales-total"><th colSpan={2} scope="row" className="crm-sales-total-label">TỔNG CỘNG</th><td className="number">{money(m.ad_cost)}</td><td className="number">{money(m.value)}</td><td className="number">{m.count ?? '—'}</td><td className="number">{salesRatio(m.ad_cost, m.value, ['sheet', 'facebook_sheet'].includes(visibleReport.source || ''))}</td></tr>
            {rows.slice((current - 1) * size, current * size).map((r, index) => <tr key={r.key} className={r.key === 'unassigned' ? 'crm-sales-shared' : ''}><td className="crm-sales-index number">{(current - 1) * size + index + 1}</td><th scope="row" className="crm-sales-identity">{!['sheet', 'facebook_sheet'].includes(visibleReport?.source || '') && !sample && group === 'employee_uuid' && r.key !== 'unassigned' && (context.team_read_access || context.role !== 'ads' || r.key === context.employee_uuid) ? <button className="order-link" onClick={() => onEmployee(r.key)}>{name(r)}</button> : name(r)}{group === 'employee_uuid' && <small>{(r as EmployeeMetrics).employee_code || (r.key === 'unassigned' ? 'Đơn chưa phân công / chi phí chung' : 'Mã ERP chưa có dữ liệu')}</small>}</th><td className="number">{money(r.ad_cost)}</td><td className="number">{money(r.value)}</td><td className="number">{r.count ?? '—'}</td><td className="number">{salesRatio(r.ad_cost, r.value, ['sheet', 'facebook_sheet'].includes(visibleReport.source || ''))}</td></tr>)}
          </tbody></table></div>
        {!rows.length && <div className="empty"><h3>Chưa có dữ liệu bán hàng phù hợp</h3><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></div>}
        <div className="crm-sales-pagination"><span>{rows.length ? `${(current - 1) * size + 1}–${Math.min(current * size, rows.length)}` : '0'} trên {rows.length} dòng</span><label>Dòng mỗi trang<select value={size} onChange={e => { setSize(Number(e.target.value)); setPage(1) }}>{[5, 10, 25, 50, 100].map(n => <option key={n}>{n}</option>)}</select></label><div><button disabled={current <= 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current} / {pages}</span><button disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau</button></div></div>
        </>}
      </>}
      </div>
    </section>
  </div>
}
