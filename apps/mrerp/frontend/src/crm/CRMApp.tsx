import { Chevron } from './ReportQuickControls'
import { defaultCRMTeam } from './team-selection'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { Session } from '../types'
import { SettingsMenu, type Theme } from '../components/SettingsMenu'
import type { Effect } from '../components/effect'
import { UserMenu } from '../components/UserMenu'
import { crm, money, dateLabel, titles, type CRMContext, type CRMRecord, type Kind, type ImportHistory } from './crm-api'
import { CompanyOrderReview } from './CompanyOrders'
import { OrdersWorkspace } from './OrdersWorkspace'
import { CRMImport } from './CRMImport'
import { CRMDetail } from './CRMDetail'
import { CRMReportsWorkspace } from './CRMReportsWorkspace'
import { CRMAdvertisingWorkspace } from './CRMAdvertisingWorkspace'
import { WebcakeWorkspace } from './WebcakeWorkspace'
import './crm-app.css'
import './crm-live.css'
import './company-orders.css'
import './report-compact.css'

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
  function filter(key: keyof typeof filters, value: string) { if(key==='team'){const q=new URLSearchParams(location.search);q.set('team',value);window.history.replaceState(null,'',`${location.pathname}?${q}`)} setFilters(f => ({ ...f, [key]: value, ...(key === 'team' && value && context?.employees.find(e => e.uuid === f.employee)?.team_uuid !== value ? { employee: '' } : {}) })); setPage(1); closeDetail() }
  async function openRow(row: CRMRecord, trigger?: HTMLElement) { const token = ++detailRequest.current; opener.current = trigger ?? document.activeElement as HTMLElement; setError(''); try { const detail = await crm.detail(kind, row.uuid); if (token === detailRequest.current) setSelected(detail) } catch (e) { if (token === detailRequest.current) setError(e instanceof Error ? e.message : 'Không mở được bản ghi.') } }
  async function toggleHistory() { setShowHistory(!showHistory); if (!showHistory) { try { setHistory((await crm.history()).results) } catch (e) { setError(e instanceof Error ? e.message : 'Không tải được lịch sử.') } } }
  const compactWorkspace = section?.slug === 'reports' || advertising
  const legacyWorkspace = section?.slug !== 'orders' && section?.slug !== 'webcake'
  const canWrite = context && ['ceo', 'leader', 'accountant'].includes(context.role) && (kind !== 'settlements' || ['ceo', 'accountant'].includes(context.role))
  const historyPanel = canWrite && <section className="crm-history"><button onClick={toggleHistory}>{showHistory ? 'Ẩn lịch sử nhập' : 'Lịch sử nhập Excel'}</button>{showHistory && <div className="table-wrap"><table><thead><tr><th>File</th><th>Loại / Ngày</th><th>Trạng thái</th><th>Nguồn</th></tr></thead><tbody>{history.map(h => <tr key={h.uuid}><td>{h.filename}</td><td>{h.kind==='company_orders'?'Đơn hàng công ty':titles[h.kind]}<small>{dateLabel(h.created_at)}</small></td><td>{h.committed_at ? 'Đã nhập' : h.error_count ? `${h.error_count} lỗi` : 'Chưa xác nhận'}</td><td>{h.source_available ? <a href={`/api/v1/crm/imports/${h.uuid}/source/`}>Tải nguồn</a> : 'Hết hạn lưu file'}</td></tr>)}</tbody></table></div>}</section>
  // User 15/12/2026: the system admin account opens every CRM screen with no Team, so the screens stay empty (no data).
  if (context?.team_read_access && !context.teams.length && !(context as { mkt_sales_gross?: boolean }).mkt_sales_gross) return <div className="crm-app"><header className="product-bar"><strong>MRECRM</strong><a href="/">Về MRERP</a><button onClick={onLogout}>Đăng xuất</button></header><main><h1>Chưa được phân Team</h1><p>Liên hệ hành chính nhân sự để cập nhật Team.</p></main></div>
  return <div className={`crm-app crm-live ${compactWorkspace ? 'crm-reports-compact' : ''} ${reportNavOpen ? 'report-nav-open' : ''} ${!compactWorkspace && navCollapsed ? 'crm-nav-collapsed' : ''} ${selected ? 'crm-detail-open' : ''}`}>
    <div className="crm-frame" inert={!!selected}>
      <header className="product-bar">{(compactWorkspace || navCollapsed) && <button className="report-nav-toggle" aria-label={(compactWorkspace ? reportNavOpen : !navCollapsed) ? 'Thu gọn menu CRM' : 'Mở menu CRM'} aria-expanded={compactWorkspace ? reportNavOpen : !navCollapsed} aria-controls="crm-sidebar" onClick={() => compactWorkspace ? setReportNavOpen(v => !v) : collapseNav(false)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 4h16v16H4zM9 4v16m4-12 3 4-3 4"/></svg></button>}<a className="brand" href="/crm/orders" onClick={e => navigate(e, 'orders')}><img src="/brand/mr-ecom-logo.png" alt=""/><strong>MRECRM</strong></a><a className="erp-return" href="/">Về MRERP</a>{section?.slug === 'reports' && <strong className="report-header-title">Báo cáo chi phí</strong>}<div className="crm-account"><SettingsMenu theme={theme} onThemeChange={onThemeChange} effect={effect} onEffectChange={onEffectChange}/><UserMenu name={session.display_name} code={context ? roleNames[context.role] : session.employee_code} onOpenProfile={() => window.location.assign('/?workspace=profile')} onOpenSettings={() => window.location.assign('/?workspace=settings')} onLogout={onLogout}/></div></header>
      <div className="shell"><aside id="crm-sidebar" className="sidebar"><button className="report-nav-close" onClick={() => compactWorkspace ? setReportNavOpen(false) : collapseNav(true)}><Chevron left/>Thu gọn menu</button><nav aria-label="Chức năng CRM">{sections.filter(s => (s.slug !== 'accounting' || context && !['ads', 'viewer'].includes(context.role)) && (s.slug !== 'webcake' || context?.can_open_connections !== false)).map(s => <a key={s.slug} href={`/crm/${s.slug}`} className={section === s ? 'selected' : ''} aria-current={section === s ? 'page' : undefined} onClick={e => navigate(e, s.slug)}>{s.title}</a>)}</nav>{compactWorkspace && historyPanel}</aside>
      <main aria-busy={loading}>{section?.slug==='orders'&&context?<OrdersWorkspace context={context}/>:null}{legacyWorkspace&&<header className="page-heading"><div><h1>{section?.title ?? 'Không tìm thấy trang CRM'}</h1>{section?.slug !== 'orders' && <p>{section?.slug === 'orders' ? 'Tìm đúng đơn, kiểm tra nguồn và theo dõi kết quả.' : section?.slug === 'ads' ? 'Chi phí theo ngày, sản phẩm và nhân sự.' : section?.slug === 'reports' ? 'Kết quả bán hàng và chi phí trong cùng phạm vi.' : 'Kiểm tra vận đơn, tiền chuyển và các khoản chênh lệch.'}</p>}</div>{section && section.slug !== 'reports' && !advertising && canWrite && <button className="crm-primary" onClick={() => { setImporting(true); setShowHistory(false) }}>Nhập Excel</button>}</header>}
        {section?.slug==='webcake'&&context&&!loading&&(context.can_open_connections===false?<div className="crm-error" role="alert"><p>Bạn không có quyền vào Cấu hình kết nối.</p></div>:<WebcakeWorkspace context={context}/>)}
        {error && <div className="crm-error" role="alert"><p>{error}</p><button onClick={changed}>Thử lại</button></div>}
        {importing && <CRMImport key={kind} kind={kind} onClose={() => setImporting(false)} onCommitted={changed}/>}
        {advertising && context && !loading && !error && <CRMAdvertisingWorkspace context={context}/>}
        {section?.slug==='orders'&&reviewOpen&&<CompanyOrderReview onClose={()=>setReviewOpen(false)} onChanged={changed}/>}
        {!advertising && !importing && section && legacyWorkspace && context && <>
          {section.slug === 'orders' && <div className="orders-toolbar">
            <input type="search" aria-label="Tìm đơn hàng" value={filters.search} placeholder="Tìm mã đơn, sản phẩm, vận đơn…" onChange={e => filter('search', e.target.value)}/>
            <button aria-expanded={filtersOpen} aria-controls="crm-order-filters" onClick={() => setFiltersOpen(v => !v)}>Bộ lọc{activeFilters ? ` (${activeFilters})` : ''}</button>
          </div>}
          {section.slug !== 'reports' && (kind !== 'orders' || filtersOpen) && <section className="filters" id="crm-order-filters" aria-label="Bộ lọc CRM">{kind !== 'orders' && <><label className="search">Tìm kiếm<input type="search" value={filters.search} placeholder="Mã đơn, sản phẩm, vận đơn…" onChange={e => filter('search', e.target.value)}/></label></>}<label>Từ ngày<input type="date" value={filters.from} onChange={e => filter('from', e.target.value)}/></label><label>Đến ngày<input type="date" value={filters.to} onChange={e => filter('to', e.target.value)}/></label>{kind === 'settlements' && <label>Team<select value={filters.team} onChange={e=>filter('team',e.target.value)}><option value="">Tất cả được xem</option>{context.teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label>}{kind !== 'settlements' && <><label>Team<select value={filters.team} onChange={e => filter('team', e.target.value)}><option value="">Tất cả được xem</option>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label><label>Người phụ trách<select value={filters.employee} onChange={e => filter('employee', e.target.value)}><option value="">Tất cả được xem</option>{context.employees.filter(e => !filters.team || e.team_uuid === filters.team).map(e => <option key={e.uuid} value={e.uuid}>{e.name} · {e.code}</option>)}</select></label></>}
          {kind === 'orders' && <><label>Sản phẩm<input value={filters.product} onChange={e=>filter('product',e.target.value)} placeholder="Tên sản phẩm đầy đủ"/></label><label>Nguồn dữ liệu<input placeholder="Webcake, POS, Google Sheet…" value={filters.source} onChange={e => filter('source', e.target.value)}/></label><label>Giao hàng<select value={filters.status} onChange={e => filter('status', e.target.value)}><option value="">Tất cả trạng thái</option>{['Chưa có dữ liệu giao hàng', 'Chưa giao', 'Đang giao', 'Giao thành công', 'Giao thất bại', 'Hoàn hàng', 'Đã hủy'].map(s => <option key={s}>{s}</option>)}</select></label></>}
          {kind === 'settlements' && <label>Đối soát<select value={filters.status} onChange={e => filter('status', e.target.value)}><option value="">Tất cả</option><option value="pending">Cần kiểm tra</option><option value="confirmed">Đã xác nhận</option></select></label>}<button onClick={() => { setFilters(initialFilters); setPage(1); closeDetail() }}>Đặt lại</button></section>}
          {loading ? <div className="empty" role="status">Đang tải dữ liệu…</div> : !error && (section.slug === 'reports' ? <CRMReportsWorkspace context={context}/> : <>
            <div className={`ledger-summary ${kind === 'orders' ? 'orders-summary' : ''}`}><strong>{count} {kind==='orders'?'đơn khách gửi':'bản ghi'}</strong>{kind==='orders'&&canWrite&&<button onClick={()=>setReviewOpen(x=>!x)}>Cần kiểm tra ({reviewCount})</button>}<div className="crm-table-tools"><label>Sắp xếp<select aria-label="Sắp xếp" value={filters.ordering} onChange={e => filter('ordering', e.target.value)}><option value="-date">Ngày mới nhất</option><option value="date">Ngày cũ nhất</option><option value="code">Mã A–Z</option><option value="-code">Mã Z–A</option></select></label><a className="crm-download" href={`/api/v1/crm/exports/${kind}/?${query}`}>Xuất Excel</a></div></div>
            {kind==='orders'&&<details className="company-order-summary"><summary>Thống kê số đơn</summary><label>Nhóm theo<select value={groupBy} onChange={e=>setGroupBy(e.target.value)}><option value="employee">Nhân sự</option><option value="team">Team</option><option value="date">Ngày</option><option value="product">Sản phẩm</option></select></label><div className="table-wrap"><table><thead><tr><th>Nhóm</th><th>Số đơn</th></tr></thead><tbody>{(groups[groupBy]??[]).map((g,i)=><tr key={i}><td>{String(g.employee_name||g.team_name||g.date||g.lines__product||'Chưa phân công')}</td><td>{g.count}</td></tr>)}</tbody></table></div></details>}
            {rows.length ? <div className="table-wrap crm-ledger" role="region" aria-label="Bảng dữ liệu CRM, cuộn để xem thêm" tabIndex={0}><table><caption className="sr-only">{titles[kind]}</caption><thead><tr><th>Mã / Ngày</th>{kind === 'orders' ? <><th>Team / Nhân sự</th>{(context.can_read_contacts || context.role !== 'ads') && <th>Khách hàng</th>}<th>Sản phẩm</th><th className="number">Giá trị</th><th>Nguồn / Giao hàng</th></> : kind === 'costs' ? <><th>Team / Nhân sự</th><th>Nền tảng / Tài khoản</th><th className="number">Chi phí</th><th>Ghi chú</th></> : <><th>Vận đơn / Kho vận</th><th>Kỳ / Đơn khớp</th><th className="number">Thực chuyển</th><th>Đối soát</th></>}</tr></thead><tbody>{rows.map(r => <tr key={r.uuid} onClick={() => openRow(r)}><td><button className="order-link" aria-label={`Xem ${r.code}`} onClick={e => { e.stopPropagation(); openRow(r, e.currentTarget) }}>{r.code}</button><small>{dateLabel(r.date)}</small></td>{kind === 'orders' ? <><td>{r.team_name}<small>{r.employee_name || 'Chưa phân công'}</small></td>{(context.can_read_contacts || context.role !== 'ads') && <td>{r.customer_name || '—'}<small>{r.customer_phone}</small></td>}<td>{r.lines?.[0]?.product}<small>{r.lines?.length} dòng sản phẩm</small></td><td className="number">{money(r.value)}</td><td>{r.source}<small><span className="badge">{r.delivery}</span></small></td></> : kind === 'costs' ? <><td>{r.team_name}<small>{r.employee_name || 'Chi phí chung Team'}</small></td><td>{r.platform}<small>{r.account}</small></td><td className="number">{money(r.amount)}</td><td>{r.note || '—'}</td></> : <><td>{r.waybill}<small>{r.carrier}</small></td><td>{r.period}<small>{r.order_code || 'Chưa xác nhận khớp'}</small></td><td className="number">{money(r.received)}</td><td><span className={`badge ${r.confirmed_at ? 'good' : 'warning'}`}>{r.status}</span></td></>}</tr>)}</tbody></table></div> : <div className="empty"><h2>{Object.entries(filters).some(([k, v]) => k !== 'ordering' && v) ? 'Không có kết quả phù hợp' : 'Chưa có dữ liệu'}</h2><p>{canWrite ? 'Tải mẫu và nhập Excel để bắt đầu. Các bản ghi sẽ xuất hiện sau khi xác nhận.' : 'Dữ liệu trong phạm vi của bạn sẽ xuất hiện sau khi người phụ trách nhập và phân công.'}</p>{canWrite && <button onClick={() => setImporting(true)}>Nhập Excel đầu tiên</button>}</div>}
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
