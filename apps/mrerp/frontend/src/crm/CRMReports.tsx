import { oncePerPerson } from './people'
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
import { Button, Select } from '../ui/kit'
import { ReportEmpty, ReportError, ReportSkeleton, kit } from './report-ui'
import { cx } from '../ui/tw'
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
  const compact = Boolean(onToggleFocus)
  const lab = 'grid min-w-0 gap-[5px] text-[12px] font-medium text-ink-2'
  const ctl = 'h-9 w-full min-w-0 rounded-md border border-line-2 bg-surface px-2 text-[13px] font-normal text-ink shadow-xs outline-none focus:border-primary focus:shadow-ring'
  const btn = 'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line-2 bg-surface px-3 text-[12px] font-medium whitespace-nowrap text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-primary/40 aria-pressed:bg-primary-transparent aria-pressed:text-primary'
  const primaryBtn = 'border-primary bg-primary text-white hover:enabled:bg-primary/90'
  const th = 'border-0 border-r border-solid border-line px-2.5 py-2.5 text-[12px] last:border-r-0'
  const cell = 'border-t border-t-line bg-surface text-ink group-hover/row:bg-surface-2'
  const filterPanel = <aside className={cx('crm-sales-filters overflow-hidden rounded-card border border-line bg-surface shadow-card', dailyView && 'mb-3 rounded-none border-0 border-b bg-surface-2 shadow-none')}>
      <div className={cx('crm-sales-filter-heading flex items-center justify-between gap-2', expanded ? 'border-b border-line p-3.5' : 'p-2.5 max-[900px]:justify-start')}><h2 ref={heading} tabIndex={-1} id="crm-sales-filter-title" className={cx('m-0 text-[15px] leading-[1.4] font-semibold text-ink outline-none', !expanded && 'hidden')}>Bộ lọc</h2>{!dailyView && <button ref={toggle} className={cx(btn, 'h-8 px-2 text-[11px]')} type="button" onClick={toggleFilters} aria-expanded={expanded} aria-controls="crm-sales-filter-form" aria-label={expanded ? 'Thu gọn bộ lọc' : 'Mở bộ lọc'}>{expanded ? 'Thu gọn' : 'Bộ lọc'}</button>}</div>
      {expanded && <form className={cx('grid gap-3.5 p-3.5 [scrollbar-width:thin]', dailyView ? 'grid-cols-4 max-[700px]:grid-cols-2' : 'max-h-[calc(100dvh-290px)] overflow-auto max-[900px]:max-h-none max-[900px]:grid-cols-2 max-[900px]:overflow-visible')} id="crm-sales-filter-form" aria-labelledby="crm-sales-filter-title" onSubmit={e => { e.preventDefault(); apply(draft) }}>
        <p className="crm-sales-source col-span-full m-0 text-[12px] text-ink-3">{sample ? 'Dữ liệu mẫu để thử giao diện' : visibleReport?.source === 'facebook_sheet' ? 'CPQC Facebook · Đơn và doanh số từ Sheet' : ['sheet', 'facebook_sheet'].includes(visibleReport?.source || '') ? 'Sheet đã xác nhận · Theo giá trị được dán' : 'Đơn & chi phí đã xác nhận nhập vào CRM'}</p>
        <div className="crm-sales-presets col-span-full flex flex-wrap gap-1.5" role="group" aria-label="Chọn nhanh thời gian">{['Hôm nay', 'Hôm qua', '7 ngày', 'Tuần này', 'Tháng này', 'Tháng trước'].map(p => <button className="h-7 cursor-pointer rounded-full border border-line bg-surface-2 px-2.5 text-[11px] font-medium text-ink hover:bg-primary-transparent hover:text-primary" type="button" key={p} onClick={() => quick(p)}>{p}</button>)}</div>
        {!dailyView && <label className={lab}>Xem theo<Select wrapperClassName="w-full" className={ctl} aria-label="Xem theo" value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Nhân sự</option><option value="product_day">Sản phẩm</option>{!dailyView && <option value={group}>Tổng hợp hiện tại</option>}</Select></label>}
        <label className={lab}>Mật độ<Select wrapperClassName="w-full" className={ctl} value={density} onChange={e => setDensity(e.target.value)}><option value="compact">Gọn</option><option value="comfortable">Thoáng</option></Select></label>
        <label className={lab}>Từ ngày<input className={ctl} type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={draft.from} onChange={e => field('from', e.target.value)}/></label>
        <label className={lab}>Đến ngày<input className={ctl} type="date" min={historyBounds(context).min} max={historyBounds(context).max} value={draft.to} onChange={e => field('to', e.target.value)}/></label>
        {!dailyView && <><label className={lab}>Team<Select wrapperClassName="w-full" className={ctl} value={draft.team} onChange={e => field('team', e.target.value)}><option value="">Tất cả Team được xem</option>{teamChoices(refs).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></label>
        <label className={lab}>Nhân sự<Select wrapperClassName="w-full" className={ctl} value={draft.employee} onChange={e => field('employee', e.target.value)}><option value="">Tất cả nhân sự được xem</option>{oncePerPerson(people).map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}{draft.employee && !people.some(e => e.uuid === draft.employee) && <option value={draft.employee}>{refs.employees.find(e => e.uuid === draft.employee)?.name ?? 'Nhân sự đã chọn'}</option>}</Select></label></>}
        {!['sheet', 'facebook_sheet'].includes(params.get('report_source') || '') && <details className="col-span-full"><summary className="cursor-pointer text-[12px] text-ink-2">Lọc thêm đơn hàng</summary><label className={cx(lab, 'mt-3')}>Nguồn dữ liệu<input className={ctl} value={draft.source} onChange={e => field('source', e.target.value)} placeholder="Webcake, POS, Google Sheet…"/></label><label className={cx(lab, 'mt-3')}>Giao hàng<Select wrapperClassName="w-full" className={ctl} value={draft.status} onChange={e => field('status', e.target.value)}><option value="">Tất cả trạng thái</option>{['Chưa giao', 'Đang giao', 'Giao thành công', 'Giao thất bại', 'Hoàn hàng', 'Đã hủy'].map(s => <option key={s}>{s}</option>)}</Select></label></details>}
        <div className={cx('crm-sales-filter-actions col-span-full flex gap-2 bg-surface pt-3', dailyView ? 'justify-start bg-transparent pt-0' : 'sticky -bottom-3.5 max-[900px]:static')}><button className={cx('crm-primary', btn, primaryBtn, dailyView ? 'flex-none px-4' : 'flex-1')} type="submit">Áp dụng</button><button className={cx(btn, dailyView ? 'flex-none px-4' : 'flex-1')} type="button" onClick={() => apply({ from: '', to: '', team: '', employee: '', source: '', status: '', account: '', market: '' })}>Xóa lọc</button></div>
      </form>}
    </aside>
  return <div {...kit} className={cx(`crm-sales-layout ${dailyView ? 'crm-sales-grouped' : ''} ${expanded ? '' : 'crm-sales-collapsed'}`, 'tw min-w-0',
    dailyView ? (compact ? 'flex min-h-0 flex-1 flex-col' : 'block') : cx('grid gap-4', compact ? 'min-h-0 flex-1 grid-cols-[200px_minmax(0,1fr)] items-stretch' : cx('mt-3 items-start max-[900px]:grid-cols-1', expanded ? 'grid-cols-[204px_minmax(0,1fr)]' : 'grid-cols-[80px_minmax(0,1fr)]')))}>
    {!dailyView && filterPanel}
    <section ref={result} onScrollCapture={e => { const node = e.target as HTMLElement; if (node.classList.contains('ads-ledger')) scroll.current = { top: node.scrollTop, left: node.scrollLeft } }} className={cx(`crm-sales-result ${fullscreen ? 'crm-sales-fullscreen' : ''}`, 'min-w-0', compact && 'flex min-h-0 flex-1 flex-col', fullscreen && 'fixed inset-0 z-[100] overflow-auto bg-canvas p-4 text-ink max-[900px]:p-3')} role={fullscreen ? 'dialog' : undefined} aria-modal={fullscreen || undefined} aria-label="Kết quả bán hàng" onKeyDown={e => {
      if (!fullscreen) return
      if (e.key === 'Escape') { e.preventDefault(); setFullscreen(false) }
      if (e.key === 'Tab' && result.current) {
        const focusable = Array.from(result.current.querySelectorAll<HTMLElement>('button:not(:disabled),select,input,summary,[tabindex="0"]')).filter(n => n.getClientRects().length && !n.closest('details:not([open]) > :not(summary)'))
        const first = focusable[0], last = focusable[focusable.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }}>
      <div className={cx('crm-sales-frame relative min-w-0', compact ? 'flex min-h-0 flex-1 flex-col' : dailyView && cx('flex flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card min-[701px]:h-[calc(100dvh-228px)] min-[701px]:min-h-[420px]', fullscreen && 'min-[701px]:h-full min-[701px]:min-h-0'))}>
      {dailyView && onToggleFocus && compactTools && createPortal(<><ReportMarket context={refs} market={market} onChange={code => { const own = marketBlocks(refs, code); apply({ ...draft, market: code, team: own.length === 1 ? own[0].value : '', employee: '', account: '' }) }}/><ReportMarketTeam context={refs} market={market} team={params.get('team') || ''} onChange={value => apply({ ...draft, market, team: value, employee: '', account: '' })}/><ReportPeriod min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} month={(params.get('from') || '').slice(0, 7)} onChange={value => apply({ ...draft, ...monthPeriod(value) })}/>{!marketView && <Select wrapperClassName="min-w-[96px] max-[700px]:min-w-[75px]" className="report-quick-employee shadow-none!" aria-label="Nhân sự" value={params.get('employee') || ''} onChange={e => apply({ ...draft, employee: e.target.value })}><option value="">Tất cả nhân sự</option>{oncePerPerson(people).map(e => <option key={e.uuid} value={e.uuid}>{e.code} · {e.name}</option>)}</Select>}<ReportFocus focused={focused} onClick={onToggleFocus}/></>, compactTools)}
      {dailyView && !onToggleFocus && <div className="ads-primary-toolbar flex flex-none flex-wrap items-end gap-3 border-b border-line px-3 py-2.5 max-[700px]:grid max-[700px]:grid-cols-2 max-[700px]:gap-2 max-[700px]:p-2">
        <label className={cx(lab, 'text-[11px]')}>Xem theo<Select wrapperClassName="max-w-[240px] max-[700px]:w-full max-[700px]:max-w-none" className={ctl} aria-label="Xem theo" value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Nhân sự</option><option value="product_day">Sản phẩm</option></Select></label>
        <label className={cx(lab, 'text-[11px]')}>Kỳ báo cáo<input className={cx(ctl, 'w-auto max-[700px]:w-full')} type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={(params.get('from') || '').slice(0, 7)} onChange={e => { if (e.target.value) apply({ ...draft, ...monthPeriod(e.target.value) }) }}/></label>
        <label className={cx(lab, 'text-[11px]')}>Team<Select wrapperClassName="max-w-[240px] max-[700px]:w-full max-[700px]:max-w-none" className={ctl} value={params.get('team') || ''} onChange={e => apply({ ...draft, team: e.target.value, employee: '', account: '' })}><option value="">Chọn một Team</option>{teamChoices(refs).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></label>
        <label className={cx(lab, 'ads-employee-filter min-w-[220px] text-[11px] max-[700px]:col-span-full max-[700px]:min-w-0')}>Nhân sự<Select wrapperClassName="max-w-[240px] max-[700px]:w-full max-[700px]:max-w-none" className={ctl} value={params.get('employee') || ''} onChange={e => apply({ ...draft, employee: e.target.value })}><option value="">Tất cả nhân sự</option>{oncePerPerson(people).map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</Select></label>

        {params.get('report_source') === 'facebook_sheet' && <label className={cx(lab, 'text-[11px]')}>Tên TK chạy<Select wrapperClassName="max-w-[240px] max-[700px]:w-full max-[700px]:max-w-none" className={ctl} aria-label="Tên TK chạy" value={params.get('account') || ''} onChange={e => apply({ ...draft, account: e.target.value })}><option value="">Tất cả tài khoản</option>{visibleReport?.accounts?.map(a => <option key={a.uuid} value={a.uuid}>{a.name}</option>)}{params.get('account') && !visibleReport?.accounts?.some(a => a.uuid === params.get('account')) && <option value={params.get('account')!}>Tài khoản đã chọn</option>}</Select></label>}
        <button ref={toggle} className={btn} type="button" onClick={toggleFilters} aria-expanded={expanded} aria-controls="crm-sales-filter-form" aria-label={expanded ? 'Thu gọn bộ lọc' : 'Mở bộ lọc'}>{expanded ? 'Thu gọn bộ lọc' : 'Bộ lọc'}</button>
        <button className={cx('ads-fullscreen-button ml-auto max-[700px]:ml-0', btn)} ref={fullscreenButton} type="button" onClick={() => setFullscreen(!fullscreen)} aria-pressed={fullscreen}>{fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</button>
      </div>}
      {!dailyView && <>
      {/* ADR-0149: a Team with a Shopee app gets its Shopee block above the table. */}
      {params.get('team') && <ShopeeReportTable team={teamOf(params.get('team') || '')} from={params.get('from') || ''} to={params.get('to') || ''}/>}
      <div className={cx('crm-sales-result-heading flex items-center justify-between gap-3.5 max-[900px]:flex-wrap max-[900px]:items-start', compact ? 'mb-2' : 'mb-3.5')}><div><h2 className="m-0 text-[15px] leading-[1.4] font-semibold text-ink">{period}</h2><p className="mt-[5px] mb-0 text-[12px] text-ink-3 tabular-nums">{activeTeam?.name ?? 'Tất cả Team trong quyền'} · {rows.length} {(dailyView || group === 'employee_uuid') ? 'nhóm nhân sự' : group === 'date' ? 'ngày' : 'Team'} · Đơn vị: VND</p></div><div className="crm-sales-view-tools flex shrink flex-wrap items-end justify-end gap-3"><label className={lab}>Tổng hợp theo<Select wrapperClassName="w-[130px]" className={ctl} value={group} onChange={e => changeView(e.target.value)}><option value="employee_day">Bảng Ads theo ngày</option><option value="employee_uuid">Nhân sự</option><option value="team_uuid">Team</option><option value="date">Ngày</option></Select></label>{import.meta.env.DEV && <button className={btn} type="button" onClick={toggleSample} aria-pressed={sample}>{sample ? 'Trở về dữ liệu thật' : 'Xem số liệu mẫu'}</button>}{!dailyView && <button className={btn} ref={fullscreenButton} type="button" onClick={() => setFullscreen(!fullscreen)} aria-pressed={fullscreen}>{fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</button>}</div></div>
      </>}
      {dailyView && !onToggleFocus && expanded && filterPanel}
      
      {sample && <p className={cx('crm-sales-sample-note rounded-md bg-info-transparent px-3 py-2 text-[12px] text-info', dailyView ? 'm-0' : 'mb-3')} role="status">Dữ liệu minh họa · {refs.employees.length} nhân sự · Số liệu giả, không lưu vào CRM</p>}
      {!sample && loading && visibleReport && <small className={cx('report-refresh-status rounded-md border border-line bg-surface px-2.5 py-2 text-[12px] text-ink-2 shadow-pop', compact ? 'pointer-events-none absolute right-2 bottom-[34px] z-[15] max-w-[calc(100%-16px)]' : 'mb-2 block')} role="status">Đang cập nhật…</small>}
      {marketView && <MarketReport context={refs} market={params.get('market')!} from={params.get('from') || ''} to={params.get('to') || ''} refresh={0} onTeam={team => apply({ ...draft, market: params.get('market')!, team, employee: '', account: '' })}/>}
      {waitingForTeam && !loading && !error && !visibleReport && <ReportEmpty status icon="people" title="Chọn Team để xem báo cáo"><p>Báo cáo chi phí cần một Team cụ thể để đối chiếu CPQC Facebook với số liệu Sheet.</p></ReportEmpty>}
      {!sample && error && <ReportError onRetry={onRetry} className={visibleReport ? `report-refresh-error ${onToggleFocus ? 'absolute right-2 bottom-[34px] z-[15] max-w-[min(480px,calc(100%-16px))] shadow-pop' : 'my-2'}` : 'my-2'}><p>{visibleReport && 'Chưa cập nhật được. Đang giữ bảng trước đó. '}{error}</p></ReportError>}
      {!sample && loading && !visibleReport ? <ReportSkeleton/> : visibleReport && <>
        {productView && visibleReport.product_costs ? <CRMProductCosts key={search} data={visibleReport.product_costs} density={density}/> : productView && visibleReport.source === 'sheet' ? <ReportEmpty status icon="chart" title="Chưa có chi phí Sheet theo sản phẩm"><p>Bản đã nhập chỉ có ngày, nhân sự và tổng tiền. Cần các dòng ITEM, MARKETER, CPQC và tỷ giá từ bảng chi phí Sheet để hiện bảng chi tiết này.</p><span className="mt-3 flex flex-wrap justify-center gap-2"><Button size="sm" variant="primary" disabled={!params.get('team')} onClick={() => onApply({ ...draft, view: 'product_day', report_source: 'facebook_sheet' })}>Xem chi tiết từ Facebook</Button><Button size="sm" onClick={() => changeView('employee_day')}>Về bảng nhân sự</Button></span></ReportEmpty> : productView && visibleReport.source === 'facebook_sheet' ? (visibleReport.product_costs ? <CRMProductCosts key={search} data={visibleReport.product_costs} density={density}/> : <ReportEmpty status icon="chart" title="Chưa tải được chi tiết sản phẩm."/>) : dailyView ? <StableLedger compact={!!onToggleFocus} side={productView ? undefined : side} sideLabel={sideMonth ? `Tháng ${Number(sideMonth.slice(5))}` : ''} report={visibleReport} context={refs} from={params.get('from') || ''} to={params.get('to') || ''} sample={sample} onEmployee={onEmployee} density={density} sort={sort}/> : <>
        <div className={cx('table-wrap crm-sales-ledger overflow-auto rounded-card border border-line bg-surface shadow-card outline-none [scrollbar-color:var(--color-line-2)_transparent] [scrollbar-width:thin] focus-visible:shadow-ring', fullscreen ? 'h-[calc(100dvh-164px)] min-h-[180px] max-[900px]:h-[calc(100dvh-210px)]' : 'h-[calc(100dvh-250px)] min-h-[280px] max-[900px]:h-[60dvh]')} tabIndex={0} role="region" aria-label="Bảng theo dõi bán hàng, cuộn để xem thêm"><table className="w-full min-w-[740px] table-fixed border-separate border-spacing-0 tabular-nums">
          <caption className="sr-only">Báo cáo {period}. Dòng tổng cộng cho toàn bộ kết quả đã lọc.</caption>
          <colgroup><col className="crm-sales-index-col w-11"/><col className="crm-sales-name-col w-[190px]"/><col/><col/><col/><col/></colgroup>
          <thead><tr><th scope="col" className={cx('crm-sales-index', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 left-0 z-[5] text-left')}>STT</th><th scope="col" className={cx('crm-sales-identity', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 left-11 z-[5] text-left')}>{group === 'employee_uuid' ? 'Nhân sự' : group === 'date' ? 'Ngày' : 'Team'}</th><th scope="col" className={cx('number', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 z-[3] text-right')}>CPQC</th><th scope="col" className={cx('number', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 z-[3] text-right')}>Giá trị đơn</th><th scope="col" className={cx('number', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 z-[3] text-right')}>Số đơn</th><th scope="col" className={cx('number', th, 'sticky top-0 h-16 border-b border-b-line bg-surface-2 font-medium whitespace-normal text-ink-2 z-[3] text-right')}>% CPQC / Giá trị đơn</th></tr></thead>
          <tbody><tr className="crm-sales-total"><th colSpan={2} scope="row" className={cx('crm-sales-total-label', th, 'sticky top-16 z-[2] h-11 bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-surface))] font-semibold text-ink border-b border-line left-0 z-[4] text-left')}>TỔNG CỘNG</th><td className={cx('number', th, 'sticky top-16 z-[2] h-11 bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-surface))] font-semibold text-ink border-b border-line text-right')}>{money(m.ad_cost)}</td><td className={cx('number', th, 'sticky top-16 z-[2] h-11 bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-surface))] font-semibold text-ink border-b border-line text-right')}>{money(m.value)}</td><td className={cx('number', th, 'sticky top-16 z-[2] h-11 bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-surface))] font-semibold text-ink border-b border-line text-right')}>{m.count ?? '—'}</td><td className={cx('number', th, 'sticky top-16 z-[2] h-11 bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-surface))] font-semibold text-ink border-b border-line text-right')}>{salesRatio(m.ad_cost, m.value, ['sheet', 'facebook_sheet'].includes(visibleReport.source || ''))}</td></tr>
            {rows.slice((current - 1) * size, current * size).map((r, index) => <tr key={r.key} className={cx(r.key === 'unassigned' ? 'crm-sales-shared' : '', 'group/row')}><td className={cx('crm-sales-index number', th, cell, 'sticky left-0 z-[1] text-right')}>{(current - 1) * size + index + 1}</td><th scope="row" className={cx('crm-sales-identity', th, cell, 'sticky left-11 z-[1] text-left font-medium')}>{!['sheet', 'facebook_sheet'].includes(visibleReport?.source || '') && !sample && group === 'employee_uuid' && r.key !== 'unassigned' && (context.team_read_access || context.role !== 'ads' || r.key === context.employee_uuid) ? <button className="order-link cursor-pointer text-left text-[12px] whitespace-normal text-ink underline decoration-primary/45 underline-offset-[3px] [overflow-wrap:anywhere] hover:text-primary" onClick={() => onEmployee(r.key)}>{name(r)}</button> : name(r)}{group === 'employee_uuid' && <small className="mt-[3px] block text-[11px] font-normal text-ink-3">{(r as EmployeeMetrics).employee_code || (r.key === 'unassigned' ? 'Đơn chưa phân công / chi phí chung' : 'Mã ERP chưa có dữ liệu')}</small>}</th><td className={cx('number', th, cell, 'text-right')}>{money(r.ad_cost)}</td><td className={cx('number', th, cell, 'text-right')}>{money(r.value)}</td><td className={cx('number', th, cell, 'text-right')}>{r.count ?? '—'}</td><td className={cx('number', th, cell, 'text-right')}>{salesRatio(r.ad_cost, r.value, ['sheet', 'facebook_sheet'].includes(visibleReport.source || ''))}</td></tr>)}
          </tbody></table></div>
        {!rows.length && <ReportEmpty title="Chưa có dữ liệu bán hàng phù hợp"><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></ReportEmpty>}
        <div className="crm-sales-pagination my-3.5 flex flex-wrap items-center justify-between gap-2.5 text-[12px] text-ink-2 tabular-nums"><span>{rows.length ? `${(current - 1) * size + 1}–${Math.min(current * size, rows.length)}` : '0'} trên {rows.length} dòng</span><label className="flex items-center gap-2">Dòng mỗi trang<Select wrapperClassName="w-[65px]" className={cx(ctl, 'h-[34px]')} value={size} onChange={e => { setSize(Number(e.target.value)); setPage(1) }}>{[5, 10, 25, 50, 100].map(n => <option key={n}>{n}</option>)}</Select></label><div className="flex items-center gap-2"><button className={cx(btn, 'h-[34px]')} disabled={current <= 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current} / {pages}</span><button className={cx(btn, 'h-[34px]')} disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau</button></div></div>
        </>}
      </>}
      </div>
    </section>
  </div>
}
