import { oncePerPerson } from './people'
import { defaultCRMTeam } from './team-selection'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { Session } from '../types'
import { SettingsMenu, type Theme } from '../components/SettingsMenu'
import type { Effect } from '../components/effect'
import { UserMenu } from '../components/UserMenu'
import { AppIcon } from '../components/AppIcon'
import { ProductBar } from '../components/ProductSwitcher'
import { QuickFind } from '../components/TopTools'
import { Select, buttonClass } from '../ui/kit'
import { CRM_LOCKED } from './pause'
import { crm, money, dateLabel, titles, type CRMContext, type CRMRecord, type Kind, type ImportHistory } from './crm-api'
import { CompanyOrderReview } from './CompanyOrders'
import { OrdersWorkspace } from './OrdersWorkspace'
import { CRMImport } from './CRMImport'
import { CRMDetail } from './CRMDetail'
import { CRMReportsWorkspace } from './CRMReportsWorkspace'
import { CRMAdvertisingWorkspace } from './CRMAdvertisingWorkspace'
import { CampRulesWorkspace, onlyCampRules } from './CampRulesWorkspace'
import { WebcakeWorkspace } from './WebcakeWorkspace'
import { AccountingWorkspace } from './AccountingWorkspace'
import './crm-app.css'
import './crm-live.css'
import './company-orders.css'
import './report-compact.css'

const sectionIcons: Record<string, Parameters<typeof AppIcon>[0]['name']> = { orders: 'receipt', ads: 'trend', reports: 'chart', webcake: 'plug', accounting: 'coins' }
const sections = [{ slug: 'orders', title: 'Quản lý đơn hàng' }, { slug: 'ads', title: 'Quảng cáo' }, { slug: 'reports', title: 'Báo cáo chi phí' }, { slug: 'webcake', title: 'Cấu hình kết nối' }, { slug: 'accounting', title: 'Đối soát COD' }]
const initialFilters = { search: '', from: '', to: '', team: '', employee: '', source: '', product: '', status: '', ordering: '-date' }
function readFilters() { const q = new URLSearchParams(window.location.search); return Object.fromEntries(Object.entries(initialFilters).map(([key, value]) => [key, q.get(key) ?? value])) as typeof initialFilters }
const roleNames = { viewer: 'Nhân sự', ceo: 'CEO', leader: 'Leader', accountant: 'Kế toán', ads: 'Ads' }
export function CRMApp({ session, theme, onThemeChange, effect, onEffectChange, onLogout }: { session: Session; theme: Theme; onThemeChange: (t: Theme) => void; effect?: Effect; onEffectChange?: (e: Effect) => void; onLogout: () => void }) {
  const [path, setPath] = useState(window.location.pathname), [context, setContext] = useState<CRMContext | null>(null)
  const [filters, setFilters] = useState(readFilters), [page, setPage] = useState(1), [count, setCount] = useState(0)
  const [rows, setRows] = useState<CRMRecord[]>([]), [selected, setSelected] = useState<CRMRecord | null>(null)
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [revision, setRevision] = useState(0), [importing, setImporting] = useState(false)
  const [reviewOpen,setReviewOpen]=useState(false),[reviewCount,setReviewCount]=useState(0),[groups,setGroups]=useState<Record<string, Record<string,string|number>[]>>({}),[groupBy,setGroupBy]=useState('employee')
  const [reportNavOpen, setReportNavOpen] = useState(false)
  const [locked, setLocked] = useState(false)
  useEffect(() => { const lock = () => setLocked(true); window.addEventListener('mrerp:crm-locked', lock); return () => window.removeEventListener('mrerp:crm-locked', lock) }, [])
  // Other screens: the menu can be collapsed anywhere; the choice is remembered per browser.
  const [navCollapsed, setNavCollapsed] = useState(() => { try { return localStorage.getItem('crm-nav-collapsed') === '1' } catch { return false } })
  const collapseNav = (value: boolean) => { setNavCollapsed(value); try { localStorage.setItem('crm-nav-collapsed', value ? '1' : '0') } catch { /* storage unavailable */ } }
  const [filtersOpen, setFiltersOpen] = useState(false)
  const activeFilters = Object.entries(filters).filter(([k,v]) => k !== 'search' && k !== 'ordering' && v).length
  const [history, setHistory] = useState<ImportHistory[]>([]), [showHistory, setShowHistory] = useState(false)
  const section = sections.find(s => path === `/crm/${s.slug}`)
  const advertising = section?.slug === 'ads'
  const kind: Kind = section?.slug === 'ads' ? 'costs' : section?.slug === 'accounting' ? 'settlements' : 'orders'
  const query = useMemo(() => { const q = new URLSearchParams(); Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) }); q.set('page', String(page)); return q.toString() }, [filters, page])
  const opener = useRef<HTMLElement | null>(null)
  const detailRequest = useRef(0)
  const closeDetail = useCallback(() => { detailRequest.current++; setSelected(null) }, [])
  useEffect(() => () => { detailRequest.current++ }, [])
  useLayoutEffect(() => { if (!selected) opener.current?.focus() }, [selected])
  const changed = useCallback(() => { setRevision(x => x + 1) }, [])
  useEffect(() => {
    if (window.location.pathname === '/crm' || window.location.pathname === '/crm/') { window.history.replaceState(null, '', '/crm/orders'); setPath('/crm/orders') }
    const pop = () => { setPath(window.location.pathname); closeDetail(); setImporting(false); setFilters(readFilters()); setPage(1) }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [closeDetail])
  useEffect(() => { document.title = `${section?.title ?? 'MRECRM'} · MRECRM` }, [section])
  useEffect(() => {
    let current = true
    setLoading(true); setError('')
    crm.context().then(async ctx => {
      if (!current) return
      setContext(ctx)
      if (!section) return
      if (section.slug === 'orders' || section.slug === 'reports' || section.slug === 'webcake' || advertising) return
      else { if (!new URLSearchParams(location.search).has('team')) { const team=defaultCRMTeam(ctx); const q=new URLSearchParams(location.search); q.set('team',team); window.history.replaceState(null,'',`${location.pathname}?${q}`); if(filters.team!==team){setFilters(f=>({...f,team}));return} } const r = await crm.records(kind, query); if (current) { setRows(r.results); setCount(r.count); setReviewCount(r.review_count??0); setGroups(r.groups??{}) } }
    }).catch(e => { if (current) { setRows([]); setError(e instanceof Error ? e.message : 'Không tải được dữ liệu.') } }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [query, kind, section, revision, advertising])
  function navigate(e: MouseEvent<HTMLAnchorElement>, slug: string) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault(); setReportNavOpen(false); window.history.pushState(null, '', `/crm/${slug}`); setPath(`/crm/${slug}`); closeDetail(); setImporting(false); setShowHistory(false); setFilters(initialFilters); setPage(1)
  }
  function filter(key: keyof typeof filters, value: string) { if(key==='team'){const q=new URLSearchParams(location.search);q.set('team',value);window.history.replaceState(null,'',`${location.pathname}?${q}`)} setFilters(f => ({ ...f, [key]: value, ...(key === 'team' && value && !context?.employees.some(e => e.uuid === f.employee && e.team_uuid === value) ? { employee: '' } : {}) })); setPage(1); closeDetail() }
  async function openRow(row: CRMRecord, trigger?: HTMLElement) { const token = ++detailRequest.current; opener.current = trigger ?? document.activeElement as HTMLElement; setError(''); try { const detail = await crm.detail(kind, row.uuid); if (token === detailRequest.current) setSelected(detail) } catch (e) { if (token === detailRequest.current) setError(e instanceof Error ? e.message : 'Không mở được bản ghi.') } }
  async function toggleHistory() { setShowHistory(!showHistory); if (!showHistory) { try { setHistory((await crm.history()).results) } catch (e) { setError(e instanceof Error ? e.message : 'Không tải được lịch sử.') } } }
  const compactWorkspace = section?.slug === 'reports' || advertising
  // Dreams frame: the menu folds to an icon rail (Báo cáo / Quảng cáo by default; elsewhere when the user folds it).
  const crmRail = compactWorkspace ? !reportNavOpen : navCollapsed
  const legacyWorkspace = section?.slug !== 'orders' && section?.slug !== 'webcake' && section?.slug !== 'accounting'
  const canWrite = context && ['ceo', 'leader', 'accountant'].includes(context.role) && (kind !== 'settlements' || ['ceo', 'accountant'].includes(context.role))
  const historyPanel = canWrite && <section className="crm-history"><button onClick={toggleHistory}>{showHistory ? 'Ẩn lịch sử nhập' : 'Lịch sử nhập Excel'}</button>{showHistory && <div className="table-wrap"><table><thead><tr><th>File</th><th>Loại / Ngày</th><th>Trạng thái</th><th>Nguồn</th></tr></thead><tbody>{history.map(h => <tr key={h.uuid}><td>{h.filename}</td><td>{h.kind==='company_orders'?'Đơn hàng công ty':titles[h.kind]}<small>{dateLabel(h.created_at)}</small></td><td>{h.committed_at ? 'Đã nhập' : h.error_count ? `${h.error_count} lỗi` : 'Chưa xác nhận'}</td><td>{h.source_available ? <a href={`/api/v1/crm/imports/${h.uuid}/source/`}>Tải nguồn</a> : 'Hết hạn lưu file'}</td></tr>)}</tbody></table></div>}</section>
  if (locked) return <div className="tw grid min-h-dvh place-items-center bg-canvas p-4"><main className="grid w-full max-w-[380px] justify-items-center gap-4 rounded-2xl border border-line bg-surface p-8 text-center text-ink shadow-card"><span className="grid size-12 place-items-center rounded-full bg-danger-transparent text-danger" aria-hidden="true"><AppIcon name="lock" size={22}/></span><h1 className="text-lg font-semibold">{CRM_LOCKED}</h1><div className="flex gap-2"><a className={buttonClass('primary')} href="/">Về ERP</a><button type="button" className={buttonClass('secondary')} onClick={() => window.location.reload()}>Thử lại</button></div></main></div>
  // User 15/12/2026: the system admin account opens every CRM screen with no Team, so the screens stay empty (no data).
  if (context?.team_read_access && !context.teams.length && !(context as { mkt_sales_gross?: boolean }).mkt_sales_gross) return <div className="crm-app"><header className="product-bar"><strong>MRECRM</strong><a href="/">Về MRERP</a><button onClick={onLogout}>Đăng xuất</button></header><main><h1>Chưa được phân Team</h1><p>Liên hệ hành chính nhân sự để cập nhật Team.</p></main></div>
  return <div className={`crm-app crm-live dx-crm ${crmRail ? 'dx-rail' : ''} ${compactWorkspace ? 'crm-reports-compact' : ''} ${reportNavOpen ? 'report-nav-open' : ''} ${!compactWorkspace && navCollapsed ? 'crm-nav-collapsed' : ''} ${selected ? 'crm-detail-open' : ''}`}>
    <div className="crm-frame" inert={!!selected}>
      {/* Dreams ERP template frame (local branch only): floating menu at the left, white top bar; on Báo cáo / Quảng cáo
          the menu stays an icon rail so the wide tables keep their room. */}
      <aside id="crm-sidebar" className={`dx-sidebar fixed inset-y-0 left-0 z-[70] flex flex-col border border-line bg-surface shadow-card transition-[width,transform] duration-200 lg:inset-y-3 lg:left-3 lg:rounded-card ${crmRail ? 'w-[56px] max-lg:w-[242px]' : 'w-[242px]'} ${reportNavOpen ? 'translate-x-0' : 'max-lg:-translate-x-full'}`}>
        <div className={`dx-logo flex h-14 shrink-0 items-center gap-2 border-b border-border-color ${crmRail ? 'justify-center px-1' : 'px-3'}`}>
          <a className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 no-underline hover:bg-light" href="/crm/orders" onClick={e => navigate(e, 'orders')} title="MR ECOM · CRM"><img src="/brand/mr-ecom-logo.png" alt="" className="size-[30px] shrink-0 rounded-full"/>{!crmRail && <span className="grid min-w-0 leading-tight"><strong className="text-[15px] font-bold text-title">MR ECOM</strong><small className="text-xs text-gray-500">CRM</small></span>}</a>
        </div>
        {!crmRail && <ProductBar current="crm" assets={!!session.product_entitlements?.includes('assetcontrol')} kanban={!!session.product_entitlements?.includes('kanban')} links={session.product_links}/>}
        <nav aria-label="Chức năng CRM" className={`dx-nav flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto ${crmRail ? 'p-2' : 'p-4'}`}>
          {!crmRail && <p className="dx-nav-title mt-0 mb-1.5 px-[10px] text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase">Bán hàng</p>}
          {sections.filter(s => (s.slug !== 'accounting' || context && !['ads', 'viewer'].includes(context.role)) && (s.slug !== 'webcake' || context?.can_open_connections !== false || onlyCampRules(context))).map(s => <a key={s.slug} href={`/crm/${s.slug}`} title={crmRail ? s.title : undefined} className={`dx-nav-item flex w-full items-center gap-2 rounded-lg px-[10px] py-[7px] text-sm font-medium no-underline transition-colors duration-150 ${section === s ? 'bg-ink text-white shadow-xs dark:bg-surface-2 dark:text-ink dark:ring-1 dark:ring-line' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'} ${crmRail ? 'justify-center px-0' : ''}`} aria-current={section === s ? 'page' : undefined} onClick={e => navigate(e, s.slug)}><AppIcon name={sectionIcons[s.slug] ?? 'chart'} size={18}/>{!crmRail && <span className="truncate">{s.title}</span>}</a>)}
          {/* The product bar hides with the folded menu (Báo cáo / Quảng cáo open folded): the way back to ERP stays as an icon. */}
          {crmRail && <><hr className="mx-2 my-3 border-0 border-t border-border-color"/><a href="/" title="Về MRERP" aria-label="Về MRERP" className="dx-nav-item flex w-full items-center justify-center gap-2 rounded-md px-0 py-[7px] text-sm font-medium text-gray-900 no-underline hover:bg-dark hover:text-white"><AppIcon name="building" size={18}/></a></>}
          {compactWorkspace && !crmRail && historyPanel}
        </nav>
        <div className="dx-user shrink-0 border-t border-border-color p-2"><UserMenu uuid={session.employee_uuid} name={session.display_name} code={context ? roleNames[context.role] : session.employee_code} onOpenProfile={() => window.location.assign('/?workspace=profile')} onOpenSettings={() => window.location.assign('/?workspace=settings')} onLogout={onLogout}/></div>
      </aside>
      {reportNavOpen && <button className="fixed inset-0 z-[65] border-0 bg-black/30 lg:hidden" aria-label="Đóng menu" onClick={() => setReportNavOpen(false)}/>}
      <header className={`dx-topbar sticky top-0 z-50 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface/85 px-3 backdrop-blur-md backdrop-saturate-150 lg:top-3 lg:mt-3 lg:mr-3 lg:rounded-card lg:border lg:shadow-card ${crmRail ? 'lg:ml-[80px]' : 'lg:ml-[266px]'}`}>
        <button type="button" className="dx-icon-btn flex size-9 shrink-0 items-center justify-center rounded-ctl border border-line bg-surface text-ink hover:bg-surface-2 lg:hidden" aria-label={reportNavOpen ? 'Đóng menu' : 'Mở menu'} aria-expanded={reportNavOpen} aria-controls="crm-sidebar" onClick={() => setReportNavOpen(v => !v)}><AppIcon name="menu" size={18}/></button>
        <button type="button" className="dx-icon-btn hidden size-9 shrink-0 items-center justify-center rounded-full border-0 bg-light text-gray-900 hover:bg-light-600 lg:flex" aria-pressed={crmRail} aria-label={crmRail ? 'Mở rộng menu CRM' : 'Thu gọn menu CRM'} title={crmRail ? 'Mở rộng menu' : 'Thu gọn menu'} onClick={() => compactWorkspace ? setReportNavOpen(v => !v) : collapseNav(!navCollapsed)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={crmRail ? 'rotate-180' : ''}><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
        <h1 className="dx-title m-0 truncate text-base font-semibold text-title">{section?.title ?? 'CRM'}</h1>
        <div className="dx-actions ml-auto flex items-center gap-2"><QuickFind screens={sections.filter(s => (s.slug !== 'accounting' || context && !['ads', 'viewer'].includes(context.role)) && (s.slug !== 'webcake' || context?.can_open_connections !== false || onlyCampRules(context))).map(s => ({ key: s.slug, label: s.title, icon: sectionIcons[s.slug] ?? 'chart', note: 'Màn CRM', open: () => { window.history.pushState(null, '', `/crm/${s.slug}`); setPath(`/crm/${s.slug}`); closeDetail(); setFilters(initialFilters); setPage(1) } }))}/><SettingsMenu theme={theme} onThemeChange={onThemeChange} effect={effect} onEffectChange={onEffectChange}/></div>
      </header>
      <div className="shell">
      <main aria-busy={loading}>{section?.slug==='orders'&&context?<OrdersWorkspace context={context}/>:null}{legacyWorkspace&&<header className="page-heading"><div><h1>{section?.title ?? 'Không tìm thấy trang CRM'}</h1>{section?.slug !== 'orders' && <p>{section?.slug === 'orders' ? 'Tìm đúng đơn, kiểm tra nguồn và theo dõi kết quả.' : section?.slug === 'ads' ? 'Chi phí theo ngày, sản phẩm và nhân sự.' : section?.slug === 'reports' ? 'Kết quả bán hàng và chi phí trong cùng phạm vi.' : 'Kiểm tra vận đơn, tiền chuyển và các khoản chênh lệch.'}</p>}</div>{section && section.slug !== 'reports' && !advertising && canWrite && <button className="crm-primary" onClick={() => { setImporting(true); setShowHistory(false) }}>Nhập Excel</button>}</header>}
        {section?.slug==='webcake'&&context&&!loading&&(onlyCampRules(context)?<CampRulesWorkspace context={context}/>:context.can_open_connections===false?<div className="crm-error" role="alert"><p>Bạn không có quyền vào Cấu hình kết nối.</p></div>:<WebcakeWorkspace context={context}/>)}
        {section?.slug==='accounting'&&context&&!importing&&<AccountingWorkspace context={context} filters={filters} filter={filter} reset={() => { setFilters(initialFilters); setPage(1); closeDetail() }} rows={rows} count={count} page={page} setPage={setPage} loading={loading} canWrite={!!canWrite} onImport={() => { setImporting(true); setShowHistory(false) }} onOpenRow={openRow} exportHref={`/api/v1/crm/exports/${kind}/?${query}`} history={historyPanel}/>}
        {error && <div className="crm-error" role="alert"><p>{error}</p><button onClick={changed}>Thử lại</button></div>}
        {importing && <CRMImport key={kind} kind={kind} onClose={() => setImporting(false)} onCommitted={changed}/>}
        {advertising && context && !loading && !error && <CRMAdvertisingWorkspace context={context}/>}
        {section?.slug==='orders'&&reviewOpen&&<CompanyOrderReview onClose={()=>setReviewOpen(false)} onChanged={changed}/>}
        {!advertising && !importing && section && legacyWorkspace && context && <>
          {section.slug === 'orders' && <div className="orders-toolbar">
            <input type="search" aria-label="Tìm đơn hàng" value={filters.search} placeholder="Tìm mã đơn, sản phẩm, vận đơn…" onChange={e => filter('search', e.target.value)}/>
            <button aria-expanded={filtersOpen} aria-controls="crm-order-filters" onClick={() => setFiltersOpen(v => !v)}>Bộ lọc{activeFilters ? ` (${activeFilters})` : ''}</button>
          </div>}
          {section.slug !== 'reports' && (kind !== 'orders' || filtersOpen) && <section className="filters" id="crm-order-filters" aria-label="Bộ lọc CRM">{kind !== 'orders' && <><label className="search">Tìm kiếm<input type="search" value={filters.search} placeholder="Mã đơn, sản phẩm, vận đơn…" onChange={e => filter('search', e.target.value)}/></label></>}<label>Từ ngày<input type="date" value={filters.from} onChange={e => filter('from', e.target.value)}/></label><label>Đến ngày<input type="date" value={filters.to} onChange={e => filter('to', e.target.value)}/></label>{kind === 'settlements' && <label>Team<Select wrapperClassName="w-full" value={filters.team} onChange={e=>filter('team',e.target.value)}><option value="">Tất cả được xem</option>{context.teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label>}{kind !== 'settlements' && <><label>Team<Select wrapperClassName="w-full" value={filters.team} onChange={e => filter('team', e.target.value)}><option value="">Tất cả được xem</option>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label><label>Người phụ trách<Select wrapperClassName="w-full" value={filters.employee} onChange={e => filter('employee', e.target.value)}><option value="">Tất cả được xem</option>{oncePerPerson(context.employees.filter(e => !filters.team || e.team_uuid === filters.team)).map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</Select></label></>}
          {kind === 'orders' && <><label>Sản phẩm<input value={filters.product} onChange={e=>filter('product',e.target.value)} placeholder="Tên sản phẩm đầy đủ"/></label><label>Nguồn dữ liệu<input placeholder="Webcake, POS, Google Sheet…" value={filters.source} onChange={e => filter('source', e.target.value)}/></label><label>Giao hàng<Select wrapperClassName="w-full" value={filters.status} onChange={e => filter('status', e.target.value)}><option value="">Tất cả trạng thái</option>{['Chưa có dữ liệu giao hàng', 'Chưa giao', 'Đang giao', 'Giao thành công', 'Giao thất bại', 'Hoàn hàng', 'Đã hủy'].map(s => <option key={s}>{s}</option>)}</Select></label></>}
          {kind === 'settlements' && <label>Đối soát<Select wrapperClassName="w-full" value={filters.status} onChange={e => filter('status', e.target.value)}><option value="">Tất cả</option><option value="pending">Cần kiểm tra</option><option value="confirmed">Đã xác nhận</option></Select></label>}<button onClick={() => { setFilters(initialFilters); setPage(1); closeDetail() }}>Đặt lại</button></section>}
          {loading ? <div className="empty" role="status">Đang tải dữ liệu…</div> : !error && (section.slug === 'reports' ? <CRMReportsWorkspace context={context}/> : <>
            <div className={`ledger-summary ${kind === 'orders' ? 'orders-summary' : ''}`}><strong>{count} {kind==='orders'?'đơn khách gửi':'bản ghi'}</strong>{kind==='orders'&&canWrite&&<button onClick={()=>setReviewOpen(x=>!x)}>Cần kiểm tra ({reviewCount})</button>}<div className="crm-table-tools"><label>Sắp xếp<Select aria-label="Sắp xếp" value={filters.ordering} onChange={e => filter('ordering', e.target.value)}><option value="-date">Ngày mới nhất</option><option value="date">Ngày cũ nhất</option><option value="code">Mã A–Z</option><option value="-code">Mã Z–A</option></Select></label><a className="crm-download" href={`/api/v1/crm/exports/${kind}/?${query}`}>Xuất Excel</a></div></div>
            {kind==='orders'&&<details className="company-order-summary"><summary>Thống kê số đơn</summary><label>Nhóm theo<Select value={groupBy} onChange={e=>setGroupBy(e.target.value)}><option value="employee">Nhân sự</option><option value="team">Team</option><option value="date">Ngày</option><option value="product">Sản phẩm</option></Select></label><div className="table-wrap"><table><thead><tr><th>Nhóm</th><th>Số đơn</th></tr></thead><tbody>{(groups[groupBy]??[]).map((g,i)=><tr key={i}><td>{String(g.employee_name||g.team_name||g.date||g.lines__product||'Chưa phân công')}</td><td>{g.count}</td></tr>)}</tbody></table></div></details>}
            {rows.length ? <div className="table-wrap crm-ledger" role="region" aria-label="Bảng dữ liệu CRM, cuộn để xem thêm" tabIndex={0}><table><caption className="sr-only">{titles[kind]}</caption><thead><tr><th>Mã / Ngày</th>{kind === 'orders' ? <><th>Team / Nhân sự</th>{(context.can_read_contacts || context.role !== 'ads') && <th>Khách hàng</th>}<th>Sản phẩm</th><th className="number">Giá trị</th><th>Nguồn / Giao hàng</th></> : kind === 'costs' ? <><th>Team / Nhân sự</th><th>Nền tảng / Tài khoản</th><th className="number">Chi phí</th><th>Ghi chú</th></> : <><th>Vận đơn / Kho vận</th><th>Kỳ / Đơn khớp</th><th className="number">Thực chuyển</th><th>Đối soát</th></>}</tr></thead><tbody>{rows.map(r => <tr key={r.uuid} onClick={() => openRow(r)}><td><button className="order-link" aria-label={`Xem ${r.code}`} onClick={e => { e.stopPropagation(); openRow(r, e.currentTarget) }}>{r.code}</button><small>{dateLabel(r.date)}</small></td>{kind === 'orders' ? <><td>{r.team_name}<small>{r.employee_name || 'Chưa phân công'}</small></td>{(context.can_read_contacts || context.role !== 'ads') && <td>{r.customer_name || '—'}<small>{r.customer_phone}</small></td>}<td>{r.lines?.[0]?.product}<small>{r.lines?.length} dòng sản phẩm</small></td><td className="number">{money(r.value)}</td><td>{r.source}<small><span className="badge">{r.delivery}</span></small></td></> : kind === 'costs' ? <><td>{r.team_name}<small>{r.employee_name || 'Chi phí chung Team'}</small></td><td>{r.platform}<small>{r.account}</small></td><td className="number">{money(r.amount)}</td><td>{r.note || '—'}</td></> : <><td>{r.waybill}<small>{r.carrier}</small></td><td>{r.period}<small>{r.order_code || 'Chưa xác nhận khớp'}</small></td><td className="number">{money(r.received)}</td><td><span className={`badge ${r.confirmed_at ? 'good' : 'warning'}`}>{r.status}</span></td></>}</tr>)}</tbody></table></div> : <div className="empty"><h2>{Object.entries(filters).some(([k, v]) => k !== 'ordering' && v) ? 'Không có kết quả phù hợp' : 'Chưa có dữ liệu'}</h2><p>{canWrite ? 'Tải mẫu và nhập Excel.' : 'Dữ liệu trong phạm vi của bạn sẽ xuất hiện sau khi người phụ trách nhập và phân công.'}</p>{canWrite && <button onClick={() => setImporting(true)}>Nhập Excel đầu tiên</button>}</div>}
            {count > 50 && <div className="pagination"><span>Trang {page} / {Math.ceil(count / 50)}</span><div><button disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Trước</button><button disabled={page * 50 >= count} onClick={() => setPage(p => p + 1)}>Sau</button></div></div>}
          </>)}
          {section.slug !== 'reports' && historyPanel}
        </>}
        {!section && <a href="/crm/orders" onClick={e => navigate(e, 'orders')}>Trở về đơn hàng</a>}
        {loading && !context && <div role="status">Đang xác minh quyền CRM…</div>}
      </main></div>
    </div>
    {selected && <CRMDetail row={selected} kind={kind} onClose={closeDetail} onChanged={r => { setSelected(r); changed() }}/>}
  </div>
}
