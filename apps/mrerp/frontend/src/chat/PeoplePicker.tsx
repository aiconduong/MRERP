import { useEffect, useState } from 'react'
import { Avatar, EmptyState, SearchField, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import { vnIncludes } from '../taskboard/shared'
import { chatApi, type ChatPerson } from './api'
import { initials } from './looks'

/** Search and tick people; `without` are the ones already in. */
export function PeoplePicker({ picked, onChange, without = [], children }: { picked: string[]; onChange: (codes: string[]) => void; without?: string[]; children?: React.ReactNode }) {
  const [people, setPeople] = useState<ChatPerson[] | null>(null)
  const [search, setSearch] = useState('')
  useEffect(() => { chatApi.people().then(setPeople).catch(() => setPeople([])) }, [])
  const shown = people?.filter(p => !without.includes(p.code) && (!search.trim() || vnIncludes(`${p.name} ${p.code}`, search)))
  return <>
    <div className="grid gap-3 px-5 pt-4"><SearchField autoFocus aria-label="Tìm người" placeholder="Tìm theo tên hoặc mã" value={search} onChange={e => setSearch(e.target.value)} />{children}</div>
    <ul className="m-0 min-h-48 list-none overflow-y-auto p-2 px-3">{!shown ? <li className="p-3"><Skeleton className="h-9 w-full" /></li> : !shown.length ? <li><EmptyState icon="search" title="Không có ai phù hợp" /></li> : shown.map(p => { const on = picked.includes(p.code)
      return <li key={p.code}><label className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors', on ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>
        <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={on} onChange={() => onChange(on ? picked.filter(x => x !== p.code) : [...picked, p.code])} />
        <Avatar name={initials(p.name)} seed={p.code} size={32} /><span className="grid min-w-0 flex-1"><b className="truncate text-sm font-medium text-ink">{p.name}</b><small className="truncate text-xs text-ink-3">{p.title}</small></span></label></li> })}</ul>
  </>
}
