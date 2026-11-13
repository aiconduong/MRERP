import {currentMonthAllowed} from './current-month'
import { useEffect, useState } from 'react'
import { request } from '../api'
import './facebook-source.css'

type Account = { id: string; name: string; currency: string; timezone: string; today: string; default_from: string; default_to: string }
type FetchRun = { uuid: string; account_id: string; account_name: string; currency: string; timezone: string; from: string; to: string; status: string; created_at: string; finished_at: string | null; error: string; total: string | null; row_count: number | null }
type Row = { campaign_id: string; campaign_name: string; date: string; spend: string }
const base = '/api/v1/crm/facebook/'
const labels: Record<string, string> = { queued: 'Đang chờ', running: 'Đang lấy dữ liệu', complete: 'Hoàn tất', failed: 'Chưa hoàn tất' }
const active = (r: FetchRun | null) => !!r && ['queued', 'running'].includes(r.status)
const number = (value: string) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(Number(value))
const timestamp = (value: string) => new Date(value).toLocaleString('vi-VN')
const message = (e: unknown) => e instanceof Error ? e.message : 'Không thực hiện được. Vui lòng thử lại.'

export function FacebookSource() {
  const [accounts, setAccounts] = useState<Account[]>([]), [accountId, setAccountId] = useState('')
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const [configured, setConfigured] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')

  const [history, setHistory] = useState<FetchRun[]>([]), [historyPage, setHistoryPage] = useState(1), [historyCount, setHistoryCount] = useState(0)
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('fetch') || '')
  const [run, setRun] = useState<FetchRun | null>(null), [rows, setRows] = useState<Row[]>([]), [page, setPage] = useState(1), [revision, setRevision] = useState(0), [reading, setReading] = useState(false)
  const account = accounts.find(a => a.id === accountId)
  useEffect(() => {
    let current = true
    Promise.all([request<{ configured: boolean }>(base + 'status/'), request<{ results: Account[] }>(base + 'accounts/')]).then(([s, a]) => {
      if (current) { setConfigured(s.configured); setAccounts(a.results) }
    }).catch(e => { if (current) setError(message(e)) })
    return () => { current = false }
  }, [revision])
  useEffect(() => {
    let current = true
    request<{ results: FetchRun[]; count: number }>(base + `fetches/?page=${historyPage}`).then(r => { if (current) { setHistory(r.results); setHistoryCount(r.count) } }).catch(e => { if (current) setError(message(e)) })
    return () => { current = false }
  }, [revision, historyPage])
  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout>
    if (!selected) { setRun(null); setRows([]); setReading(false); return }
    setRun(null); setRows([]); setReading(true)
    async function load() {
      try {
        const r = await request<FetchRun>(base + `fetches/${selected}/`)
        if (!current) return
        setRun(r)
        setHistory(items => items.map(item => item.uuid === r.uuid ? r : item))
        if (r.status === 'complete') {
          const data = await request<{ results: Row[] }>(base + `fetches/${selected}/rows/?page=${page}`)
          if (current) setRows(data.results)
        }
        if (active(r)) timer = setTimeout(load, 2000)
      } catch (e) { if (current) setError(message(e)) }
      finally { if (current) setReading(false) }
    }
    void load()
    return () => { current = false; clearTimeout(timer) }
  }, [selected, page, revision])
  function open(id: string) {
    const q = new URLSearchParams(location.search); q.set('tab', 'facebook'); q.set('fetch', id)
    window.history.pushState(null, '', `${location.pathname}?${q}`); setSelected(id); setPage(1); setError('')
  }
  useEffect(() => {
    const pop = () => { setSelected(new URLSearchParams(location.search).get('fetch') || ''); setPage(1) }
    window.addEventListener('popstate', pop); return () => window.removeEventListener('popstate', pop)
  }, [])
  async function refresh() {
    setBusy(true); setError('')
    try {
      const result = await request<{ results: Account[] }>(base + 'accounts/refresh/', { method: 'POST' })
      setAccounts(result.results); setConfigured(true); setAccountId(''); setFrom(''); setTo('')
      if (!result.results.length) setError('Kết nối thành công nhưng token chưa nhìn thấy tài khoản quảng cáo nào.')
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  async function collect(e: React.FormEvent) {
    e.preventDefault(); if(!currentMonthAllowed(from,to)){setError('Chỉ cập nhật tháng hiện tại');return;} setBusy(true); setError('')
    try {
      const result = await request<FetchRun>(base + 'fetches/', { method: 'POST', body: JSON.stringify({ account_id: accountId, from, to }) })
      open(result.uuid); setRevision(v => v + 1)
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <section className="facebook-source" aria-label="Dữ liệu nguồn Facebook">
    <div className="fb-source-heading"><div><h2>Dữ liệu nguồn Facebook</h2><p>Chi phí theo campaign và ngày, giữ nguyên tiền tệ nguồn. Chưa đưa vào CPQC nghiệp vụ.</p></div><button disabled={busy} onClick={refresh}>{busy ? 'Đang xử lý…' : 'Kiểm tra kết nối'}</button></div>
    <p className="fb-source-meta">Dùng nguồn Facebook đã cấu hình trong dịch vụ chỉ đọc. Token không đi qua ứng dụng.</p>
    {error && <div role="alert" className="crm-error"><p>{error}</p><button onClick={() => { setError(''); setRevision(v => v + 1) }}>Tải lại</button></div>}
    <form className="fb-source-filters" onSubmit={collect}>
      <label>Tài khoản quảng cáo<select required value={accountId} onChange={e => { const a = accounts.find(x => x.id === e.target.value); setAccountId(e.target.value); setFrom(a?.default_from || ''); setTo(a?.default_to || '') }}><option value="">Chọn tài khoản</option>{accounts.map(a => <option value={a.id} key={a.id}>{a.name} · {a.id.replace('act_', '')} · {a.currency}</option>)}</select></label>
      <label>Từ ngày<input type="date" required value={from} max={to || account?.today} onChange={e => setFrom(e.target.value)}/></label>
      <label>Đến ngày<input type="date" required value={to} min={from} max={account?.today} onChange={e => setTo(e.target.value)}/></label>
      <button className="crm-primary" disabled={!account || !configured || busy || active(run) || !currentMonthAllowed(from,to)}>Lấy dữ liệu</button>{from && to && !currentMonthAllowed(from,to) && <span>Chỉ cập nhật tháng hiện tại</span>}
    </form>
    <p className="fb-source-meta">Tối đa 31 ngày · {account ? `${account.currency} · ${account.timezone}` : 'Chọn tài khoản để xem tiền tệ và múi giờ'}{account && to === account.today && ' · Số liệu hôm nay còn thay đổi'}</p>
    {reading && <p role="status">Đang tải kết quả…</p>}
    {run && <section aria-label="Kết quả lấy dữ liệu" className="fb-source-result">
      <div className="fb-source-heading"><div><h3>{run.account_name}</h3><p>{run.from} — {run.to} · {run.timezone}</p></div><strong role="status">{labels[run.status]}</strong></div>
      <p className="fb-source-meta">Yêu cầu lúc {timestamp(run.created_at)}{run.finished_at && ` · Kết thúc ${timestamp(run.finished_at)}`}</p>
      {active(run) && <p role="status">Đang lấy đủ các trang từ Facebook. Anh có thể rời trang và mở lại lần lấy này.</p>}
      {run.status === 'failed' && <div className="crm-error" role="alert">{run.error} Chưa có tổng chi phí cho lần lấy này.</div>}
      {run.status === 'complete' && <><p className="fb-source-total">{number(run.total!)} {run.currency} <span>· {run.row_count} dòng nguồn</span></p>
        {run.row_count === 0 ? <div className="empty"><h3>Không có dòng chi phí trong kỳ</h3><p>Facebook trả kết quả thành công, dữ liệu rỗng. Không tạo dòng campaign giả.</p></div> : <div className="table-wrap" role="region" aria-label="Chi phí nguồn, cuộn ngang" tabIndex={0}><table><thead><tr><th>Ngày</th><th>Tài khoản</th><th>Campaign</th><th className="number">Chi phí</th><th>Tiền tệ</th></tr></thead><tbody>{rows.map(r => <tr key={`${r.campaign_id}-${r.date}`}><td>{r.date}</td><td>{run.account_name}<small>{run.account_id}</small></td><td>{r.campaign_name}<small>{r.campaign_id}</small></td><td className="number">{number(r.spend)}</td><td>{run.currency}</td></tr>)}</tbody></table></div>}
        {(run.row_count || 0) > 50 && <div className="pagination"><button disabled={page === 1} onClick={() => setPage(p => p - 1)}>Trước</button><span>Trang {page} / {Math.ceil(run.row_count! / 50)}</span><button disabled={page * 50 >= run.row_count!} onClick={() => setPage(p => p + 1)}>Sau</button></div>}</>}
    </section>}
    {!run && !reading && <p>Chọn tài khoản và khoảng ngày để lấy dữ liệu, hoặc mở một lần lấy trước đây.</p>}
    <section className="fb-source-history"><div className="fb-source-heading"><h3>Lịch sử lấy dữ liệu</h3><button onClick={() => setRevision(v => v + 1)}>Tải lại lịch sử</button></div>
      {history.length ? <ul>{history.map(r => <li key={r.uuid}><button onClick={() => open(r.uuid)} aria-current={selected === r.uuid ? 'true' : undefined}><strong>{r.account_name}</strong><span>{r.from} — {r.to} · {labels[r.status]}</span><small>{timestamp(r.created_at)}</small></button></li>)}</ul> : <p>Chưa có lần lấy dữ liệu nào.</p>}
      {historyCount > 50 && <div className="pagination"><button disabled={historyPage === 1} onClick={() => setHistoryPage(p => p - 1)}>Lịch sử trước</button><span>Trang {historyPage}</span><button disabled={historyPage * 50 >= historyCount} onClick={() => setHistoryPage(p => p + 1)}>Lịch sử sau</button></div>}
    </section>
  </section>
}
