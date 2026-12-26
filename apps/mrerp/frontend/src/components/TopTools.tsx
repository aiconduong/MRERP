// Handover 16/12/2026 (bản cuối, Nexora): the top bar carries a quick search and, in Nexora, a "Tạo mới" menu.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from './AppIcon'
import { menuItem, popover } from '../settings/ui'
import { cx } from '../ui/tw'

type Icon = Parameters<typeof AppIcon>[0]['name']
export type Screen = { key: string; label: string; icon: Icon; note: string; open: () => void }
type Person = { uuid: string; name: string; note: string }
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

/** Tìm nhanh: every screen the menu shows, and people by name or code. Ctrl K / ⌘K opens it. */
export function QuickFind({ screens, onPerson }: { screens: Screen[]; onPerson?: (uuid: string) => void }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [people, setPeople] = useState<Person[]>([]), [at, setAt] = useState(0)
  const box = useRef<HTMLInputElement>(null), back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true) } }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  useEffect(() => { if (open) box.current?.focus(); else { setQ(''); setPeople([]); setAt(0) } }, [open])
  const word = q.trim()
  useEffect(() => {
    if (!open || !onPerson || word.length < 2) { setPeople([]); return }
    let live = true
    const wait = window.setTimeout(() => api.allEmployees(word).then(rows => { if (live) setPeople(rows.slice(0, 6).map(e => ({ uuid: e.uuid, name: e.display_name || e.employee_code, note: [e.employee_code, e.team_name].filter(Boolean).join(' · ') }))) }).catch(() => { if (live) setPeople([]) }), 200)
    return () => { live = false; window.clearTimeout(wait) }
  }, [open, word, onPerson])
  const rows = useMemo(() => [
    ...screens.filter(s => !word || fold(s.label).includes(fold(word))).map(s => ({ key: `s-${s.key}`, icon: s.icon, label: s.label, note: s.note, run: s.open })),
    ...people.map(p => ({ key: `p-${p.uuid}`, icon: 'people' as Icon, label: p.name, note: p.note, run: () => onPerson?.(p.uuid) })),
  ], [screens, people, word, onPerson])
  const close = () => { setOpen(false); back.current?.focus() }
  const pick = (run: () => void) => { setOpen(false); run() }
  return <>
    <button ref={back} type="button" className="dx-find" aria-label="Tìm nhanh" aria-haspopup="dialog" onClick={() => setOpen(true)}><AppIcon name="search" size={16}/><span>Tìm màn, nhân sự…</span><kbd>Ctrl K</kbd></button>
    {open && <div className="tw fixed inset-0 z-[120] grid items-start justify-items-center bg-black/35 px-3 pt-[12vh]" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div role="dialog" aria-modal="true" aria-label="Tìm nhanh" className="w-full max-w-[520px] overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-pop"
        onKeyDown={e => {
          if (e.key === 'Escape') close()
          else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(v => Math.min(rows.length - 1, v + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(v => Math.max(0, v - 1)) }
          else if (e.key === 'Enter' && rows[at]) pick(rows[at].run)
        }}>
        <label className="flex items-center gap-2.5 border-b border-line px-3.5 text-ink-3"><AppIcon name="search" size={17}/>
          <input ref={box} value={q} onChange={e => { setQ(e.target.value); setAt(0) }} placeholder="Gõ tên màn hoặc nhân sự" autoComplete="off" aria-label="Tìm nhanh" className="h-12 min-w-0 flex-1 border-0! bg-transparent! text-[15px] text-ink shadow-none! outline-none!"/></label>
        <div className="grid max-h-[52vh] gap-0.5 overflow-y-auto p-1.5">
          {rows.map((r, i) => <button key={r.key} type="button" onMouseEnter={() => setAt(i)} onClick={() => pick(r.run)} className={cx(menuItem, 'border-0', i === at ? 'bg-surface-2' : 'bg-transparent')}>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2 ring-1 ring-line ring-inset"><AppIcon name={r.icon} size={16}/></span>
            <span className="grid min-w-0 leading-tight"><b className="truncate text-sm font-semibold">{r.label}</b><small className="truncate text-xs text-ink-3">{r.note}</small></span>
          </button>)}
          {!rows.length && <p className="m-0 px-3 py-6 text-center text-sm text-ink-3">Không tìm thấy</p>}
        </div>
      </div>
    </div>}
  </>
}

/** Tạo mới (Nexora): the screens where one makes something, one tap from anywhere. */
export function QuickCreate({ items }: { items: { key: string; label: string; icon: Icon; open: () => void }[] }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <div ref={root} className="dx-create relative">
    <button type="button" className="dx-create-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}><AppIcon name="plus" size={16}/><span>Tạo mới</span></button>
    {open && <div role="menu" className={cx(popover, 'top-[calc(100%+8px)] right-0 grid w-[200px] gap-0.5 p-1.5')}>
      {items.map(i => <button key={i.key} type="button" role="menuitem" className={cx(menuItem, 'border-0 bg-transparent')} onClick={() => { setOpen(false); i.open() }}><span className="text-ink-2"><AppIcon name={i.icon} size={16}/></span>{i.label}</button>)}
    </div>}
  </div>
}
