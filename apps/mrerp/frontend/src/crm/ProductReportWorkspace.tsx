import { historyBounds } from './history-access'
import { createPortal } from 'react-dom'
import { ReportFocus, ReportPeriod, ReportTeam, Chevron } from './ReportQuickControls'
import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { ReportLedger } from './ReportOverview'
import { type CRMContext, type Report, sheetMoney } from './crm-api'
import { type CpqcCell } from './CpqcTrace'
import { monthPeriod } from './sales-period'
import { Select } from '../ui/kit'
import { OrderOverlay } from './OrderOverlay'
import { UnknownProductDetail } from './UnknownProductDetail'
import './product-report.css'
import { ReportEmpty, ReportSkeleton, kit } from './report-ui'
import { cx } from '../ui/tw'

type ProductReport = Report & { ads: { uuid: string; code: string; name: string }[]; team_metrics: Report['metrics']; selected_employee: string; team_uuid: string }
type SourceRow = { date: string; name?: string; employee_uuid?: string; employee_code?: string; account_id?: string; campaign_id?: string; spend?: string; currency?: string; rate?: string; amount?: string; value?: string; count?: number; version?: string; published_at?: string }
type Sources = { rows: SourceRow[]; count: number; unassigned_ad_cost?: string | null }
type Publication = { version: string; published_at?: string | null }
const base = '/api/v1/crm/reports/products/'
const StableLedger = ReportLedger
type Loaded = { report: ProductReport; query: string; scope: string; context: CRMContext; revision?: number }
// In-memory only (never browser storage): show the last table of a scope at
// once on return, then refresh it. Reused only for the same session context.
const remembered = new Map<string, Loaded>()
// Same, per tab (team total and each Ads tab): a tab already seen or prefetched
// shows at once while its fresh numbers load in the background.
const rememberedTabs = new Map<string, Loaded>()
function remember(entry: Loaded) {
  remembered.delete(entry.scope); remembered.set(entry.scope, entry)
  while (remembered.size > 6) remembered.delete(remembered.keys().next().value as string)
  rememberTab(entry)
}
function rememberTab(entry: Loaded) {
  rememberedTabs.delete(entry.query); rememberedTabs.set(entry.query, entry)
  while (rememberedTabs.size > 40) rememberedTabs.delete(rememberedTabs.keys().next().value as string)
}
const PREFETCH_GAP_MS = 300

export function ProductReportWorkspace({ context, search, onChange, compactTools, focused = false, onToggleFocus, inlineNavigation = false }: { inlineNavigation?: boolean; context: CRMContext; search: string; onChange: (q: URLSearchParams) => void; compactTools?: HTMLDivElement | null; focused?: boolean; onToggleFocus?: () => void }) {
  const q = new URLSearchParams(search), team = q.get('team') || '', from = q.get('from') || '', to = q.get('to') || '', employee = q.get('employee') || ''
  const [current, setLoaded] = useState<Loaded | null>(() => remembered.get(`${team}/${from}/${to}`) ?? null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0)
  const [cost, setCost] = useState<CpqcCell | null>(null), [fullscreen, setFullscreen] = useState(false)
  const [publication, setPublication] = useState<{ scope: string; at: string | null; failed: boolean } | null>(null)
  const holder = useRef<HTMLElement>(null), adsTabs = useRef<HTMLElement>(null)
  const scope = `${team}/${from}/${to}`
  const query = new URLSearchParams({ team, from, to, employee, tab: 'products', report_source: 'facebook_sheet' }).toString()
  const exact = rememberedTabs.get(query)
  const loaded = (exact?.context === context ? exact : null) ?? (current?.scope === scope ? current : remembered.get(scope) ?? current)
  const report = loaded?.scope === scope && loaded.context === context ? loaded.report : null
  const switching = !!report && loaded?.query !== query
  const displayedEmployee = report?.selected_employee || ''
  const hasReport = !!report
  const loading = useRef(false)
  loading.current = busy || switching
  const pendingPublication = useRef(false)
  const metadataScope = useRef<{ query: string; context: CRMContext; stamps: Map<string, string> } | null>(null)
  const selectionPending = useRef(false)
  selectionPending.current = switching
  const publicationQuery = new URLSearchParams({ team, from, to, tab: 'products', report_source: 'facebook_sheet' }).toString()
  useEffect(() => {
    let live = true; let retry: number | undefined; const controller = new AbortController(); setError('')
    if (!team) { setBusy(false); return }
    loading.current = true; setBusy(true)
    const show = (r: ProductReport) => { const entry = { report:r, query, scope, context, revision }; remember(entry); setLoaded(entry) }
    // A stale_report is this viewer's last table: show it now, then wait for the fresh build.
    request<ProductReport & { stale_report?: boolean }>(`${base}?${query}`, { signal: controller.signal }).then(r => {
      if (!live) return
      if (!r.stale_report) return show(r)
      show(r)
      return request<ProductReport>(`${base}?${query}`, { signal: controller.signal, headers: { 'X-Report-Fresh': '1' } }).then(fresh => { if (live) show(fresh) })
    }).catch(e => {
      if (live && e.name !== 'AbortError') {
        setError(e.message)
        if (!e.status || e.status >= 500) retry = window.setTimeout(() => { if (live) setRevision(r => r + 1) }, 30000)
      }
    }).finally(() => { if (live) setBusy(false) })
    return () => { live = false; controller.abort(); clearTimeout(retry) }
  }, [query, scope, revision, context, team])
  useEffect(() => {
    if (!busy && pendingPublication.current) { pendingPublication.current = false; setRevision(r => r + 1) }
  }, [busy])
  // Prefetch the other tabs one at a time once the page is idle, so clicking a
  // tab shows its table at once. Stops on any click, scope change or hidden page.
  const adsKey = report?.ads.map(a => a.uuid).join(',') ?? ''
  useEffect(() => {
    if (!team || !hasReport || busy || switching) return
    let live = true; const controller = new AbortController()
    const tabs = ['', ...adsKey.split(',').filter(Boolean)]
    void (async () => {
      for (const person of tabs) {
        const next = new URLSearchParams({ team, from, to, employee: person, tab: 'products', report_source: 'facebook_sheet' }).toString()
        const known = rememberedTabs.get(next)
        if (next === query || (known && known.context === context && known.revision === revision)) continue
        await new Promise(resolve => window.setTimeout(resolve, PREFETCH_GAP_MS))
        if (!live || document.hidden) return
        try {
          // The marker only labels background reads for tests/logs; the server treats them like any read.
          const marker = { 'X-Report-Prefetch': '1' }
          let r = await request<ProductReport & { stale_report?: boolean }>(`${base}?${next}`, { signal: controller.signal, headers: marker })
          if (r.stale_report) r = await request<ProductReport>(`${base}?${next}`, { signal: controller.signal, headers: { ...marker, 'X-Report-Fresh': '1' } })
          if (!live) return
          rememberTab({ report: r, query: next, scope, context, revision })
        } catch { return }
      }
    })()
    return () => { live = false; controller.abort() }
  }, [team, from, to, scope, query, context, revision, hasReport, busy, switching, adsKey])
  useEffect(() => {
    if (!team || !hasReport) return
    let live = true
    if (metadataScope.current?.query !== publicationQuery || metadataScope.current?.context !== context) {
      metadataScope.current = { query: publicationQuery, context, stamps: new Map() }
      pendingPublication.current = false
    }
    const stamps = metadataScope.current.stamps, running = new Set<string>()
    async function poll(path: string, force = false) {
      if (document.hidden || (!force && loading.current) || running.has(path)) return
      running.add(path)
      try {
        const next = await request<Publication>(`/api/v1/crm/reports/${path}/?${publicationQuery}`)
        if (live) {
          if (path === 'freshness') setPublication({ scope: publicationQuery, at: next.published_at || null, failed: false })
          const previous = stamps.get(path); stamps.set(path, next.version)
          if (previous && previous !== next.version) {
            if (loading.current) pendingPublication.current = true
            else setRevision(r => r + 1)
          }
        }
      } catch { if (live && path === 'freshness') setPublication({ scope: publicationQuery, at: null, failed: true }) }
      finally { running.delete(path) }
    }
    const refresh = () => { void poll('freshness', true); void poll('webcake-version', true) }
    refresh()
    const publications = window.setInterval(() => void poll('freshness'), 30000)
    // 30 s (ADR-0081): new orders show within half a minute without competing with report builds.
    const orders = window.setInterval(() => void poll('webcake-version'), 30000)
    window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh)
    return () => { live = false; clearInterval(publications); clearInterval(orders); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [publicationQuery, context, team, hasReport, revision])
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false) }
    window.addEventListener('keydown', onKey); holder.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])
  function change(key: string, value: string) {
    if (key === 'employee' && value === employee) return
    const next = new URLSearchParams(search); next.set('tab', 'products'); next.delete('account'); next.delete('view')
    if (key === 'month') { const p = monthPeriod(value); next.set('from', p.from); next.set('to', p.to) }
    else if (value || key === 'team') next.set(key, value); else next.delete(key)
    if (key === 'team') next.delete('employee')
    setCost(null); onChange(next)
  }
  // "Chưa xác định sản phẩm": open the reconciliation breakdown (other product rows keep their cell links).
  const [unknownOpen, setUnknownOpen] = useState(false)
  const openUnknown = useCallback((key: string) => { if (key.endsWith('/unknown')) setUnknownOpen(true) }, [])
  const orders = useCallback((cell: CpqcCell) => {
    if (selectionPending.current) return
    const next = new URLSearchParams({ team, from: cell.date || from, to: cell.date || to, employee: displayedEmployee, report_product: cell.employee, trace: 'orders', return_to: location.pathname + location.search })
    window.location.assign(`/crm/orders?${next}`)
  }, [team, from, to, displayedEmployee])
  const sync = publication?.scope === publicationQuery ? publication : null
  const syncedAt = sync?.at ? new Date(sync.at) : null
  const validTime = syncedAt && !Number.isNaN(syncedAt.getTime()) ? syncedAt : null
  const reloadControl = <div className="report-refresh-group"><button className="report-refresh" onClick={() => setRevision(r => r + 1)} disabled={busy || !team}>{busy ? 'Đang tải…' : 'Tải lại bảng'}</button>{team && <small className="report-sync-stamp" role="status" title={validTime ? `Facebook đồng bộ thành công gần nhất của Team: ${validTime.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} (giờ Việt Nam). Mốc này không xác nhận toàn bộ kỳ đã đủ dữ liệu.` : undefined}>Facebook: {sync?.failed ? 'chưa kiểm tra được' : !sync ? 'đang kiểm tra…' : validTime ? <time dateTime={validTime.toISOString()}>{validTime.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })} · {validTime.toLocaleDateString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' })}</time> : 'chưa có lần thành công'}</small>}</div>
  const compact = Boolean(onToggleFocus)
  const btn = 'inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-line-2 bg-surface px-3 text-[12px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
  const ctl = 'h-9 min-w-0 rounded-md border border-line-2 bg-surface px-2 text-[13px] text-ink shadow-xs outline-none focus:border-primary focus:shadow-ring'
  const scroller = 'grid h-[26px] flex-none cursor-pointer place-items-center rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink [&_svg]:size-3.5'
  return <section {...kit} ref={holder} tabIndex={-1} className={cx(`product-report-workspace crm-sales-grouped ${fullscreen ? 'product-report-fullscreen' : ''}`, 'tw relative min-w-0 outline-none', compact && 'flex min-h-0 flex-1 flex-col', fullscreen && 'fixed inset-0 z-[100] overflow-auto bg-canvas p-4 max-[640px]:p-2')} aria-label="Tổng hợp sản phẩm">
    {onToggleFocus ? compactTools && createPortal(<><ReportTeam context={context} team={team} onChange={value => change('team', value)}/><ReportPeriod min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} month={from.slice(0, 7)} onChange={value => change('month', value)}/>{reloadControl}<ReportFocus focused={focused} onClick={onToggleFocus}/></>, compactTools) : <>
    <div className="product-report-tools flex flex-wrap items-end gap-3 py-3 max-[640px]:gap-2">
      <label className="grid gap-[5px] text-[12px] font-medium text-ink-2 max-[640px]:min-w-[130px] max-[640px]:flex-1">Tháng<input className={ctl} type="month" min={historyBounds(context).min?.slice(0, 7)} max={historyBounds(context).max?.slice(0, 7)} value={from.slice(0, 7)} onChange={e => { if (e.target.value) change('month', e.target.value) }}/></label>
      <label className="grid gap-[5px] text-[12px] font-medium text-ink-2 max-[640px]:min-w-[130px] max-[640px]:flex-1">Team<Select wrapperClassName="w-full" className="h-9 rounded-md px-2 text-[13px]!" value={team} onChange={e => change('team', e.target.value)}><option value="">Chọn Team</option>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label>
      {reloadControl}
      <button className={cx('product-report-expand ml-auto max-[640px]:ml-0', btn)} onClick={() => setFullscreen(v => !v)}>{fullscreen ? 'Thu gọn' : 'Toàn màn hình'}</button>
    </div>
    </>}
    {report && <>
      {!inlineNavigation && <div className={cx('product-employee-strip flex flex-none items-center gap-[5px]', compact && 'h-[34px] border-t border-line')}><span className={cx("product-employee-label flex-none text-[10px] text-ink-3", compact && "max-[700px]:hidden")}>Nhân sự</span><button className={cx('product-employee-scroll', scroller)} aria-label="Cuộn nhân sự sang trái" onClick={() => adsTabs.current?.scrollBy({ left: -260, behavior: 'smooth' })}><Chevron left/></button><nav ref={adsTabs} className="product-ads-tabs flex min-w-0 flex-1 gap-[3px] overflow-x-auto [scrollbar-width:none] [&>button]:h-[26px] [&>button]:flex-none [&>button]:cursor-pointer [&>button]:rounded-[3px] [&>button]:border [&>button]:border-transparent [&>button]:px-2.5 max-[700px]:[&>button]:px-2 [&>button]:text-[11px] [&>button]:whitespace-nowrap [&>button]:text-ink-2 [&>button:hover]:bg-surface-2 [&>button[aria-pressed=true]]:border-primary/35 [&>button[aria-pressed=true]]:bg-primary-transparent [&>button[aria-pressed=true]]:font-semibold [&>button[aria-pressed=true]]:text-primary [&>button[aria-busy=true]]:border-dotted [&>button[aria-busy=true]]:border-primary" aria-label="Mã Ads"><button aria-pressed={!displayedEmployee} aria-busy={switching && busy && !employee} onClick={() => change('employee', '')}>Tất cả</button>{report.ads.map(a => <button key={a.uuid} title={a.name} aria-pressed={displayedEmployee === a.uuid} aria-busy={switching && busy && employee === a.uuid} onClick={() => change('employee', a.uuid)}>{a.code}</button>)}</nav><button className={cx('product-employee-scroll', scroller)} aria-label="Cuộn nhân sự sang phải" onClick={() => adsTabs.current?.scrollBy({ left: 260, behavior: 'smooth' })}><Chevron right/></button></div>}
    </>}
    {busy && report && <small className={cx('report-refresh-status rounded-md border border-line bg-surface px-2.5 py-2 text-[12px] text-ink-2 shadow-pop', compact ? 'pointer-events-none absolute right-2 bottom-[34px] z-[15] max-w-[calc(100%-16px)]' : 'mb-2 block')} role="status">{switching ? `Đang tải ${report.ads.find(a => a.uuid === employee)?.code || 'Tất cả'}…` : 'Đang cập nhật…'}</small>}
    {error && <div className={cx(`crm-error${report ? ' report-refresh-error product-report-refresh-error' : ''}`, 'flex flex-none items-center gap-2.5 rounded-md border border-danger/30 bg-danger-transparent px-2.5 py-2 text-[12px] text-danger', report && compact ? 'absolute right-2 bottom-[34px] z-[15] max-w-[min(440px,calc(100%-16px))] shadow-pop' : 'my-2')} role="alert"><span>{report && <>Chưa cập nhật được, đang giữ bảng trước đó. </>}{error}</span><button className={cx(btn, 'h-7 flex-none')} onClick={() => setRevision(r => r + 1)}>Thử lại</button></div>}
    {!team && <ReportEmpty status icon="people" title="Chọn Team để xem sản phẩm"/>}
    {busy && !report && <ReportSkeleton/>}
    {report && <div className={cx('product-report-data min-w-0 transition-opacity', compact && 'flex min-h-0 flex-1 flex-col', switching && 'opacity-60')} aria-busy={switching && busy} data-pending={switching} inert={switching || undefined}><StableLedger compact={!!onToggleFocus} key={scope} report={report} context={context} from={from} to={to} sample={false} onEmployee={openUnknown} density="compact" groupLabel="Sản phẩm" onOrders={orders} onCost={setCost}/></div>}
    {cost && <ProductCostSources cell={cost} query={loaded?.query || query} from={from} to={to} onClose={() => setCost(null)}/>}
    {unknownOpen && <UnknownProductDetail query={loaded?.query || query} onClose={() => setUnknownOpen(false)} onAssigned={() => setRevision(r => r + 1)}/>}
  </section>
}


const srcTh = 'sticky top-0 z-[1] border-0 border-r border-b border-solid border-line bg-surface-2 px-2.5 py-2 text-left text-[11px] font-medium whitespace-nowrap text-ink-2 last:border-r-0'
const srcTd = 'border-0 border-r border-b border-solid border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink last:border-r-0 group-hover/row:bg-surface-2'
const srcNum = 'text-right whitespace-nowrap tabular-nums'
const srcTable = 'table-wrap max-h-[60dvh] overflow-auto rounded-lg border border-line bg-surface [scrollbar-width:thin]'
const srcBtn = 'inline-flex h-8 cursor-pointer items-center rounded-md border border-line-2 bg-surface px-3 text-[12px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
function ProductCostSources({ cell, query, from, to, onClose }: { cell: CpqcCell; query: string; from: string; to: string; onClose: () => void }) {
  const [page, setPage] = useState(1), [data, setData] = useState<Sources | null>(null), [error, setError] = useState('')
  useEffect(() => {
    let live = true; setData(null); setError('')
    const q = new URLSearchParams(query); q.set('report_product', cell.employee); q.set('from', cell.date || from); q.set('to', cell.date || to); q.set('page', String(page))
    request<Sources>(`${base}sources/?${q}`).then(r => { if (live) setData(r) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [cell, query, from, to, page])
  return <OrderOverlay title={`CPQC · ${cell.label}`} onClose={onClose} wide kit>
    <div className="grid gap-3 p-5 max-sm:p-3">
    {error && <p className="rounded-md border border-danger/30 bg-danger-transparent px-3 py-2 text-[13px] text-danger" role="alert">{error}</p>}{!error && !data && <ReportSkeleton label="Đang tải…" rows={4}/>}
    {data && <><div className={srcTable}><table className="w-full min-w-[640px] border-separate border-spacing-0 tabular-nums"><thead><tr><th className={srcTh}>Ngày</th><th className={srcTh}>Campaign</th><th className={srcTh}>Tài khoản</th><th className={cx(srcTh, 'text-right')}>Chi phí nguồn</th><th className={cx(srcTh, 'text-right')}>CPQC VND</th></tr></thead><tbody>{data.rows.map((r,i) => <tr className="group/row" key={i}><td className={cx(srcTd, 'whitespace-nowrap tabular-nums')}>{r.date}</td><td className={cx(srcTd, '[overflow-wrap:anywhere]')}>{r.name}</td><td className={cx(srcTd, 'tabular-nums')}>{r.account_id}</td><td className={cx(srcTd, srcNum)}>{r.spend} {r.currency}</td><td className={cx(srcTd, srcNum, 'font-medium')}>{sheetMoney(r.amount)}</td></tr>)}</tbody></table></div>
      {data.unassigned_ad_cost && Number(data.unassigned_ad_cost) !== 0 && <p className="text-[12px] text-ink-2 tabular-nums">Chi phí chưa phân bổ: {sheetMoney(data.unassigned_ad_cost)}</p>}
      {!data.count && <p className="py-4 text-center text-[13px] text-ink-3">Chưa có campaign trong phạm vi này.</p>}<div className="product-report-tools flex items-center justify-end gap-2 text-[12px] text-ink-2 tabular-nums"><button className={srcBtn} disabled={page === 1} onClick={() => setPage(p => p - 1)}>Trước</button><span>{page}/{Math.max(1, Math.ceil(data.count / 50))}</span><button className={srcBtn} disabled={page * 50 >= data.count} onClick={() => setPage(p => p + 1)}>Sau</button></div></>}
    </div>
  </OrderOverlay>
}

export function ProductHistoryNotice({ query }: { query: string }) {
  const [data, setData] = useState<Sources | null>(null), [page, setPage] = useState(1), [error, setError] = useState('')
  useEffect(() => { setPage(1) }, [query])
  useEffect(() => {
    let live = true; setData(null); setError(''); const q = new URLSearchParams(query); q.set('kind', 'history'); q.set('page', String(page))
    request<Sources>(`${base}sources/?${q}`).then(r => { if (live) setData(r) }).catch(e => { if (live) setError(e.message) }); return () => { live = false }
  }, [query, page])
  return <>{error && <p {...kit} className="tw my-2 rounded-md border border-danger/30 bg-danger-transparent px-3 py-2 text-[13px] text-danger" role="alert">{error}</p>}{data && data.count > 0 && <details {...kit} className="product-history tw my-3 grid gap-2 rounded-card border border-line bg-surface p-3 shadow-card"><summary className="cursor-pointer text-[13px] font-medium text-ink">Số tổng lịch sử · {data.count} dòng chưa có chi tiết đơn</summary><div className={cx(srcTable, 'mt-2')}><table className="w-full min-w-[560px] border-separate border-spacing-0 tabular-nums"><thead><tr><th className={srcTh}>Ngày</th><th className={srcTh}>Ads</th><th className={cx(srcTh, 'text-right')}>Số đơn</th><th className={cx(srcTh, 'text-right')}>Doanh số VND</th><th className={srcTh}>Lần công bố</th></tr></thead><tbody>{data.rows.map((r,i) => <tr className="group/row" key={i}><td className={cx(srcTd, 'whitespace-nowrap')}>{r.date}</td><td className={srcTd}>{r.employee_code}</td><td className={cx(srcTd, srcNum)}>{r.count ?? '—'}</td><td className={cx(srcTd, srcNum)}>{sheetMoney(r.value)}</td><td className={cx(srcTd, 'whitespace-nowrap')}>{r.published_at ? new Date(r.published_at).toLocaleString('vi-VN') : '—'}</td></tr>)}</tbody></table></div><div className="mt-2 flex items-center justify-end gap-2 text-[12px] text-ink-2 tabular-nums"><button className={srcBtn} disabled={page === 1} onClick={() => setPage(p => p - 1)}>Trước</button><span>{page}/{Math.ceil(data.count/50)}</span><button className={srcBtn} disabled={page * 50 >= data.count} onClick={() => setPage(p => p + 1)}>Sau</button></div></details>}</>
}
