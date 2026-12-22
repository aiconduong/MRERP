// The round tick and the repeat of a task, after Microsoft To Do. The repeat is the one of Lịch.
import { useEffect, useRef, useState } from 'react'
import { WEEKDAYS, WEEKDAYS_LONG, parseDate, recurrenceLabel } from '../calendar/calendarUtils'
import type { Recurrence } from '../calendar/types'
import { ICON, P } from '../docs/sharing'
import { cx } from '../ui/tw'
import type { TaskRepeat } from './api'

const REPEAT = 'M17 2l4 4-4 4M3 11v-1a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 01-4 4H3'
export const repeatLabel = (r: TaskRepeat) => recurrenceLabel(r, r.since).replace(/^Hằng tuần vào (?=T\d|CN)/, '')

export function Tick({ done, text, onClick }: { done: boolean; text: string; onClick?: () => void }) {
  return <button type="button" role="checkbox" aria-checked={done} aria-label={text} disabled={!onClick} onClick={onClick} className="group/tick -m-1.5 grid size-8 shrink-0 place-items-center rounded-full enabled:cursor-pointer">
    <span className={cx('grid size-5 place-items-center rounded-full border-[1.5px] transition-colors', done ? 'border-primary bg-primary text-white' : 'border-ink-3 text-primary')}>
      <span className={cx('transition-opacity', done ? 'opacity-100' : 'opacity-0 group-enabled/tick:group-hover/tick:opacity-100')}>{P(ICON.check, 12)}</span></span>
  </button>
}

/** The choices themselves; `onDone` is called once nothing more is to be chosen. */
export function RepeatOptions({ start, value, onChange, onDone }: { start: string; value: TaskRepeat | null; onChange: (r: TaskRepeat | null) => void; onDone: () => void }) {
  const day = parseDate(start)
  const pick = (freq: Recurrence['freq'] | null) => {
    onChange(freq ? { freq, since: start, ...(freq === 'days' ? { days: value?.days?.length ? value.days : [1, 2, 3, 4, 5, 6] } : {}) } : null)
    if (freq !== 'days') onDone()
  }
  const options: [Recurrence['freq'] | null, string][] = [[null, 'Không lặp lại'], ['daily', 'Hằng ngày'], ['days', 'Theo thứ trong tuần'], ['weekly', `Hằng tuần vào ${WEEKDAYS_LONG[day.getDay()].toLowerCase()}`], ['monthly', `Hằng tháng vào ngày ${day.getDate()}`]]
  return <>
      {options.map(([freq, text]) => { const on = (value?.freq ?? null) === freq
        return <button key={text} type="button" aria-pressed={on} onClick={() => pick(freq)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-ink hover:bg-surface-2"><span className="flex-1">{text}</span>{on && <span className="text-primary">{P(ICON.check, 14)}</span>}</button> })}
      {value?.freq === 'days' && <span role="group" aria-label="Lặp vào các thứ" className="flex justify-between px-1.5 pt-1 pb-1.5">{[1, 2, 3, 4, 5, 6, 0].map((x) => {
        const on = !!value.days?.includes(x), days = on ? value.days!.filter((y) => y !== x) : [...(value.days ?? []), x]
        return <button key={x} type="button" aria-pressed={on} aria-label={WEEKDAYS_LONG[x]} disabled={on && !days.length} onClick={() => onChange({ ...value, days })}
          className={cx('grid size-[30px] cursor-pointer place-items-center rounded-full border text-[11px] font-semibold', on ? 'border-primary bg-primary text-white' : 'border-line-2 bg-surface text-ink-2')}>{WEEKDAYS[x]}</button> })}</span>}
  </>
}

export function RepeatPick({ start, value, onChange, named }: { named?: boolean; start: string; value: TaskRepeat | null; onChange: (r: TaskRepeat | null) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [open])
  const name = value ? `Lặp lại: ${repeatLabel(value)}` : 'Lặp lại'
  return <span ref={box} className="relative shrink-0" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) } }}>
    <button type="button" title={name} aria-label={name} aria-haspopup="true" aria-expanded={open}
      onClick={() => setOpen(!open)}
      className={cx('inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg hover:bg-surface', named ? 'border border-line-2 bg-surface px-2.5 text-[13px] font-medium' : 'w-8', value ? 'text-primary' : 'text-ink-3 hover:text-ink')}>{P(REPEAT, 15)}{named && (value ? repeatLabel(value) : 'Lặp lại')}</button>
    {open && <span role="group" aria-label="Chọn cách lặp lại" className="absolute top-9 right-0 z-30 grid w-64 gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
      <RepeatOptions start={start} value={value} onChange={onChange} onDone={() => setOpen(false)}/>
    </span>}
  </span>
}
