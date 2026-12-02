import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { request } from '../api'
import './report-tab-picker.css'

/**
 * ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): a Leader/CEO adds a report tab by hand, for an Ads code
 * found on the Team's orders (Malaysia: DAT, ML6…) or for an ERP person of any job title. Enter adds the first match
 * and the list stays open for the next one, like a Sheet. Tabs are shared by the whole Team.
 */
export type ManualTab = { tab_uuid: string; kind: 'code' | 'employee'; value: string; uuid: string; tab_label: string; name: string; code: string }
type Money = { currency: string; amount: string }
type CodeCandidate = { code: string; orders: number; last_order_at: string | null; money: Money[]; owner_name: string; has_tab: boolean; product_like: boolean }
type PersonCandidate = { uuid: string; name: string; code: string; job_title: string; rank: string; has_tab: boolean }
type Payload = { tabs: ManualTab[]; candidates: { codes: CodeCandidate[]; people: PersonCandidate[] } | null; can_edit: boolean; added?: string }
export const reportTabsPath = '/api/v1/crm/report-tabs/'

const amount = (m: Money) => `${Number(m.amount).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ${m.currency}`
const when = (iso: string | null) => {
  if (!iso) return ''
  const t = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso.replace(' ', 'T') + '+07:00')
  if (Number.isNaN(t.getTime())) return ''
  const vn = new Date(t.getTime() + 7 * 3600e3).toISOString()
  return `${vn.slice(11, 16)} ${vn.slice(8, 10)}/${vn.slice(5, 7)}`
}
const CODE = /^[\p{L}\p{N}_]{2,20}$/u
const rankLabel: Record<string, string> = { leader: 'Leader', captain: 'Captain', staff: '', manager: 'Quản lý', ceo: 'CEO' }

export function ReportTabPicker({ team, onChanged }: { team: string; onChanged: (tabs: ManualTab[], opened?: string) => void }) {
  const [open, setOpen] = useState(false), [data, setData] = useState<Payload | null>(null), [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [place, setPlace] = useState<{ top: number; left: number }>({ top: 0, left: 0 })
  const button = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    setError('')
    request<Payload>(`${reportTabsPath}?${new URLSearchParams({ team })}`)
      .then(r => { if (live) setData(r) })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Không tải được danh sách.') })
    const r = button.current?.getBoundingClientRect()
    if (r) setPlace({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 428)) })
    input.current?.focus()
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => { live = false; document.removeEventListener('mousedown', away) }
  }, [open, team])

  async function add(kind: 'code' | 'employee', value: string) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const r = await request<Payload>(reportTabsPath, { method: 'POST', body: JSON.stringify({ team, kind, value }) })
      setData(r); setQuery('')
      const added = r.tabs.find(t => t.tab_uuid === r.added)
      onChanged(r.tabs, added?.uuid)
      input.current?.focus()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thêm được tab.') } finally { setBusy(false) }
  }

  const q = query.trim().toUpperCase()
  const codes = (data?.candidates?.codes ?? []).filter(c => !q || c.code.includes(q))
  const people = (data?.candidates?.people ?? []).filter(p => !q || `${p.code} ${p.name}`.toUpperCase().includes(q))
  const personLike = codes.filter(c => !c.product_like), productLike = codes.filter(c => c.product_like)
  const fresh = q && CODE.test(q) && !codes.some(c => c.code === q) && !people.some(p => p.code.toUpperCase() === q)
  const first = personLike.find(c => !c.has_tab) ?? people.find(p => !p.has_tab) ?? productLike.find(c => !c.has_tab)
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') { setOpen(false); button.current?.focus() }
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (first && 'orders' in first) void add('code', first.code)
    else if (first) void add('employee', (first as PersonCandidate).uuid)
    else if (fresh) void add('code', q)
  }
  const codeRow = (c: CodeCandidate) => <button type="button" role="option" key={c.code} className={`rtp-opt${c === first ? ' on' : ''}`} aria-selected={c === first}
    aria-disabled={c.has_tab} disabled={busy} onClick={() => !c.has_tab && void add('code', c.code)}>
    <span className="rtp-name">{c.code}</span>
    <span className="rtp-meta">{c.orders} đơn{c.money.length ? ` · ${c.money.map(amount).join(' + ')}` : ''}{c.last_order_at ? ` · mới nhất ${when(c.last_order_at)}` : ''}</span>
    <span className={`rtp-tag${c.has_tab ? ' done' : c.product_like ? ' warn' : ''}`}>{c.has_tab ? 'Đã có tab' : c.owner_name ? c.owner_name : c.product_like ? 'Giống tên sản phẩm' : 'Chưa gắn người'}</span>
  </button>

  return <span className="rtp">
    <button ref={button} type="button" className="rtp-add" aria-expanded={open} aria-controls="report-tab-picker" onClick={() => setOpen(v => !v)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Thêm tab</button>
    {open && <>
      <div className="rtp-scrim" aria-hidden="true" onClick={() => setOpen(false)}/>
      <div ref={box} id="report-tab-picker" className="rtp-pop" role="dialog" aria-label="Thêm tab xem từng người" style={place}>
        <div className="rtp-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
          <input ref={input} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={key} placeholder="Tìm mã Ads hoặc tên nhân sự" aria-label="Tìm mã Ads hoặc tên nhân sự" autoComplete="off"/><kbd>Enter</kbd></div>
        <div className="rtp-list" role="listbox" aria-label="Chọn để thêm tab">
          {!data && !error && <p className="rtp-note" role="status">Đang tải…</p>}
          {personLike.length > 0 && <><div className="rtp-grp"><span>Mã Ads có đơn · 31 ngày</span><span>{personLike.length}</span></div>{personLike.map(codeRow)}</>}
          {people.length > 0 && <><div className="rtp-grp"><span>Nhân sự ERP của Team</span><span>{people.length}</span></div>
            {people.map(p => <button type="button" role="option" key={p.uuid} className={`rtp-opt${p === first ? ' on' : ''}`} aria-selected={p === first}
              aria-disabled={p.has_tab} disabled={busy} onClick={() => !p.has_tab && void add('employee', p.uuid)}>
              <span className="rtp-name">{p.name}</span><span className="rtp-meta">{[p.code, p.job_title, rankLabel[p.rank] ?? ''].filter(Boolean).join(' · ')}</span>
              <span className={`rtp-tag${p.has_tab ? ' done' : ''}`}>{p.has_tab ? 'Đã có tab' : ''}</span></button>)}</>}
          {productLike.length > 0 && <><div className="rtp-grp"><span>Không giống mã người</span><span>{productLike.length}</span></div>
            <p className="rtp-note">Link quảng cáo ghi tên sản phẩm vào chỗ mã Ads. Thêm tab vẫn được, nhưng nên sửa <b>utm_source</b> về mã người chạy.</p>{productLike.map(codeRow)}</>}
          {fresh && <><div className="rtp-grp"><span>Mã chưa có đơn</span></div>
            <button type="button" role="option" aria-selected={!first} className={`rtp-opt${!first ? ' on' : ''}`} disabled={busy} onClick={() => void add('code', q)}>
              <span className="rtp-name">Thêm tab "{q}"</span><span className="rtp-meta">Tab trống tới khi có đơn hoặc chi phí mang mã này</span></button></>}
          {data && !personLike.length && !people.length && !productLike.length && !fresh && <p className="rtp-note">Không có mã hay nhân sự nào khớp "{query}".</p>}
        </div>
        {error && <p className="rtp-error" role="alert">{error}</p>}
        <div className="rtp-foot">Tab dùng chung cho cả Team. Chỉ Leader và CEO thêm hoặc bỏ.</div>
      </div></>}
  </span>
}
