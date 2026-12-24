import { useEffect, useId, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { Button, Select } from '../ui/kit'

export type LeaveTimeRange = {
  start_date: string
  end_date: string
  start_period: 'am' | 'pm'
  end_period: 'am' | 'pm'
}

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const dateLabel = (date: string) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const isoDate = (date: Date) => date.toISOString().slice(0, 10)
function shiftMonth(month: string, amount: number) {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + amount)
  return isoDate(date).slice(0, 7)
}

function describeTime(value: LeaveTimeRange) {
  if (!value.start_date || !value.end_date) return 'Chọn ngày hoặc khoảng ngày'
  const fullDay = value.start_period === 'am' && value.end_period === 'pm'
  if (value.start_date === value.end_date) {
    return `${dateLabel(value.start_date)} · ${fullDay ? 'Cả ngày' : value.start_period === 'am' ? 'Buổi sáng' : 'Buổi chiều'}`
  }
  if (fullDay) return `${dateLabel(value.start_date)} – ${dateLabel(value.end_date)} · Cả ngày`
  return `${dateLabel(value.start_date)} ${value.start_period === 'am' ? 'sáng' : 'chiều'} → ${dateLabel(value.end_date)} ${value.end_period === 'am' ? 'sáng' : 'chiều'}`
}

export function LeaveTimeField({ value, onChange, disabled = false, error = '' }: {
  value: LeaveTimeRange
  onChange: (value: LeaveTimeRange) => void
  disabled?: boolean
  error?: string
}) {
  const id = useId()
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const monthInput = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [month, setMonth] = useState((value.start_date || today()).slice(0, 7))
  const [awaitingEnd, setAwaitingEnd] = useState(false)
  const [focusedDate, setFocusedDate] = useState(value.start_date || today())
  const multipleDays = draft.start_date !== draft.end_date
  const fullDay = draft.start_period === 'am' && draft.end_period === 'pm'
  const first = new Date(`${month}-01T00:00:00Z`)
  const days = new Date(first)
  days.setUTCMonth(days.getUTCMonth() + 1, 0)
  const daysInMonth = days.getUTCDate()
  const offset = (first.getUTCDay() + 6) % 7

  useEffect(() => {
    if (!open) return
    monthInput.current?.focus()
    const dismiss = (event: PointerEvent) => {
      if (wrapper.current?.querySelector('[role=combobox][aria-expanded=true]')) return
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  function toggle() {
    if (open) { close(); return }
    const date = value.start_date || today()
    setDraft(value)
    setMonth(date.slice(0, 7))
    setFocusedDate(date)
    setAwaitingEnd(false)
    setOpen(true)
  }

  function selectDate(date: string) {
    setFocusedDate(date)
    if (awaitingEnd && date >= draft.start_date) {
      setDraft({ ...draft, end_date: date, ...(date !== draft.start_date ? { start_period: 'am' as const, end_period: 'pm' as const } : {}) })
      setAwaitingEnd(false)
    } else {
      setDraft({ start_date: date, end_date: date, start_period: 'am', end_period: 'pm' })
      setAwaitingEnd(true)
    }
  }

  function changeMonth(next: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(next) || next < '0001-01') return
    setMonth(next)
    setFocusedDate(`${next}-01`)
  }

  function moveDay(event: React.KeyboardEvent<HTMLButtonElement>, date: string) {
    const shifts: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (!(event.key in shifts)) return
    event.preventDefault()
    const next = new Date(`${date}T00:00:00Z`)
    next.setUTCDate(next.getUTCDate() + shifts[event.key])
    if (next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return
    const iso = isoDate(next)
    setMonth(iso.slice(0, 7))
    setFocusedDate(iso)
    requestAnimationFrame(() => wrapper.current?.querySelector<HTMLButtonElement>(`[data-leave-date="${iso}"]`)?.focus())
  }

  const navButton = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-ctl border border-line bg-surface text-ink-2 hover:enabled:bg-surface-2 hover:enabled:text-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-ring focus-visible:outline-none'
  return <div className="leave-time-field grid min-w-0 gap-1.5" ref={wrapper} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  }}>
    <span className="text-[13px] font-medium text-ink" id={`${id}-label`}>Thời gian nghỉ</span>
    <button type="button" ref={trigger} data-leave-time-trigger aria-label="Thời gian nghỉ" aria-expanded={open}
      aria-controls={`${id}-picker`} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={!!error}
      className={cx('flex h-10 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-ctl! border bg-surface px-3 text-left text-sm shadow-xs transition-[border-color,box-shadow] duration-150 focus-visible:shadow-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-60',
        error ? 'border-danger' : open ? 'border-primary shadow-ring' : 'border-line-2 hover:enabled:border-ink-3',
        value.start_date ? 'font-medium text-ink' : 'text-ink-3')} disabled={disabled} onClick={toggle}>
      <span className={value.start_date ? 'text-primary' : 'text-ink-3'}><AppIcon name="calendar" size={16} /></span><span className="min-w-0 flex-1 truncate tabular-nums">{describeTime(value)}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className="shrink-0 text-ink-3"><path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} /></svg>
    </button>
    {error && <p className="m-0 text-[13px] text-danger" id={`${id}-error`} role="alert">{error}</p>}
    {open && <section className="mt-1 grid min-w-0 animate-pop-in gap-3 rounded-card border border-line bg-surface p-3 shadow-pop" id={`${id}-picker`} aria-label="Chọn thời gian nghỉ">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" className={navButton} aria-label="Tháng trước" disabled={month === '0001-01'} onClick={() => changeMonth(shiftMonth(month, -1))}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
        </button>
        <input ref={monthInput} type="month" min="0001-01" max="9999-12" aria-label="Tháng chọn nghỉ" value={month} onChange={event => changeMonth(event.target.value)} className="h-9 min-w-0 flex-1 rounded-ctl! border border-transparent! bg-transparent px-1 text-center text-sm font-semibold text-ink tabular-nums outline-none! hover:bg-surface-2 focus:border-primary! focus:shadow-ring" />
        <button type="button" className={navButton} aria-label="Tháng sau" disabled={month === '9999-12'} onClick={() => changeMonth(shiftMonth(month, 1))}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-ink-3" aria-hidden="true">{weekdays.map(day => <span key={day} className={cx('py-1', day === 'CN' && 'text-danger/80')}>{day}</span>)}</div>
      <div className="-mt-2 grid grid-cols-7 gap-1 text-center tabular-nums" role="group" aria-label="Ngày nghỉ">
        {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} />)}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, '0')}`
          const edge = date === draft.start_date || date === draft.end_date
          const selected = !!draft.start_date && date >= draft.start_date && date <= draft.end_date
          const current = date === today()
          return <button key={date} type="button" data-leave-date={date} aria-label={`Chọn ngày ${dateLabel(date)}`} aria-pressed={selected}
            aria-current={current ? 'date' : undefined} tabIndex={date === focusedDate ? 0 : -1}
            className={cx('relative h-9 min-w-0 cursor-pointer rounded-lg! text-[13px] transition-colors duration-100 focus-visible:shadow-ring focus-visible:outline-none',
              edge ? 'bg-primary font-semibold text-white hover:bg-primary-hover' : selected ? 'bg-primary-transparent font-medium text-primary' : 'text-ink hover:bg-surface-2',
              current && !edge && 'font-semibold ring-1 ring-line-2 ring-inset')}
            onClick={() => selectDate(date)} onKeyDown={event => moveDay(event, date)}>{index + 1}</button>
        })}
      </div>
      <p className="text-xs text-ink-3">Chọn một ngày; chọn thêm ngày kết thúc nếu nghỉ nhiều ngày.</p>
      {!multipleDays ? <div className="grid grid-cols-3 gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5" role="group" aria-label="Buổi nghỉ">
        {([{ label: 'Cả ngày', start: 'am', end: 'pm' }, { label: 'Buổi sáng', start: 'am', end: 'am' }, { label: 'Buổi chiều', start: 'pm', end: 'pm' }] as const).map(period => {
          const pressed = draft.start_period === period.start && draft.end_period === period.end
          return <button key={period.label} type="button" disabled={!draft.start_date} aria-pressed={pressed}
            className={cx('h-8 min-w-0 cursor-pointer rounded-md! px-1 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-ring focus-visible:outline-none', pressed ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:enabled:text-ink')}
            onClick={() => setDraft({ ...draft, start_period: period.start, end_period: period.end })}>{period.label}</button>
        })}
      </div> : <details className="group rounded-ctl border border-line text-[13px]" open={!fullDay || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 font-medium text-ink [&::-webkit-details-marker]:hidden"><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Chọn buổi đầu / cuối <span className="font-normal text-ink-3">(nếu nghỉ nửa ngày)</span></summary>
        <div className="grid grid-cols-2 gap-3 border-t border-line px-3 py-3 max-sm:grid-cols-1"><label className="grid min-w-0 gap-1.5 text-xs font-medium text-ink-2">Ngày đầu · {dateLabel(draft.start_date)}<Select className="h-9 w-full min-w-0 cursor-pointer rounded-ctl! border border-line-2! bg-surface px-2 text-[13px] text-ink outline-none! focus:border-primary! focus:shadow-ring" aria-label="Buổi bắt đầu nghỉ" value={draft.start_period} onChange={event => setDraft({ ...draft, start_period: event.target.value as 'am' | 'pm' })}><option value="am">Từ buổi sáng</option><option value="pm">Từ buổi chiều</option></Select></label>
          <label className="grid min-w-0 gap-1.5 text-xs font-medium text-ink-2">Ngày cuối · {dateLabel(draft.end_date)}<Select className="h-9 w-full min-w-0 cursor-pointer rounded-ctl! border border-line-2! bg-surface px-2 text-[13px] text-ink outline-none! focus:border-primary! focus:shadow-ring" aria-label="Buổi kết thúc nghỉ" value={draft.end_period} onChange={event => setDraft({ ...draft, end_period: event.target.value as 'am' | 'pm' })}><option value="pm">Hết buổi chiều</option><option value="am">Hết buổi sáng</option></Select></label></div>
      </details>}
      <p className="rounded-ctl bg-surface-2 px-3 py-2 text-[13px] font-medium text-ink tabular-nums" aria-live="polite">{describeTime(draft)}</p>
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={close}>Hủy</Button>
        <Button size="sm" variant="primary" disabled={!draft.start_date || !draft.end_date} onClick={() => { onChange(draft); close() }}>Xong</Button>
      </div>
    </section>}
  </div>
}
