/* Date helpers for Lịch, as work.mrecom calendarUtils. Event times are Vietnam local strings "YYYY-MM-DDTHH:mm". */
import type { Recurrence, CalendarEvent } from './types'

export const pad = (n: number) => String(n).padStart(2, '0')
export const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
export const WEEKDAYS_LONG = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy']

export const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const dtStr = (d: Date) => `${dateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
export const parseDate = (s: string) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) }
export const parseDT = (s: string) => { const [dp, tp = '00:00'] = String(s).split('T'); const [y, m, d] = dp.split('-').map(Number); const [h, mi] = tp.split(':').map(Number); return new Date(y, m - 1, d, h || 0, mi || 0) }
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
export const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1)
/** Weeks start on Sunday, as work.mrecom. */
export const startOfWeek = (d: Date) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay())
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** 6 weeks × 7 days of the month containing `d`. */
export const monthGrid = (d: Date) => { const start = startOfWeek(new Date(d.getFullYear(), d.getMonth(), 1)); return Array.from({ length: 42 }, (_, i) => addDays(start, i)) }

export const fmtTime = (s: string) => String(s).split('T')[1]?.slice(0, 5) || ''
export const fmtDateVN = (s: string) => { const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}/${m}/${y}` }
export const fmtDayLong = (d: Date) => `${WEEKDAYS_LONG[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`

/** "Thứ sáu, 09/10/2026 · 14:00 – 15:00" */
export function fmtRange(ev: Pick<CalendarEvent, 'start_at' | 'end_at' | 'all_day'>) {
  const s = parseDT(ev.start_at), e = parseDT(ev.end_at)
  if (ev.all_day) return sameDay(s, e) ? `${fmtDayLong(s)} · Cả ngày` : `${fmtDateVN(ev.start_at)} – ${fmtDateVN(ev.end_at)} · Cả ngày`
  return sameDay(s, e)
    ? `${fmtDayLong(s)} · ${fmtTime(ev.start_at)} – ${fmtTime(ev.end_at)}`
    : `${fmtDateVN(ev.start_at)} ${fmtTime(ev.start_at)} → ${fmtDateVN(ev.end_at)} ${fmtTime(ev.end_at)}`
}

const toMin = (s: string) => { const t = String(s).split('T')[1] || '00:00'; const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0) }

export type Segment = { ev: CalendarEvent; startMin: number; endMin: number; first: boolean; last: boolean }
/** The part of an event that falls on `day` (minutes from 00:00), or null. */
export function segmentForDay(ev: CalendarEvent, day: Date): Segment | null {
  const ds = dateStr(day)
  const sDay = ev.start_at.slice(0, 10), eDay = ev.end_at.slice(0, 10)
  if (ds < sDay || ds > eDay) return null
  const startMin = ds === sDay ? toMin(ev.start_at) : 0
  const endMin = ds === eDay ? toMin(ev.end_at) : 24 * 60
  return { ev, startMin, endMin: Math.max(endMin, startMin + 20), first: ds === sDay, last: ds === eDay }
}

export type Placed = Segment & { col: number; cols: number }
/** Side-by-side columns for events that overlap on one day (Google Calendar style). */
export function layoutOverlaps(items: Segment[]): Placed[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const out: Placed[] = []
  let cluster: (Segment & { col: number })[] = []
  let clusterEnd = -1
  const flush = () => {
    if (!cluster.length) return
    const cols: number[] = []
    for (const it of cluster) {
      let c = cols.findIndex(end => end <= it.startMin)
      if (c === -1) { c = cols.length; cols.push(0) }
      cols[c] = it.endMin; it.col = c
    }
    for (const it of cluster) out.push({ ...it, cols: cols.length })
    cluster = []
  }
  for (const it of sorted) {
    if (it.startMin >= clusterEnd) { flush(); clusterEnd = it.endMin } else clusterEnd = Math.max(clusterEnd, it.endMin)
    cluster.push({ ...it, col: 0 })
  }
  flush()
  return out
}

export const EVENT_COLOR_FALLBACK = '#64748B'
export const withAlpha = (hex: string | null | undefined, a: number) => {
  let h = (hex || EVENT_COLOR_FALLBACK).replace('#', '')
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) h = EVENT_COLOR_FALLBACK.slice(1)
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`
}

export const REMINDER_OPTIONS = [
  { v: 0, l: 'Không nhắc' }, { v: 5, l: 'Trước 5 phút' }, { v: 15, l: 'Trước 15 phút' }, { v: 30, l: 'Trước 30 phút' },
  { v: 60, l: 'Trước 1 giờ' }, { v: 1440, l: 'Trước 1 ngày' },
]
export const PALETTE = ['#2563EB', '#7C3AED', '#059669', '#DC2626', '#D97706', '#0891B2', '#DB2777', '#64748B', '#0F766E', '#4F46E5']

export const fmtSize = (b?: number | null) => !b ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
export const initials = (n?: string | null) => (n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase()

/** Accept "YYYY-MM-DD HH:mm[:ss]" / "YYYY-MM-DDTHH:mm:ss" too, so every helper above sees "YYYY-MM-DDTHH:mm". */
export const normalizeDT = (s: string | null | undefined) => {
  const v = String(s ?? '').trim().replace(' ', 'T')
  return v.length > 16 && v[10] === 'T' ? v.slice(0, 16) : v
}
export const normalizeEvent = (ev: CalendarEvent): CalendarEvent => ({
  ...ev,
  start_at: normalizeDT(ev.start_at),
  end_at: normalizeDT(ev.end_at),
  attendees: ev.attendees ?? [],
  attachments: ev.attachments ?? [],
})

export const lsGet = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
export const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

// ── Lặp lại (như Google Lịch) ──────────────────────────────────────────────
export function recurrenceLabel(r: Recurrence | null | undefined, start: string): string {
  if (!r) return 'Không lặp lại'
  const d = parseDate(start)
  const base = r.freq === 'daily' ? 'Hằng ngày'
    : r.freq === 'weekly' ? `Hằng tuần vào ${WEEKDAYS_LONG[d.getDay()].toLowerCase()}`
    : r.freq === 'monthly' ? `Hằng tháng vào ngày ${d.getDate()}`
    : `Hằng tuần vào ${[1, 2, 3, 4, 5, 6, 0].filter(x => (r.days || []).includes(x)).map(x => WEEKDAYS[x]).join(', ')}`
  return r.until ? `${base}, đến ${fmtDateVN(r.until)}` : base
}

/** Every start date (YYYY-MM-DD) of a repeating event that falls in [from, to]. Monthly skips months without that day (like Google). */
export function occurrenceDates(startDate: string, r: Recurrence, from: string, to: string): string[] {
  const first = parseDate(startDate), out: string[] = []
  const last = r.until && r.until < to ? r.until : to
  if (last < startDate) return out
  if (r.freq === 'monthly') {
    for (let i = 0; i < 1200; i++) {
      const d = new Date(first.getFullYear(), first.getMonth() + i, first.getDate())
      if (d.getDate() !== first.getDate()) continue
      const s = dateStr(d); if (s > last) break; if (s >= from) out.push(s)
    }
    return out
  }
  const days = r.freq === 'days' ? (r.days?.length ? r.days : [first.getDay()]) : null
  let d = parseDate(from > startDate ? from : startDate)
  if (r.freq === 'weekly') while (d.getDay() !== first.getDay()) d = addDays(d, 1)
  for (let i = 0; i < 4000; i++) {
    const s = dateStr(d); if (s > last) break
    if (!days || days.includes(d.getDay())) out.push(s)
    d = addDays(d, r.freq === 'weekly' ? 7 : 1)
  }
  return out
}
