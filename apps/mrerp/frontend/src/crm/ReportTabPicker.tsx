import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { request } from '../api'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Badge, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import { kit } from './report-ui'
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

const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map(w => w[0] ?? '').join('').toUpperCase()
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
    {open && createPortal(<div {...kit} className="tw">
      <div className="fixed inset-0 z-[59] bg-ink/40 min-[701px]:hidden" aria-hidden="true" onClick={() => setOpen(false)}/>
      <div ref={box} id="report-tab-picker" role="dialog" aria-label="Thêm tab xem từng người" style={place}
        className="fixed z-[60] flex max-h-[min(560px,calc(100vh-120px))] w-[420px] max-w-[calc(100vw-16px)] animate-pop-in flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-pop max-[700px]:top-auto! max-[700px]:right-0 max-[700px]:bottom-0 max-[700px]:left-0! max-[700px]:max-h-[78vh] max-[700px]:w-auto max-[700px]:max-w-none max-[700px]:rounded-b-none max-[700px]:rounded-t-2xl">
        <label className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <span className="text-ink-3"><AppIcon name="search" size={16}/></span>
          <input ref={input} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={key} placeholder="Tìm tên hoặc mã nhân sự" aria-label="Tìm tên hoặc mã nhân sự" autoComplete="off"
            className="min-w-0 flex-1 border-0 bg-transparent py-0.5 text-[13px] text-ink outline-none placeholder:text-ink-3"/>
          <kbd className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-ink-3">Enter</kbd></label>
        <div className="min-h-0 flex-1 overflow-auto py-1" role="listbox" aria-label="Chọn để thêm tab">
          {!data && !error && <div className="grid gap-1.5 px-3.5 py-2" role="status"><span className="text-xs text-ink-3">Đang tải…</span>{[0, 1, 2].map(i => <Skeleton key={i} className="h-9"/>)}</div>}
          {people.length > 0 && <><div className="flex justify-between px-3.5 pt-2.5 pb-1 text-[11px] font-semibold text-ink-3"><span>Nhân sự ERP của Team</span><span className="tabular-nums">{people.length}</span></div>
            {people.map(p => <button type="button" role="option" key={p.uuid} aria-selected={p === first}
              aria-disabled={p.has_tab} disabled={busy} onClick={() => !p.has_tab && void add(p.uuid)}
              className={cx('grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 px-3.5 py-2 text-left transition-colors', p.has_tab ? 'cursor-default' : 'cursor-pointer hover:bg-surface-2', p === first && 'bg-primary-transparent/70')}>
              <span className="row-span-2"><Avatar name={initials(p.name)} seed={p.uuid} size={28}/></span>
              <span className={cx('truncate text-[13px] font-semibold', p.has_tab ? 'text-ink-3' : 'text-ink')}>{p.name}</span>
              <span className="row-span-2 self-center">{p.has_tab ? <Badge tone="official">Đã có tab</Badge> : p === first ? <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-sans text-[10px] font-semibold text-ink-3">Enter</kbd> : null}</span>
              <span className="col-start-2 truncate text-[11.5px] text-ink-3">{[p.code, p.job_title, rankLabel[p.rank] ?? ''].filter(Boolean).join(' · ')}</span></button>)}</>}
          {data && !people.length && <p className="mx-3.5 my-2 rounded-ctl bg-surface-2 px-2.5 py-2 text-[11.5px] text-ink-2">Không có nhân sự nào khớp "{query}".</p>}
        </div>
        {error && <p className="border-t border-danger/20 bg-danger-transparent px-3.5 py-2 text-xs text-danger" role="alert">{error}</p>}
        <div className="border-t border-line bg-surface-2 px-3.5 py-2 text-[11.5px] text-ink-3">Chỉ Leader và CEO thêm hoặc bỏ tab.</div>
      </div></div>, document.querySelector('.crm-app') ?? document.body)}
  </span>
}
