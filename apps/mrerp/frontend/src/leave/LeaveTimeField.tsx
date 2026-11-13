import { useEffect, useId, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import './leave-time-field.css'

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

  return <div className="leave-time-field" ref={wrapper} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  }}>
    <span className="leave-time-field__label" id={`${id}-label`}>Thời gian nghỉ</span>
    <button type="button" ref={trigger} data-leave-time-trigger aria-label="Thời gian nghỉ" aria-expanded={open}
      aria-controls={`${id}-picker`} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={!!error}
      className={`leave-time-field__trigger ${value.start_date ? 'has-value' : ''}`} disabled={disabled} onClick={toggle}>
      <AppIcon name="calendar" /><span>{describeTime(value)}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} /></svg>
    </button>
    {error && <p className="leave-time-field__error" id={`${id}-error`} role="alert">{error}</p>}
    {open && <section className="leave-time-picker" id={`${id}-picker`} aria-label="Chọn thời gian nghỉ">
      <div className="leave-time-picker__month">
        <button type="button" aria-label="Tháng trước" disabled={month === '0001-01'} onClick={() => changeMonth(shiftMonth(month, -1))}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
        </button>
        <input ref={monthInput} type="month" min="0001-01" max="9999-12" aria-label="Tháng chọn nghỉ" value={month} onChange={event => changeMonth(event.target.value)} />
        <button type="button" aria-label="Tháng sau" disabled={month === '9999-12'} onClick={() => changeMonth(shiftMonth(month, 1))}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      </div>
      <div className="leave-time-picker__weekdays" aria-hidden="true">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
      <div className="leave-time-picker__days" role="group" aria-label="Ngày nghỉ">
        {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} />)}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, '0')}`
          const edge = date === draft.start_date || date === draft.end_date
          const selected = !!draft.start_date && date >= draft.start_date && date <= draft.end_date
          return <button key={date} type="button" data-leave-date={date} aria-label={`Chọn ngày ${dateLabel(date)}`} aria-pressed={selected}
            aria-current={date === today() ? 'date' : undefined} tabIndex={date === focusedDate ? 0 : -1}
            className={`${selected ? 'is-selected' : ''} ${edge ? 'is-endpoint' : ''}`}
            onClick={() => selectDate(date)} onKeyDown={event => moveDay(event, date)}>{index + 1}</button>
        })}
      </div>
      <p className="leave-time-picker__hint">Chọn một ngày; chọn thêm ngày kết thúc nếu nghỉ nhiều ngày.</p>
      {!multipleDays ? <div className="leave-time-picker__periods" role="group" aria-label="Buổi nghỉ">
        {([{ label: 'Cả ngày', start: 'am', end: 'pm' }, { label: 'Buổi sáng', start: 'am', end: 'am' }, { label: 'Buổi chiều', start: 'pm', end: 'pm' }] as const).map(period =>
          <button key={period.label} type="button" disabled={!draft.start_date} aria-pressed={draft.start_period === period.start && draft.end_period === period.end}
            onClick={() => setDraft({ ...draft, start_period: period.start, end_period: period.end })}>{period.label}</button>)}
      </div> : <details className="leave-time-picker__partial" open={!fullDay || undefined}>
        <summary>Chọn buổi đầu / cuối <span>(nếu nghỉ nửa ngày)</span></summary>
        <div><label>Ngày đầu · {dateLabel(draft.start_date)}<select aria-label="Buổi bắt đầu nghỉ" value={draft.start_period} onChange={event => setDraft({ ...draft, start_period: event.target.value as 'am' | 'pm' })}><option value="am">Từ buổi sáng</option><option value="pm">Từ buổi chiều</option></select></label>
          <label>Ngày cuối · {dateLabel(draft.end_date)}<select aria-label="Buổi kết thúc nghỉ" value={draft.end_period} onChange={event => setDraft({ ...draft, end_period: event.target.value as 'am' | 'pm' })}><option value="pm">Hết buổi chiều</option><option value="am">Hết buổi sáng</option></select></label></div>
      </details>}
      <p className="leave-time-picker__selection" aria-live="polite">{describeTime(draft)}</p>
      <div className="leave-time-picker__actions">
        <button type="button" className="secondary-button" onClick={close}>Hủy</button>
        <button type="button" className="primary-button" disabled={!draft.start_date || !draft.end_date} onClick={() => { onChange(draft); close() }}>Xong</button>
      </div>
    </section>}
  </div>
}
