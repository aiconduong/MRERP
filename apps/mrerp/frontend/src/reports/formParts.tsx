// What every report form is made of: one line saying where the period stands, a strip of periods, numbered steps, and the people it goes to.
import type { ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { DocPerson } from '../docs/api'
import { PersonSearch } from '../docs/sharing'
import { Avatar } from '../taskboard/shared'
import type { TbPerson } from '../taskboard/types'
import { cx } from '../ui/tw'
import type { ReportKind } from './api'
import type { DeskPerson, DeskState } from './deskApi'
import { DOT, stateText } from './deskParts'
import { periodLabel, startOf, step, today } from './period'

export type IconName = Parameters<typeof AppIcon>[0]['name']
const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], PAGE = 6
const TONE: Record<DeskState, string> = { due: 'bg-warning-transparent text-warning', missing: 'bg-danger-transparent text-danger', sent: 'bg-success-transparent text-success', late: 'bg-warning-transparent text-warning', off: 'bg-surface-2 text-ink-3', none: 'bg-primary-transparent text-primary' }

export const StatusLine = ({ icon, text, state, children }: { icon: IconName; text: string; state: DeskState; children?: ReactNode }) => <div className="flex flex-wrap items-center gap-3">
  <span aria-hidden="true" className={cx('grid size-11 shrink-0 place-items-center rounded-full', TONE[state])}><AppIcon name={icon} size={20}/></span>
  <h2 className="min-w-0 flex-1 text-[17px] leading-6 font-semibold text-balance text-ink">{text}</h2>
  {children}
</div>

/** Days show the week from Monday to Sunday; weeks and months show six at a time, the running one last. */
function cells(kind: ReportKind, start: string): string[] {
  if (kind === 'day') { const monday = startOf('week', start); return Array.from({ length: 7 }, (_, i) => step('day', monday, i)) }
  let last = startOf(kind, today())
  while (step(kind, last, -PAGE) >= start) last = step(kind, last, -PAGE)
  return Array.from({ length: PAGE }, (_, i) => step(kind, last, i - PAGE + 1))
}
const dm = (d: string) => `${+d.slice(8)}/${+d.slice(5, 7)}`
function cellText(kind: ReportKind, d: string, now: boolean): [string, string] {
  if (kind === 'day') return [now ? 'Nay' : WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()], String(+d.slice(8))]
  if (kind === 'week') return [now ? 'Tuần này' : 'Tuần', `${dm(d)}–${dm(step('day', d, 6))}`]
  return [now ? 'Tháng này' : d.slice(0, 4), `Tháng ${+d.slice(5, 7)}`]
}
/** The periods at a glance: a dot each, the one being read is ringed. */
export function PeriodStrip({ kind, start, states, onMove }: { kind: ReportKind; start: string; states: Map<string, DeskState>; onMove: (d: string) => void }) {
  const now = startOf(kind, today()), list = cells(kind, start), go = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35'
  const word = { day: 'Chọn ngày', week: 'Chọn tuần', month: 'Chọn tháng' }[kind], page = kind === 'day' ? 'Tuần' : 'Các kỳ', after = step(kind, list.at(-1)!, 1)
  return <nav aria-label={word} className="flex items-center gap-1">
    <button type="button" aria-label={`${page} trước`} className={go} onClick={() => onMove(step(kind, list[0], -1))}><AppIcon name="chevronLeft" size={16}/></button>
    <ul className={cx('flex flex-1 items-stretch justify-between gap-1 sm:gap-1.5', kind !== 'day' && 'max-sm:grid max-sm:grid-cols-3')}>
      {list.map((d) => { const state = states.get(d), on = d === start, [top, main] = cellText(kind, d, d === now)
        return <li key={d} className="min-w-0 flex-1"><button type="button" disabled={d > now} aria-current={on ? 'date' : undefined} aria-label={`${periodLabel(kind, d)}${state && state !== 'none' ? `, ${stateText(state)}` : ''}`} onClick={() => onMove(d)}
          className={cx('grid w-full cursor-pointer justify-items-center gap-0.5 rounded-lg border px-1 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40', on ? 'border-primary bg-primary-transparent' : 'border-transparent hover:bg-surface-2')}>
          <span className={cx('text-[11px] font-medium', on ? 'text-primary' : 'text-ink-3')}>{top}</span>
          <span className={cx('text-sm font-semibold whitespace-nowrap text-ink tabular-nums', kind === 'week' && 'max-sm:text-xs max-sm:leading-5')}>{main}</span>
          <span aria-hidden="true" className={cx('size-1.5 rounded-full', state ? DOT[state] : 'bg-transparent')}/></button></li> })}
    </ul>
    <button type="button" aria-label={`${page} sau`} className={go} disabled={after > now} onClick={() => onMove(kind === 'day' ? after : [step(kind, after, PAGE - 1), now].sort()[0])}><AppIcon name="chevronRight" size={16}/></button>
  </nav>
}

export const Step = ({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) => <section aria-label={title} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 gap-y-2">
  <span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-primary-transparent text-[13px] font-semibold text-primary tabular-nums">{n}</span>
  <h3 className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 text-sm font-semibold text-ink">{title}{hint && <span className="text-xs font-normal text-ink-3 tabular-nums">{hint}</span>}</h3>
  <div className="col-start-2 min-w-0">{children}</div>
</section>

/** The people a report goes to. `label`: someone who always receives it, and why. */
export function Recipients({ to, me, people, picking, setPicking, full, onAdd, onDrop }: { to: (DeskPerson & { fixed?: boolean; label?: string })[]; me: string; people: TbPerson[]; picking: boolean; setPicking: (v: boolean) => void; full?: boolean; onAdd: (id: string) => void; onDrop: (id: string) => void }) {
  return <>
    <ul className="flex flex-wrap items-center gap-2" aria-label="Người nhận">
      {to.map((x) => <li key={x.id} className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-line bg-surface-2 py-1 pr-1.5 pl-1">
        <Avatar name={x.full_name} seed={x.username} size={26}/><span className="min-w-0 truncate text-[13px] font-medium text-ink">{x.full_name}</span>
        {x.fixed ? <span className="mr-1.5 inline-flex items-center gap-1 text-xs text-ink-3"><AppIcon name="lock" size={12}/>{x.label ?? 'Leader'}</span>
          : <button type="button" aria-label={`Bỏ ${x.full_name}`} onClick={() => onDrop(x.id)} className="grid size-6 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-line hover:text-danger"><AppIcon name="close" size={13}/></button>}</li>)}
      {!full && !picking && <li><button type="button" onClick={() => setPicking(true)} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-line-2 px-3 text-[13px] font-medium text-ink-2 hover:border-primary hover:text-primary"><AppIcon name="plus" size={14}/>Thêm người</button></li>}
    </ul>
    {picking && <div className="mt-2 flex items-start gap-2"><div className="min-w-0 flex-1"><PersonSearch id="report-to" people={people as unknown as DocPerson[]} taken={[me, ...to.map((x) => x.id)]} onPick={(x) => { setPicking(false); onAdd(x.id) }}/></div>
      <button type="button" onClick={() => setPicking(false)} className="h-9 cursor-pointer rounded-lg px-3 text-[13px] font-medium text-ink-2 hover:bg-surface-2">Xong</button></div>}
  </>
}
