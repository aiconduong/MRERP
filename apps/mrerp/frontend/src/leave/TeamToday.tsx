// Team hôm nay (user, 24/12/2026): who of one's own Teams works or is off today. The server sends no reason and no clock time.
import { useCallback, useEffect, useState } from 'react'
import { request } from '../api'
import { Avatar, Button, EmptyState, Notice, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { FilterCards } from '../ui/FilterCards'

type State = 'in' | 'off' | 'wait'
type Mate = { id: string; name: string; code: string; team_ids: string[]; me: boolean; state: State; off: 'all' | 'am' | 'pm' | 'day' | null; remote: boolean }
type TeamDay = { date: string; teams: { id: string; name: string }[]; people: Mate[] }

const OFF = { all: 'Nghỉ cả ngày', am: 'Nghỉ buổi sáng', pm: 'Nghỉ buổi chiều', day: 'Ngày nghỉ' } as const
const LOOK: Record<State, { label: string; none: string; chip: string }> = {
  in: { label: 'Đi làm', none: 'Chưa ai chấm công', chip: 'bg-emerald-50 text-emerald-700' },
  off: { label: 'Nghỉ', none: 'Hôm nay không ai nghỉ', chip: 'bg-red-50 text-red-700' },
  wait: { label: 'Chưa chấm công', none: 'Mọi người đã chấm công', chip: 'bg-surface-2 text-ink-2' },
}
const ORDER: State[] = ['off', 'in', 'wait']
const initials = (name: string) => name.split(' ').filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase()

export function TeamToday() {
  const [data, setData] = useState<TeamDay | null>(null)
  const [error, setError] = useState('')
  const [pick, setPick] = useState<State | 'all'>('all')
  const load = useCallback(() => { setError(''); request<TeamDay>('/api/v1/attendance-clock/team-today/').then(setData).catch(e => setError(e instanceof Error ? e.message : 'Không tải được.')) }, [])
  useEffect(load, [load])

  if (error) return <div className="flex flex-wrap items-center gap-3"><Notice>{error}</Notice><Button size="sm" onClick={load}>Thử lại</Button></div>
  if (data && !data.teams.length) return <div className={surface}><EmptyState icon="people" title="Bạn chưa thuộc Team nào" /></div>
  const people = data?.people ?? [], of = (s: State) => people.filter(p => p.state === s)
  const shown = pick === 'all' ? ORDER.flatMap(of) : of(pick)
  const teamName = (p: Mate) => data!.teams.filter(t => p.team_ids.includes(t.id)).map(t => t.name).join(', ')
  return <>
    <FilterCards label="Lọc Team hôm nay" value={pick} loading={!data} onPick={setPick} options={[
      { key: 'all', label: 'Cả Team', unit: 'người', count: people.length },
      ...(['in', 'off', 'wait'] as const).map(s => ({ key: s, label: LOOK[s].label, unit: 'người', count: of(s).length }))]} />
    <div className={cx(surface, 'min-w-0 overflow-hidden')}>
      <div className="border-b border-line px-4 py-3 text-[13px] text-ink-3 tabular-nums max-sm:px-3"><b className="font-semibold text-ink">{pick === 'all' ? data?.teams.map(t => t.name).join(', ') ?? '' : LOOK[pick].label}</b>{data && ` · ${data.date.slice(8)}/${data.date.slice(5, 7)}`}</div>
      {!data ? <div className="grid gap-3 p-5">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-11 w-full" />)}</div>
        : !shown.length ? <EmptyState icon="people" title={pick === 'all' ? 'Team chưa có ai' : LOOK[pick].none} />
        : <ul className="m-0 -mb-px! grid list-none grid-cols-3 p-0 max-lg:grid-cols-2 max-sm:grid-cols-1">{shown.map(p => <li key={p.id} className="flex min-w-0 items-center gap-2.5 border-b border-line px-4 py-3">
          <Avatar name={initials(p.name)} seed={p.code} size={34} />
          <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-medium text-ink">{p.name}{p.me && <span className="font-normal text-ink-3"> (bạn)</span>}</b><small className="truncate text-xs text-ink-3">{data.teams.length > 1 ? teamName(p) : p.code}</small></span>
          <span className={cx('inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap', LOOK[p.state].chip)}>{p.off ? OFF[p.off] : p.state === 'in' && p.remote ? 'Làm remote' : LOOK[p.state].label}</span>
        </li>)}</ul>}
    </div>
  </>
}
