import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { request } from '../api'
import './report-tab-picker.css'

/**
 * ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): a Leader/CEO adds a report tab by hand for an ERP person
 * of any job title. Enter adds the first match and the list stays open for the next one, like a Sheet. Tabs are shared
 * by the whole Team. ADR-0128 (user 03/12/2026): no more tabs by Ads code (only the ERP profile recognises a person).
 */
export type ManualTab = { tab_uuid: string; kind: 'employee'; value: string; uuid: string; tab_label: string; name: string; code: string }
type PersonCandidate = { uuid: string; name: string; code: string; job_title: string; rank: string; has_tab: boolean }
type Payload = { tabs: ManualTab[]; candidates: { people: PersonCandidate[] } | null; can_edit: boolean; added?: string }
export const reportTabsPath = '/api/v1/crm/report-tabs/'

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

  async function add(value: string) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const r = await request<Payload>(reportTabsPath, { method: 'POST', body: JSON.stringify({ team, kind: 'employee', value }) })
      setData(r); setQuery('')
      const added = r.tabs.find(t => t.tab_uuid === r.added)
      onChanged(r.tabs, added?.uuid)
      input.current?.focus()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thêm được tab.') } finally { setBusy(false) }
  }

  const q = query.trim().toUpperCase()
  const people = (data?.candidates?.people ?? []).filter(p => !q || `${p.code} ${p.name}`.toUpperCase().includes(q))
  const first = people.find(p => !p.has_tab)
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') { setOpen(false); button.current?.focus() }
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (first) void add(first.uuid)
  }

  return <span className="rtp">
    <button ref={button} type="button" className="rtp-add" aria-expanded={open} aria-controls="report-tab-picker" onClick={() => setOpen(v => !v)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Thêm tab</button>
    {open && <>
      <div className="rtp-scrim" aria-hidden="true" onClick={() => setOpen(false)}/>
      <div ref={box} id="report-tab-picker" className="rtp-pop" role="dialog" aria-label="Thêm tab xem từng người" style={place}>
        <div className="rtp-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
          <input ref={input} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={key} placeholder="Tìm tên hoặc mã nhân sự" aria-label="Tìm tên hoặc mã nhân sự" autoComplete="off"/><kbd>Enter</kbd></div>
        <div className="rtp-list" role="listbox" aria-label="Chọn để thêm tab">
          {!data && !error && <p className="rtp-note" role="status">Đang tải…</p>}
          {people.length > 0 && <><div className="rtp-grp"><span>Nhân sự ERP của Team</span><span>{people.length}</span></div>
            {people.map(p => <button type="button" role="option" key={p.uuid} className={`rtp-opt${p === first ? ' on' : ''}`} aria-selected={p === first}
              aria-disabled={p.has_tab} disabled={busy} onClick={() => !p.has_tab && void add(p.uuid)}>
              <span className="rtp-name">{p.name}</span><span className="rtp-meta">{[p.code, p.job_title, rankLabel[p.rank] ?? ''].filter(Boolean).join(' · ')}</span>
              <span className={`rtp-tag${p.has_tab ? ' done' : ''}`}>{p.has_tab ? 'Đã có tab' : ''}</span></button>)}</>}
          {data && !people.length && <p className="rtp-note">Không có nhân sự nào khớp "{query}".</p>}
        </div>
        {error && <p className="rtp-error" role="alert">{error}</p>}
        <div className="rtp-foot">Tab dùng chung cho cả Team. Chỉ Leader và CEO thêm hoặc bỏ.</div>
      </div></>}
  </span>
}
