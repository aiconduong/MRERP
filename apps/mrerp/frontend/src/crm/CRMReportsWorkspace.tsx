import { isAdsTitle } from '../components/PlatformIcons'
import { historyBounds, limitHistory } from './history-access'
import { ProductReportWorkspace } from './ProductReportWorkspace'
import { withDefaultCRMTeam } from './team-selection'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { crm, money, type CRMContext, type PerformanceReport, type PerformanceRow, type Report } from './crm-api'
import { ReportFacebookReset } from './ReportFacebookReset'
import { request } from '../api'
import { SelectiveSyncPanel } from './SelectiveSyncPanel'
import { CpqcSettings } from './CpqcSettings'
import { SheetMetricsImport } from './SheetMetricsImport'
import { CRMReports } from './CRMReports'
import { CRMImport } from './CRMImport'
import { PerformanceDrawer } from './PerformanceDrawer'
import { currentMonth, performanceFields } from './performance-utils'
import { salesSearch } from './sales-period'
import './crm-performance.css'
import { Chevron } from './ReportQuickControls'
import { inUnit, teamOf, unitOf } from './team-units'
import { ReportTabPicker, reportTabsPath, type ManualTab } from './ReportTabPicker'
import { NewCodePicker } from './NewCodePicker'
import { ReportView, storeView, storedView, type ReportViewMode } from './report-view'

function reportSearch(search: string, context: CRMContext) {
  const params = new URLSearchParams(salesSearch(search))
  params.delete('webcake_test')
  if (params.get('tab') !== 'performance') { params.delete('account'); if (params.get('view') === 'product_day') params.set('view', 'employee_day') }
  if (params.get('tab') === 'orders') params.set('tab', 'sales')
  if (params.get('tab') !== 'performance') {
    params.set('report_source', 'facebook_sheet')
  }
  withDefaultCRMTeam(params, context)
  return `?${limitHistory(params, context)}`
}

// In-memory only (never browser storage): the last MKT table per filter, shown at
// once when returning to it while the fresh numbers load. Same session context only.
const rememberedSales = new Map<string, { report: Report; context: unknown }>()
function rememberSales(search: string, report: Report, context: unknown) {
  rememberedSales.delete(search); rememberedSales.set(search, { report, context })
  while (rememberedSales.size > 20) rememberedSales.delete(rememberedSales.keys().next().value as string)
}

export function CRMReportsWorkspace({ context }: { context: CRMContext }) {
  const [search, setSearch] = useState(() => reportSearch(window.location.search, context)), [revision, setRevision] = useState(0)
  const [sales, setSales] = useState<Report | null>(null), [performance, setPerformance] = useState<PerformanceReport | null>(null)
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [importing, setImporting] = useState(false)
  const reportLoading = useRef(false)
  reportLoading.current = loading
  const [sheetImport, setSheetImport] = useState(false)
  const [dataOpen, setDataOpen] = useState(false)
  const [compactTools, setCompactTools] = useState<HTMLDivElement | null>(null), [focused, setFocused] = useState(false)
  useEffect(() => { const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) setFocused(false) }; window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape) }, [])
  const [collectionActions, setCollectionActions] = useState<HTMLDivElement | null>(null)
  const [selected, setSelected] = useState<PerformanceRow | null>(null)
  const opener = useRef<HTMLElement | null>(null), focusEmployee = useRef<string | null>(null)
  const loadedScope = useRef<{ search: string; context: CRMContext } | null>(null)
  const params = new URLSearchParams(search), tab = params.get('tab') === 'products' ? 'products' : params.get('tab') === 'performance' ? 'performance' : 'sales'
  const month = params.get('month') || currentMonth()
  // ADR-0092: the selector value may carry an Ads unit (`<team>:FB`); children that write get the Team itself.
  const teamValue = params.get('team') || '', team = teamOf(teamValue), unit = unitOf(context, teamValue)
  // User 01/12/2026: every Team gets a tab per Ads person of its ERP Team (not Leaders), left to right by ERP code
  // (MRE2 before MRE10). Built from the context loaded once with the page: nothing re-asks the server for this list.
  const ercode = (p: { erp_code?: string; code: string }) => (p.erp_code || p.code || '').trim().toUpperCase()
  const natural = (v: string) => v.split(/(\d+)/).map(t => /^\d+$/.test(t) ? t.padStart(12, '0') : t).join('')
  const adsPeople = (context.report_employees ?? context.performance_employees ?? context.employees).filter(p => p.team_uuid === team && inUnit(p, unit) && isAdsTitle(p.job_title) && !['leader', 'manager', 'ceo'].includes(p.rank ?? '')
    // User 01/12/2026: on an FB unit the tabs are the Facebook people only (GG people have the GG unit).
    && (unit !== 'FB' || p.job_title === 'Ads Facebook' || p.job_title === 'Nhân sự chạy Ads'))
    .sort((a, b) => natural(ercode(a)).localeCompare(natural(ercode(b))) || a.uuid.localeCompare(b.uuid))
  const metric = params.get('metric') || 'personal_sales'
  const canWrite = context.role === 'ceo' || context.role === 'leader'
  // ADR-0122 (user 02/12/2026): tabs a Leader/CEO added by hand, kept here after an add or a removal (no reload).
  const [manualByTeam, setManualByTeam] = useState<Record<string, ManualTab[]>>({})
  const autoTabs = new Set(adsPeople.map(p => p.uuid))
  const manualTabs = (manualByTeam[team] ?? (context.report_tabs ?? []).filter(t => t.team_uuid === team)).filter(t => !autoTabs.has(t.uuid))
  const knownPeople = new Set((context.report_employees ?? context.performance_employees ?? context.employees).map(p => p.uuid))
  const openTab = manualTabs.find(t => tab === 'products' && params.get('employee') === t.uuid)
  // User 02/12/2026: person tabs left the bar. Everyone who had a tab is in one menu, and a name in the table opens
  // that person's screen (the same URL the tab used).
  const people = [...adsPeople.map(p => ({ uuid: p.uuid, label: String(('tab_label' in p && p.tab_label) || p.code), title: p.name, manual: null as ManualTab | null })), ...manualTabs.map(t => ({ uuid: t.uuid, label: t.tab_label, title: t.kind === 'code' ? `Tab thêm tay · mã ${t.value}` : `Tab thêm tay · ${t.name}`, manual: t as ManualTab | null }))]
  const employee = tab === 'products' ? params.get('employee') : null, at = people.findIndex(p => p.uuid === employee)
  const personMenu = useRef<HTMLDetailsElement>(null)
  const [view, setView] = useState<ReportViewMode>(storedView)
  function chooseView(next: ReportViewMode) { storeView(next); setView(next) }
  const changed = useCallback(() => {
    const active = document.activeElement as HTMLElement | null
    if (active?.dataset.employee) focusEmployee.current = active.dataset.employee
    setRevision(x => x + 1)
  }, [])
  const [freshness, setFreshness] = useState<{enabled: boolean; mode: string; fetched_at: string | null; published_at?: string | null; data_through: string | null; state: string} | null>(null)
  const [freshnessError, setFreshnessError] = useState(false)
  // Poll metadata only; a publication change triggers a full report refresh.
  useEffect(() => {
    setFreshness(null); setFreshnessError(false)
    if (tab !== 'sales' || !team || new URLSearchParams(search).get('report_source') !== 'facebook_sheet') return
    let active = true, busy = false, version: string | null = null
    const refresh = async () => {
      if (document.hidden || busy) return
      busy = true
      try {
        const data = await request<{version: string; enabled: boolean; mode: string; fetched_at: string | null; published_at?: string | null; data_through: string | null; state: string}>(`/api/v1/crm/reports/freshness/${search}`)
        if (active) {
          setFreshness(data); setFreshnessError(false)
          if (version !== data.version) { const previous = version; version = data.version; if (previous !== null) changed() }
        }
      } catch { if (active) setFreshnessError(true) }
      finally { busy = false }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh) }
  }, [search, tab, team, context, changed])
  const webcakeVersion = sales?.webcake_sales?.version
  useEffect(() => {
    if (tab !== 'sales' || !team || !webcakeVersion) return
    let active = true, busy = false, retryAfter = 0
    const refresh = async () => {
      if (document.hidden || busy || reportLoading.current || Date.now() < retryAfter) return
      busy = true
      try {
        const data = await request<{version: string}>(`/api/v1/crm/reports/webcake-version/${search}`)
        // A failed report keeps its old version. Do not immediately restart the
        // effect and hammer the report endpoint; retry at most once per 30s.
        // Just under one 30 s tick, so the next tick may retry (at most once per tick).
        if (active && data.version !== webcakeVersion) { retryAfter = Date.now() + 25000; changed() }
      } catch { /* Keep displayed data; retry on next tick. */ }
      finally { busy = false }
    }
    void refresh()
    // 30 s (ADR-0081): new orders show within half a minute without competing with report builds.
    const timer = window.setInterval(() => void refresh(), 30000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh) }
  }, [search, tab, team, context, changed, webcakeVersion])
  function closeData() { setDataOpen(false); setSheetImport(false) }
  useEffect(() => { setDataOpen(false); setSheetImport(false) }, [context, team, tab])
  const closeDetail = useCallback(() => { setSelected(null) }, [])
  useEffect(() => {
    if (selected || loading || !performance || !focusEmployee.current) return
    const node = Array.from(document.querySelectorAll<HTMLElement>('.crm-performance-ledger button')).find(n => n.dataset.employee === focusEmployee.current)
    const tick = requestAnimationFrame(() => {
      if (node?.isConnected) { node.focus(); if (document.activeElement === node) focusEmployee.current = null } else if (opener.current?.isConnected) opener.current.focus()
    })
    return () => cancelAnimationFrame(tick)
  }, [selected, loading, performance])
  useEffect(() => { const pop = () => { setSearch(reportSearch(window.location.search, context)); setSheetImport(false); setImporting(false); closeDetail() }; window.addEventListener('popstate', pop); return () => window.removeEventListener('popstate', pop) }, [closeDetail, context])
  useEffect(() => { if (window.location.search !== search) window.history.replaceState(null, '', `/crm/reports${search}`) }, [search])
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setError('')
    // Keep the current table during a same-scope refresh, never across identity/filter changes.
    if (loadedScope.current?.search !== search || loadedScope.current?.context !== context) {
      const known = rememberedSales.get(search)
      setSales(known && known.context === context ? known.report : null)
    }
    setPerformance(null)
    loadedScope.current = { search, context }
    if (tab === 'products') { setLoading(false); return }
    if (tab === 'sales' && import.meta.env.DEV && new URLSearchParams(search).get('sample') === '1') { setLoading(false); return }
    if ((tab === 'performance' || new URLSearchParams(search).get('report_source') === 'facebook_sheet') && !team) { setLoading(false); return }
    setLoading(true)
    const query = tab === 'performance' ? new URLSearchParams({ month, team, metric }).toString() : search.replace(/^\?/, '')
    const url = `/api/v1/crm/reports/?${query}`
    // 23/11: the Facebook/Sheet report may answer at once with this viewer's last table (stale_report).
    // Show it, keep "Đang cập nhật…" on, then replace it with the fresh build.
    const stale = new URLSearchParams(query).get('report_source') === 'facebook_sheet' ? { 'X-Report-Stale': '1' } : undefined
    const promise = tab === 'performance' ? crm.performance(query) : request<Report & { stale_report?: boolean }>(url, { signal: controller.signal, headers: stale }).then(r => {
      if (!r.stale_report) return r
      if (active) setSales(r)
      return request<Report>(url, { signal: controller.signal, headers: { 'X-Report-Fresh': '1' } })
    })
    promise.then(data => { if (active) { if (tab === 'performance') setPerformance(data as PerformanceReport); else { setSales(data as Report); rememberSales(search, data as Report, context) } } }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được báo cáo.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false; controller.abort() }
  }, [search, tab, team, month, metric, revision, context])
  function change(key: string, value: string) {
    const next = new URLSearchParams(search)
    if (value || key === 'team') next.set(key, value); else next.delete(key)
    if (key === 'report_source') { next.delete('sample'); next.delete('source'); next.delete('status'); next.delete('account') }
    if (key === 'team') { next.delete('employee'); next.delete('account') }
    if (key === 'tab') {
      for (const k of ['source', 'status', 'search', 'employee', 'metric', 'month', 'view', 'account']) next.delete(k)
      if (value === 'performance') next.set('month', currentMonth())
    }
    const normalized = reportSearch(next.size ? `?${next}` : '', context)
    window.history.pushState(null, '', `/crm/reports${normalized}`); setSearch(normalized); setImporting(false); closeDetail()
  }
  function employeeHref(id: string) {
    const q = new URLSearchParams(search)
    for (const key of ['source', 'status', 'search', 'metric', 'month', 'view', 'account']) q.delete(key)
    q.set('tab', 'products'); q.set('employee', id)
    return `/crm/reports${reportSearch(`?${q}`, context)}`
  }
  function selectAds(e: MouseEvent<HTMLAnchorElement>, id: string) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault(); const next = employeeHref(id).split('?')[1]
    window.history.pushState(null, '', `/crm/reports?${next}`); setSearch(`?${next}`); closeDetail()
    if (personMenu.current) personMenu.current.open = false
  }
  function tabsChanged(tabs: ManualTab[], opened?: string) {
    setManualByTeam(m => ({ ...m, [team]: tabs }))
    if (opened) { const next = employeeHref(opened).split('?')[1]; window.history.pushState(null, '', `/crm/reports?${next}`); setSearch(`?${next}`); closeDetail() }
  }
  async function dropTab(e: MouseEvent<HTMLButtonElement>, t: ManualTab) {
    e.preventDefault()
    try {
      const r = await request<{ tabs: ManualTab[] }>(`${reportTabsPath}${t.tab_uuid}/`, { method: 'DELETE' })
      setManualByTeam(m => ({ ...m, [team]: r.tabs }))
      if (params.get('employee') === t.uuid) change('tab', 'products')
    } catch { /* the tab stays; nothing else changes */ }
  }
  function switchTab(e: MouseEvent<HTMLAnchorElement>, value: string) { if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); change('tab', value) }
  const openEmployee = useCallback((id: string) => { const q = new URLSearchParams(search); for (const key of ['tab', 'month', 'metric', 'view', 'sample']) q.delete(key); q.set('employee', id); window.location.assign(`/crm/orders?${q}`) }, [search])
  const openKey = people.map(p => p.uuid).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the links only depend on who is listed and the filters
  const linking = useMemo(() => ({ view, openable: new Set(openKey ? openKey.split(',') : []), href: employeeHref, open: selectAds }), [view, openKey, search, context])
  return <ReportView.Provider value={linking}><section className={`crm-report-workspace report-compact ${focused ? 'report-focused' : ''}`} data-tab={tab} data-view={view}>
    <div className="crm-report-topline">
    <nav className="crm-report-tabs" aria-label="Loại báo cáo"><a href="/crm/reports?tab=sales" aria-current={tab === 'sales' ? 'page' : undefined} onClick={e => switchTab(e, 'sales')}>Tổng hợp MKT</a><a href="/crm/reports?tab=products" aria-current={tab === 'products' && !params.get('employee') ? 'page' : undefined} onClick={e => switchTab(e, 'products')}>Tổng hợp sản phẩm</a>{(people.length > 0) && <details className="report-person-menu" ref={personMenu} data-current={at >= 0}><summary aria-label="Chọn nhân sự">{at >= 0 ? people[at].label : 'Nhân sự'}<Chevron/></summary><div className="report-person-list">{people.map(p => <span className={p.manual ? 'report-manual-tab' : undefined} key={p.manual?.tab_uuid ?? p.uuid}><a className="report-ads-tab" title={p.title} href={employeeHref(p.uuid)} aria-current={employee === p.uuid ? 'page' : undefined} onClick={e => selectAds(e, p.uuid)}>{p.manual && <i aria-hidden="true"/>}{p.label}</a>{p.manual && canWrite && <button type="button" className="rtp-x" aria-label={`Bỏ tab ${p.label}`} onClick={e => void dropTab(e, p.manual!)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>}</span>)}</div></details>}{at >= 0 && people.length > 1 && <><a className="report-step" aria-label="Nhân sự trước" title={people[(at + people.length - 1) % people.length].label} href={employeeHref(people[(at + people.length - 1) % people.length].uuid)} onClick={e => selectAds(e, people[(at + people.length - 1) % people.length].uuid)}>‹</a><a className="report-step" aria-label="Nhân sự sau" title={people[(at + 1) % people.length].label} href={employeeHref(people[(at + 1) % people.length].uuid)} onClick={e => selectAds(e, people[(at + 1) % people.length].uuid)}>›</a></>}{canWrite && team && <ReportTabPicker team={team} onChanged={tabsChanged}/>}</nav>
    {tab !== 'performance' && <span className="report-view-toggle" role="group" aria-label="Kiểu xem"><button type="button" aria-pressed={view === 'old'} title="Bảng theo từng ngày như trước" onClick={() => chooseView('old')}>Cũ</button><button type="button" aria-pressed={view === 'new'} title="Bảng gọn: tình trạng nhân sự, tuần, biểu đồ ngày" onClick={() => chooseView('new')}>Mới</button></span>}
    <div className="report-quick-controls" ref={setCompactTools}/>
    {tab === 'sales' && <details className="report-sync-menu"><summary>Đồng bộ<Chevron/></summary><div className="report-sync-content">
      <div className="report-tools-bar"><div className="sheet-source-tools">
        <span className="crm-sales-source">Nguồn báo cáo: API trực tiếp</span>
        {params.get('report_source') === 'facebook_sheet' && context.role !== 'accountant' && <div className="report-collection-actions" ref={setCollectionActions}/>}
        {!canWrite && <><button onClick={changed} disabled={loading || (params.get('report_source') === 'facebook_sheet' && !team)} aria-label="Làm mới" aria-busy={loading}>{loading ? 'Đang làm mới…' : 'Làm mới'}</button>
        <button aria-expanded={dataOpen} aria-controls="report-data-panel" onClick={() => dataOpen ? closeData() : setDataOpen(true)}>Dữ liệu</button></>}
      </div></div>
        {freshness && <p className="crm-sales-source" role="status" title="Thời điểm hoàn tất lượt đồng bộ Facebook gần nhất của Team, theo giờ Việt Nam. Không xác nhận mọi tài khoản trong kỳ đều đã cập nhật mới; xem Chi tiết đồng bộ để kiểm tra.">{freshness.enabled ? freshness.mode === 'selective' ? 'Tự động 03 · 07:30 · 08 · 09 · 10 · 11 · 13:30 · 14 · 15 · 16 · 17 · 20 · 23:50' : freshness.mode === 'interval' ? 'Tự động 30 phút' : 'Tự động hằng ngày' : 'Tự động đang tắt'} · Lượt hoàn tất gần nhất: {freshness.published_at ? new Date(freshness.published_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa có'} · Có dữ liệu đến: {freshness.data_through || '—'}{freshness.state === 'error' ? ' · Lịch gặp lỗi — mở Chi tiết đồng bộ' : freshness.state === 'paused' ? ' · Đã tạm dừng' : freshness.state === 'blocked' ? ' · Nguồn bị chặn' : freshness.state === 'collecting' ? ' · Đang lấy dữ liệu' : freshness.state === 'partial' ? ' · Còn tài khoản chưa cập nhật' : ''}</p>}
      {canWrite && params.get('report_source') === 'facebook_sheet' && <SelectiveSyncPanel key={team} team={team} from={params.get('from') || ''} to={params.get('to') || ''} actionsTarget={collectionActions} onRefresh={changed} loading={loading} onData={() => setDataOpen(true)}/>}
      {freshnessError && <p className="crm-sales-source" role="status">Chưa kiểm tra được cập nhật · Sẽ tự thử lại</p>}
      <section id="report-data-panel" className="report-data-panel" hidden={!dataOpen} aria-label="Dữ liệu báo cáo" onKeyDown={e => { if (e.key === 'Escape') closeData() }}>
      {dataOpen && <><header><strong>Dữ liệu</strong><button onClick={closeData}>Đóng</button></header>
          <div className="report-data-actions">{['ceo', 'accountant'].includes(context.role) && <button onClick={() => setSheetImport(!sheetImport)} aria-expanded={sheetImport}>Nhập số liệu Sheet</button>}
          {params.get('report_source') === 'facebook_sheet' && context.role === 'ceo' && unit !== 'GG' && <CpqcSettings key={`${team}/${params.get('from')}/${params.get('to')}`} team={team} from={params.get('from') || ''} to={params.get('to') || ''} onSaved={changed}/>}</div>
        </>}
        {params.get('report_source') === 'facebook_sheet' && !canWrite && context.role === 'ads' && <ReportFacebookReset key={`${team}/${params.get('from')}/${params.get('to')}`} open={dataOpen} team={team} from={params.get('from') || ''} to={params.get('to') || ''} onComplete={changed} actionsTarget={collectionActions} onOpen={() => setDataOpen(true)}/>}

        {dataOpen && params.get('report_source') === 'sheet' && <p>Chi phí, số đơn và doanh số từ Sheet đã xác nhận.</p>}
        {dataOpen && sheetImport && <SheetMetricsImport context={context} onClose={() => setSheetImport(false)} onPublished={(team, from, to) => { const q = new URLSearchParams({ tab: 'sales', report_source: 'sheet', team, from, to }); window.history.pushState(null, '', `/crm/reports?${q}`); setSearch(`?${q}`); closeData(); changed() }}/>}
      </section>
    </div></details>}
    </div>
    {openTab?.kind === 'code' && !knownPeople.has(openTab.uuid) && <p className="report-code-note" role="note"><i aria-hidden="true"/><b>{openTab.value}</b><span>tab thêm tay · mã chưa gắn hồ sơ ERP · số liệu theo mã trên đơn</span>{canWrite && <NewCodePicker team={team} code={openTab.value}/>}</p>}
    {tab === 'products' ? <ProductReportWorkspace inlineNavigation compactTools={compactTools} focused={focused} onToggleFocus={() => setFocused(v => !v)} context={context} search={search} onChange={q => { window.history.pushState(null, '', `/crm/reports?${q}`); setSearch(`?${q}`) }}/> : tab === 'performance' ? <>
      <div className="crm-performance-heading"><div><h2>Hiệu suất của Team</h2><p>Tổng kết tháng do Leader/CEO xác nhận.</p></div><div className="report-tools-bar"><button onClick={changed} disabled={loading || !team} aria-label="Làm mới" aria-busy={loading}>{loading ? 'Đang làm mới…' : 'Làm mới'}</button>{canWrite && <button className="crm-primary" onClick={() => setImporting(true)}>Nhập tổng kết Excel</button>}</div></div>
      <section className="filters" aria-label="Bộ lọc hiệu suất"><label>Tháng hiệu suất<input type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={month} onChange={e => change('month', e.target.value)}/></label><label>Team xếp hạng<select value={team} onChange={e => change('team', e.target.value)} disabled={context.teams.length <= 1}><option value="">Chọn một Team</option>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label><label>Xếp hạng theo<select value={metric} onChange={e => change('metric', e.target.value)}><option value="personal_sales">Doanh số cá nhân</option><option value="clearance_sales">Doanh số xả tồn</option><option value="clearance_profit">Lợi nhuận gộp xả tồn</option><option value="completion">% hoàn thành xả tồn</option></select></label></section>
      {importing && <CRMImport kind="performance" onClose={() => setImporting(false)} onCommitted={changed}/>}
    </> : <CRMReports compactTools={compactTools} focused={focused} onToggleFocus={() => setFocused(v => !v)} report={sales} context={context} search={search} loading={loading} error={error} onRetry={changed} onEmployee={openEmployee} onApply={values => {
      const next = new URLSearchParams({ tab: 'sales', report_source: 'facebook_sheet' })
      // An explicit empty Team ("Tất cả Team" of a market, ADR-0087) must not fall back to the default Team.
      for (const [key, value] of Object.entries(values)) if (value || (key === 'team' && values.market)) next.set(key, value)
      const normalized = reportSearch(`?${next}`, context)
      window.history.pushState(null, '', `/crm/reports${normalized}`); setSearch(normalized)
    }}/>}
    {tab === 'performance' && error && <div className="crm-error" role="alert"><p>{error}</p><button onClick={changed}>Thử lại</button></div>}
    {tab === 'performance' && loading && <div className="empty" role="status">Đang tải báo cáo…</div>}
    {!loading && !error && tab === 'performance' && !team && <div className="empty"><h3>Chọn Team để xem hiệu suất</h3><p>Mỗi Team có sản phẩm và bảng xếp hạng riêng.</p></div>}
    {!loading && !error && tab === 'performance' && performance && <>
      <div className="ledger-summary"><strong>{performance.results.length} nhân sự</strong><span>{performance.results.filter(r => r.confirmed).length} đã có tổng kết · {performance.results.filter(r => !r.confirmed).length} chưa có tổng kết</span></div>
      {performance.results.length ? <div className="table-wrap crm-performance-ledger" tabIndex={0} role="region" aria-label="Bảng xếp hạng hiệu suất Team"><table><thead><tr><th>Hạng</th><th>Nhân sự</th>{performanceFields.map(([key, label]) => <th key={key} className="number">{label}</th>)}<th className="number">Hoàn thành xả tồn</th><th>Trạng thái</th></tr></thead><tbody>{performance.results.map(row => <tr key={row.employee_uuid} className={row.employee_uuid === context.employee_uuid ? 'crm-own-performance' : ''}><td className="number">{row.rank ?? '—'}</td><td><button className="order-link" data-employee={row.employee_uuid} aria-label={`Xem hiệu suất ${row.employee_name} · ${row.employee_code}`} onClick={e => { opener.current = e.currentTarget; focusEmployee.current = row.employee_uuid; setSelected(row) }}>{row.employee_name}</button><small>{row.employee_code}{row.employee_uuid === context.employee_uuid ? ' · Bạn' : ''}</small></td>{performanceFields.map(([key]) => <td key={key} className={`number ${key === 'clearance_profit' && row[key]?.startsWith('-') ? 'crm-negative' : ''}`}>{money(row[key])}</td>)}<td className="number">{row.completion == null ? 'Chưa áp dụng' : `${row.completion}%`}</td><td><span className={`badge ${row.confirmed ? 'good' : ''}`}>{row.confirmed ? 'Đã xác nhận' : 'Chưa có tổng kết'}</span></td></tr>)}</tbody></table></div> : <div className="empty"><h3>Team chưa có nhân sự hoặc tổng kết</h3><p>Kiểm tra cơ cấu nhân sự trong MRERP.</p></div>}
      <p className="muted">Đồng điểm cùng thứ hạng. Thiếu chỉ số không xếp hạng. Mục tiêu là số Leader đặt; không tự tính 5%.</p>
      <details className="crm-computed"><summary>Số CRM tự tính · Tham khảo riêng</summary><p>{performance.definitions}</p><div className="table-wrap" tabIndex={0}><table><thead><tr><th>Nhân sự</th><th className="number">Số đơn</th><th className="number">Giá trị đơn</th><th className="number">Giá trị đã giao</th><th className="number">Chi phí Ads</th></tr></thead><tbody>{performance.results.map(r => <tr key={r.employee_uuid}><td>{r.employee_name}</td><td className="number">{r.computed.count}</td><td className="number">{money(r.computed.value)}</td><td className="number">{money(r.computed.delivered_value)}</td><td className="number">{money(r.computed.ad_cost)}</td></tr>)}{performance.unassigned && <tr><td>Đơn chưa phân công / Chi phí chung Team</td><td className="number">{performance.unassigned.count}</td><td className="number">{money(performance.unassigned.value)}</td><td className="number">{money(performance.unassigned.delivered_value)}</td><td className="number">{money(performance.unassigned.ad_cost)}</td></tr>}</tbody><tfoot><tr><th>Tổng Team</th><td className="number">{performance.computed_totals.count}</td><td className="number">{money(performance.computed_totals.value)}</td><td className="number">{money(performance.computed_totals.delivered_value)}</td><td className="number">{money(performance.computed_totals.ad_cost)}</td></tr></tfoot></table></div></details>
    </>}
    {selected && <PerformanceDrawer row={selected} context={context} month={month} team={team} onClose={closeDetail} onSaved={changed}/>}
  </section></ReportView.Provider>
}
