import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import type { CRMContext } from './crm-api'
import { Select } from '../ui/kit'
import { ReportFacebookReset } from './ReportFacebookReset'
import './facebook-campaigns.css'

type Row = { key: string; date: string; product: string; employee_name: string; employee_code: string; account_name: string; account_id: string; timezone: string; spend: string; currency: string; rate: string | null; cpqc: string | null; campaign_count: number }
type Report = { from: string; to: string; results: Row[]; count: number; page: number; source_signature: string; totals: { spend: Record<string, string>; cpqc: string | null }; coverage: { accounts: number; complete_accounts: number; complete: boolean }; accounts: { uuid: string; name: string; account_id: string }[]; products: string[] }
type Campaign = { campaign_id: string; name: string; spend: string; cpqc: string | null; snapshot: string; fetched_at: string | null; basis: string }
const endpoint = '/api/v1/crm/campaigns/cost-details/'
const money = (n: string | null) => n === null ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(Number(n))
const message = (e: unknown) => e instanceof Error ? e.message : 'Không đọc được dữ liệu. Thử lại.'

export function FacebookCampaigns({ context }: { context: CRMContext }) {
  const [team, setTeam] = useState(() => context.teams.find(t => t.uuid === new URLSearchParams(location.search).get('team'))?.uuid ?? context.teams[0]?.uuid ?? '')
  if (context.role === 'accountant' && !context.team_read_access) return <p role="alert">Vai trò này không có quyền xem campaign Facebook.</p>
  return <section className="campaign-workspace" aria-label="Campaign Facebook">
    <div className="campaign-team-title"><h2>Chi phí Facebook</h2>{context.teams.length > 1 && <label>Team<Select value={team} onChange={e => {
      const q = new URLSearchParams(location.search)
      for (const key of ['employee', 'account', 'product', 'search', 'unassigned', 'page']) q.delete(key)
      q.set('team', e.target.value); history.replaceState(null, '', `/crm/ads?${q}`); setTeam(e.target.value)
    }}>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label>}</div>
    {team ? <CostLedger key={`${team}:${context.employee_uuid}:${context.role}`} team={team} context={context}/> : <p>Chưa được cấp Team để xem chi phí.</p>}
  </section>
}

function CostLedger({ team, context }: { team: string; context: CRMContext }) {
  const initial = new URLSearchParams(location.search)
  const [mode, setMode] = useState(initial.get('cost_view') === 'account' ? 'account' : 'employee')
  const [from, setFrom] = useState(initial.get('from') ?? ''), [to, setTo] = useState(initial.get('to') ?? '')
  const [employee, setEmployee] = useState(context.role === 'ads' ? '' : initial.get('employee') ?? '')
  const [account, setAccount] = useState(initial.get('account') ?? ''), [product, setProduct] = useState(initial.get('product') ?? '')
  const [search, setSearch] = useState(initial.get('search') ?? ''), [unassigned, setUnassigned] = useState(context.role === 'ceo' && initial.get('unassigned') === '1')
  const [panel, setPanel] = useState(false), [filters, setFilters] = useState(false), [page, setPage] = useState(1), [revision, setRevision] = useState(0)
  const [report, setReport] = useState<Report | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<{ row: Row; signature: string; query: string } | null>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const loadedQuery = useRef('')
  const people = (context.performance_employees ?? context.employees).filter(e => e.team_uuid === team)
  const query = new URLSearchParams({ team })
  for (const [key, value] of Object.entries({ from, to, employee, account, product, search, unassigned: unassigned ? '1' : '' })) if (value) query.set(key, value)
  const filterQuery = query.toString()
  useEffect(() => {
    const url = new URLSearchParams(filterQuery); url.set('tab', 'campaigns'); url.set('cost_view', mode)
    history.replaceState(null, '', `/crm/ads?${url}`)
  }, [filterQuery, mode])
  useEffect(() => {
    let active = true, pending = false
    const key = `${filterQuery}&page=${page}`
    if (loadedQuery.current !== key) setReport(null)
    setLoading(true); setError(''); setSelected(null)
    async function load() {
      if (pending || document.hidden) return
      pending = true
      try {
        const data = await request<Report>(`${endpoint}?${filterQuery}&page=${page}`)
        if (!active) return
        loadedQuery.current = key; setReport(data); setError('')
        if (!from && !to) { setFrom(data.from); setTo(data.to) }
      } catch (e) { if (active) setError(message(e)) }
      finally { pending = false; if (active) setLoading(false) }
    }
    void load()
    const timer = setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', load) }
  }, [filterQuery, page, revision, from, to])
  const change = (setter: (s: string) => void, value: string) => { setPage(1); setter(value) }
  const canUpdate = ['ceo', 'leader', 'ads'].includes(context.role) && (!context.team_read_access || (context.write_teams ?? []).some(t => t.uuid === team))
  const personFilter = (context.team_read_access || context.role !== 'ads') && <label>Nhân sự<Select wrapperClassName="w-full" value={employee} disabled={unassigned} onChange={e => change(setEmployee, e.target.value)}><option value="">Tất cả nhân sự</option>{people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</Select></label>
  const accountFilter = <label>Tài khoản<Select wrapperClassName="w-full" value={account} onChange={e => change(setAccount, e.target.value)}><option value="">Tất cả tài khoản</option>{report?.accounts.map(a => <option key={a.uuid} value={a.uuid}>{a.name} · {a.account_id}</option>)}</Select></label>
  return <>
    <div className="campaign-toolbar cost-toolbar">
      <label>Xem theo<Select wrapperClassName="w-full" value={mode} onChange={e => setMode(e.target.value)}><option value="employee">Nhân sự</option><option value="account">Tài khoản</option></Select></label>
      <label>Từ ngày<input type="date" value={from} onChange={e => change(setFrom, e.target.value)}/></label>
      <label>Đến ngày<input type="date" value={to} onChange={e => change(setTo, e.target.value)}/></label>
      {mode === 'employee' ? personFilter : accountFilter}
      <button aria-expanded={filters} aria-controls="cost-filters" onClick={() => setFilters(!filters)}>Bộ lọc{[product, search, mode === 'employee' ? account : employee, unassigned].filter(Boolean).length ? ' •' : ''}</button>
      {canUpdate && <button className="campaign-connect" aria-expanded={panel} aria-controls="cost-data" onClick={() => setPanel(!panel)}>{panel ? 'Đóng dữ liệu' : 'Dữ liệu'}</button>}
    </div>
    <div id="cost-filters" hidden={!filters}><div className="campaign-secondary cost-toolbar">
      {mode === 'employee' ? accountFilter : personFilter}
      <label>Sản phẩm<Select wrapperClassName="w-full" value={product} onChange={e => change(setProduct, e.target.value)}><option value="">Tất cả sản phẩm</option>{report?.products.map(p => <option key={p}>{p}</option>)}</Select></label>
      <label className="campaign-search">Campaign<input type="search" placeholder="Tên hoặc mã campaign" value={search} onChange={e => change(setSearch, e.target.value)}/></label>
      {context.role === 'ceo' && <label><input type="checkbox" checked={unassigned} onChange={e => { setUnassigned(e.target.checked); setEmployee(''); setAccount(''); setPage(1) }}/>Chưa xác định nhân sự</label>}
    </div></div>
    <div id="cost-data">{canUpdate && <ReportFacebookReset team={team} from={from} to={to} open={panel} onComplete={() => setRevision(n => n + 1)} updateLabel="Lấy lại nguồn của Team trong kỳ"/>}</div>
    {error && <p role="alert">{error} {report && 'Đang giữ bản đã hiển thị.'} <button onClick={() => setRevision(n => n + 1)}>Thử lại</button></p>}
    {loading && <p role="status">Đang đọc chi phí đã lưu…</p>}
    {report && <>
      <div className="campaign-summary"><div className="cost-totals">{Object.entries(report.totals.spend).map(([currency, value]) => <span key={currency}>Chi phí Ads <strong>{money(value)}</strong> {currency}</span>)}<span>CPQC <strong>{money(report.totals.cpqc)}</strong> VND</span></div>
        <span>{report.coverage.complete ? 'Đủ kỳ' : 'Tạm tính'} · {report.coverage.complete_accounts}/{report.coverage.accounts} tài khoản đủ kỳ</span>
      </div>
      {unassigned && <p>Chi phí chưa nhận diện không cộng vào CPQC nhân sự.</p>}
      {report.count ? <div className="campaign-table-wrap" tabIndex={0} aria-label="Bảng chi phí, cuộn ngang để xem đủ cột"><table className="campaign-table cost-detail-table"><thead><tr>{['Ngày', 'Sản phẩm (ITEM)', 'Nhân sự', 'Tên TK chạy', 'Chi phí Ads', 'Tiền tệ', 'Tỷ giá', 'CPQC (VND)'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{report.results.map(row => <tr key={row.key} onClick={e => {
        opener.current = e.currentTarget.querySelector('button'); setSelected({ row, signature: report.source_signature, query: filterQuery })
      }}><td>{row.date.slice(8)}/{row.date.slice(5, 7)}</td><td><button className="campaign-name" aria-label={`Xem campaign: ${row.product}, ${row.date}`}>{row.product}</button></td><td>{row.employee_name || row.employee_code || 'Chưa xác định'}</td><td>{row.account_name}</td><td className="number">{money(row.spend)}</td><td>{row.currency}</td><td className="number">{money(row.rate)}</td><td className="number">{money(row.cpqc)}</td></tr>)}</tbody></table></div> : <p className="campaign-empty">Chưa có chi phí đã công bố trong bộ lọc này.</p>}
      <div className="campaign-pagination"><span>{report.count} dòng</span><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button><span>{page}/{Math.max(1, Math.ceil(report.count / 50))}</span><button disabled={page * 50 >= report.count} onClick={() => setPage(page + 1)}>Sau</button></div>
    </>}
    {selected && <CostCampaigns selection={selected} onClose={() => { setSelected(null); opener.current?.focus() }}/ >}
  </>
}

function CostCampaigns({ selection, onClose }: { selection: { row: Row; signature: string; query: string }; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<{ results: Campaign[]; count: number } | null>(null), [error, setError] = useState(''), [page, setPage] = useState(1)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    setData(null); setError('')
    const q = new URLSearchParams(selection.query); q.set('row', selection.row.key); q.set('signature', selection.signature); q.set('page', String(page))
    request<{ results: Campaign[]; count: number }>(`${endpoint}?${q}`).then(value => { if (active) setData(value) }).catch(e => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [selection, page])
  const row = selection.row
  return <dialog ref={dialog} className="campaign-drawer" aria-labelledby="cost-campaign-title" onCancel={onClose}>
    <div className="campaign-panel-heading"><h3 id="cost-campaign-title">Campaign nguồn</h3><button onClick={onClose}>Đóng</button></div>
    <h4>{row.product}</h4><p>{row.date} · {row.account_name}<br/>{row.account_id} · {row.currency} · {row.timezone}</p>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Đang đọc campaign…</p> : <>
      {data.results.map(c => <article className="cost-campaign-item" key={`${c.snapshot}:${c.campaign_id}`}><strong>{c.name}</strong><p>Mã {c.campaign_id}</p><p>Chi phí Ads: {money(c.spend)} {row.currency} · CPQC: {money(c.cpqc)} VND</p><p>Lấy lúc {c.fetched_at ? new Date(c.fetched_at).toLocaleString('vi-VN') : '—'}</p>{['initial', 'first_observation'].includes(c.basis) && <p>Nhận diện theo tên tại lần lấy đầu.</p>}{c.basis === 'review_required' && <p>Nhận diện cần đối chiếu.</p>}{c.basis === 'observed_change' && <p>Áp dụng theo lịch sử thay đổi nhân sự.</p>}</article>)}
      <div className="campaign-pagination"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Trước</button><span>{page}/{Math.max(1, Math.ceil(data.count / 50))}</span><button disabled={page * 50 >= data.count} onClick={() => setPage(page + 1)}>Sau</button></div>
    </>}
  </dialog>
}
