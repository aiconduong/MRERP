import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactionKind, ReactionPerson } from '../types'
import { Avatar, Button, Notice, Skeleton } from '../ui/kit'
import { reactionOf, reactions } from './reactions'

const initials = (name: string) => (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()

/** User 22/12/2026: "phải xem được những ai react". Everyone who sees the post can open this list. */
export function ReactionPeople({ load, onClose }: { load: () => Promise<{ results: ReactionPerson[] }>; onClose: () => void }) {
  const [rows, setRows] = useState<ReactionPerson[] | null>(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<ReactionKind | null>(null)
  const close = useRef<HTMLButtonElement>(null)
  const dismiss = useRef(onClose)
  dismiss.current = onClose
  const loader = useRef(load)
  useEffect(() => {
    let live = true
    loader.current().then((data) => { if (live) setRows(data.results) }, (reason) => { if (live) setError(reason instanceof Error ? reason.message : 'Không tải được danh sách.') })
    const back = document.activeElement as HTMLElement | null
    close.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss.current() }
    document.addEventListener('keydown', onKey)
    return () => { live = false; document.removeEventListener('keydown', onKey); back?.focus() }
  }, [])
  const count = (value: ReactionKind) => rows?.filter((row) => row.kind === value).length ?? 0
  const tab = 'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full! px-3 text-[13px] font-semibold text-ink-2 tabular-nums hover:bg-surface-2 aria-pressed:bg-primary-transparent aria-pressed:text-primary'
  return createPortal(<div className="tw fixed inset-0 z-[1000] grid place-items-center bg-ink/40 p-4 max-sm:items-end" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="flex max-h-[min(560px,80vh)] w-full max-w-[420px] animate-pop-in flex-col rounded-2xl border border-line bg-surface text-ink shadow-pop" role="dialog" aria-modal="true" aria-label="Người đã thả cảm xúc">
      <header className="flex items-center justify-between gap-3 pt-3.5 pr-3 pl-5"><h2 className="text-base font-semibold">Cảm xúc</h2><Button ref={close} variant="ghost" size="sm" square icon="close" aria-label="Đóng" onClick={onClose}/></header>
      {rows && rows.length > 0 && <div className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2" role="group" aria-label="Lọc cảm xúc">
        <button type="button" className={tab} aria-pressed={kind === null} onClick={() => setKind(null)}>Tất cả {rows.length}</button>
        {reactions.filter((item) => count(item.value) > 0).map((item) => <button key={item.value} type="button" className={tab} aria-label={`${item.label} ${count(item.value)}`} aria-pressed={kind === item.value} onClick={() => setKind(item.value)}><span aria-hidden="true">{item.emoji}</span>{count(item.value)}</button>)}
      </div>}
      <div className="min-h-24 flex-1 overflow-y-auto px-3 py-2">
        {error && <Notice>{error}</Notice>}
        {!rows && !error && <div className="grid gap-3 p-2" aria-label="Đang tải"><Skeleton className="h-9"/><Skeleton className="h-9"/></div>}
        {rows?.length === 0 && <p className="p-4 text-center text-sm text-ink-3">Chưa có ai thả cảm xúc.</p>}
        <ul className="m-0 grid list-none p-0">{rows?.filter((row) => !kind || row.kind === kind).map((row) => <li key={row.employee_code} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
          <Avatar name={initials(row.display_name)} seed={row.employee_code} size={36}/>
          <span className="grid min-w-0 flex-1 leading-tight"><b className="truncate text-sm font-semibold">{row.display_name || row.employee_code}</b><small className="truncate text-xs text-ink-3">{row.team_name ?? row.employee_code}</small></span>
          <span role="img" aria-label={reactionOf(row.kind)?.label} className="text-lg leading-none">{reactionOf(row.kind)?.emoji}</span>
        </li>)}</ul>
      </div>
    </div>
  </div>, document.body)
}
