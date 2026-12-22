/* Calendar views as work.mrecom Views.jsx: Tháng (6×7 grid) and Ngày/Tuần (52px per hour). */
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { CalIcon } from './icons'
import type { CalendarEvent } from './types'
import { EVENT_COLOR_FALLBACK, WEEKDAYS, dateStr, fmtTime, layoutOverlaps, monthGrid, pad, sameDay, segmentForDay, withAlpha, type Segment } from './calendarUtils'

export const HOUR_H = 52
const ink = 'var(--color-ink)'

const byDay = (events: CalendarEvent[], day: Date) => {
  const out: Segment[] = []
  for (const ev of events) { const seg = segmentForDay(ev, day); if (seg) out.push(seg) }
  return out
}

function Chip({ ev, onClick, showTime, compact }: { ev: CalendarEvent; onClick: (ev: CalendarEvent) => void; showTime?: boolean; compact?: boolean }) {
  const color = ev.type_color || EVENT_COLOR_FALLBACK
  const declined = ev.my_status === 'declined'
  return <button type="button" title={ev.title} onClick={event => { event.stopPropagation(); onClick(ev) }}
    className={cx('flex w-full cursor-pointer items-center gap-1 truncate rounded px-1.5 py-[2px] text-left text-[11.5px] leading-[1.35] transition hover:brightness-95', declined && 'line-through opacity-50')}
    style={{ background: withAlpha(color, 0.16), borderLeft: `3px solid ${color}`, color: ink }}>
    {showTime && !ev.all_day && <span className="shrink-0 font-semibold" style={{ color }}>{fmtTime(ev.start_at)}</span>}
    <span className="truncate">{ev.title}</span>
    {!compact && ev.meeting_link && <span className="shrink-0 text-ink-3"><CalIcon name="video" size={11}/></span>}
  </button>
}

/* ───────────────────────── THÁNG ───────────────────────── */
export function MonthView({ anchor, events, onDayClick, onEventClick, onMore }: { anchor: Date; events: CalendarEvent[]; onDayClick: (day: string) => void; onEventClick: (ev: CalendarEvent) => void; onMore: (day: string) => void }) {
  const days = monthGrid(anchor)
  const today = new Date()
  const MAX = 3
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <div className="sticky top-0 z-10 grid shrink-0 grid-cols-7 border-b border-line bg-surface">
      {WEEKDAYS.map(w => <div key={w} className="py-2 text-center text-xs font-semibold text-ink-3">{w}</div>)}
    </div>
    <div className="grid min-h-[520px] flex-1 grid-cols-7 grid-rows-6">
      {days.map((d, i) => {
        const list = byDay(events, d).sort((a, b) => (Number(b.ev.all_day) - Number(a.ev.all_day)) || a.ev.start_at.localeCompare(b.ev.start_at))
        const inMonth = d.getMonth() === anchor.getMonth()
        const isToday = sameDay(d, today)
        return <div key={i} onClick={() => onDayClick(dateStr(d))} data-day={dateStr(d)}
          className={cx('min-h-[88px] cursor-pointer overflow-hidden border-r border-b border-line p-1 transition-colors hover:bg-surface-2', !inMonth && 'bg-surface-2/60', i % 7 === 6 && 'border-r-0')}>
          <div className="mb-0.5 flex justify-center">
            <span className={cx('grid size-6 place-items-center rounded-full text-xs', isToday ? 'bg-primary font-semibold text-white' : inMonth ? 'text-ink' : 'text-ink-3')}>{d.getDate()}</span>
          </div>
          <div className="grid gap-0.5">
            {list.slice(0, MAX).map(({ ev }) => <Chip key={ev.id + ev.start_at} ev={ev} onClick={onEventClick} showTime compact/>)}
            {list.length > MAX && <button type="button" onClick={event => { event.stopPropagation(); onMore(dateStr(d)) }} className="w-full cursor-pointer px-1.5 text-left text-[11px] font-medium text-primary hover:underline">+{list.length - MAX} nữa</button>}
          </div>
        </div>
      })}
    </div>
  </div>
}

/* ───────────────────────── NGÀY / TUẦN ───────────────────────── */
export function TimeGridView({ days, events, onSlotClick, onAllDayClick, onEventClick }: { days: Date[]; events: CalendarEvent[]; onSlotClick: (startAt: string) => void; onAllDayClick: (day: string) => void; onEventClick: (ev: CalendarEvent) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => new Date())
  const [gutter, setGutter] = useState(6)
  const today = new Date()

  // The header row lines up with the hour grid: pad it by the grid's scrollbar width.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setGutter(el.offsetWidth - el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(t) }, [])
  // First paint: scroll to 07:00, or one hour before now when today is on screen.
  const firstKey = dateStr(days[0]), hasToday = days.some(d => sameDay(d, today))
  useEffect(() => {
    if (!scrollRef.current) return
    const h = hasToday ? Math.max(0, new Date().getHours() - 1) : 7
    scrollRef.current.scrollTop = h * HOUR_H
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, days.length])

  const cols = days.map(d => {
    const segs = byDay(events, d)
    return { d, allDay: segs.filter(s => s.ev.all_day), timed: layoutOverlaps(segs.filter(s => !s.ev.all_day)) }
  })
  const maxAllDay = Math.max(1, ...cols.map(c => c.allDay.length))
  const gridCols = { gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }

  const slotFromClick = (event: MouseEvent<HTMLDivElement>, d: Date) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const min = Math.max(0, Math.min(23 * 60 + 30, Math.floor(((event.clientY - rect.top) / HOUR_H) * 60 / 30) * 30))
    onSlotClick(`${dateStr(d)}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`)
  }

  return <div className="flex min-h-0 flex-1 flex-col">
    {/* Column heads + all-day row */}
    <div className="shrink-0 border-b border-line" style={{ paddingRight: gutter }}>
      <div className="grid" style={gridCols}>
        <div className="flex items-end justify-center pb-1 text-[10px] text-ink-3">GMT+7</div>
        {days.map((d, i) => {
          const isToday = sameDay(d, today)
          return <div key={i} className="border-l border-line px-2 py-2">
            <div className={cx('text-xs', isToday ? 'font-semibold text-primary' : 'text-ink-3')}>{WEEKDAYS[d.getDay()]}</div>
            <div className={cx('text-xl leading-tight', isToday ? 'font-semibold text-primary' : 'text-ink')}>{d.getDate()}</div>
          </div>
        })}
      </div>
      <div className="grid border-t border-line" style={gridCols}>
        <div className="flex items-center justify-center text-[10px] text-ink-3">Cả ngày</div>
        {cols.map((c, i) => <div key={i} onClick={() => onAllDayClick(dateStr(c.d))} className="grid cursor-pointer content-start gap-0.5 border-l border-line p-0.5 hover:bg-surface-2" style={{ minHeight: 8 + maxAllDay * 20 }}>
          {c.allDay.map(({ ev }) => <Chip key={ev.id + ev.start_at} ev={ev} onClick={onEventClick} compact/>)}
        </div>)}
      </div>
    </div>

    {/* Hour grid */}
    <div ref={scrollRef} className="relative flex-1 overflow-y-auto">
      <div className="relative grid" style={{ ...gridCols, height: 24 * HOUR_H }}>
        <div className="relative">
          {Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-ink-3 tabular-nums" style={{ top: h * HOUR_H }}>{h === 0 ? '' : `${pad(h)}:00`}</div>)}
        </div>
        {cols.map((c, i) => {
          const isToday = sameDay(c.d, today)
          return <div key={i} className="relative cursor-pointer border-l border-line" onClick={event => slotFromClick(event, c.d)}>
            {Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute right-0 left-0 border-t border-line/70" style={{ top: h * HOUR_H }}/>)}
            {c.timed.map(({ ev, startMin, endMin, col, cols: n }) => {
              const color = ev.type_color || EVENT_COLOR_FALLBACK
              const height = Math.max(((endMin - startMin) / 60) * HOUR_H - 2, 20)
              const declined = ev.my_status === 'declined'
              return <button key={ev.id + ev.start_at + '_' + startMin} type="button" title={ev.title} onClick={event => { event.stopPropagation(); onEventClick(ev) }}
                className={cx('absolute cursor-pointer overflow-hidden rounded-md px-1.5 py-1 text-left shadow-xs transition hover:brightness-95', declined && 'opacity-50')}
                style={{ top: (startMin / 60) * HOUR_H + 1, height, left: `calc(${(col / n) * 100}% + 1px)`, width: `calc(${100 / n}% - 3px)`, background: withAlpha(color, 0.18), borderLeft: `3px solid ${color}`, color: ink }}>
                <div className={cx('text-[11.5px] leading-tight font-semibold', height < 34 ? 'truncate' : 'line-clamp-2', declined && 'line-through')}>{ev.title}</div>
                {height >= 38 && <div className="mt-0.5 flex items-center gap-1 text-[10.5px] text-ink-2 tabular-nums">{fmtTime(ev.start_at)} – {fmtTime(ev.end_at)}{ev.attachment_count > 0 && <AppIcon name="paperclip" size={10}/>}</div>}
                {height >= 58 && ev.location && <div className="truncate text-[10.5px] text-ink-3">{ev.location}</div>}
              </button>
            })}
            {isToday && <div className="pointer-events-none absolute right-0 left-0 z-10" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_H }}>
              <div className="h-px bg-danger"/><div className="absolute -top-[3px] -left-1 size-[7px] rounded-full bg-danger"/>
            </div>}
          </div>
        })}
      </div>
    </div>
  </div>
}
