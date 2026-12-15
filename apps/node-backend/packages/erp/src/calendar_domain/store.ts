// Port of work.mrecom.vn backend/utils/calendarStore.js (ADR-0145): time helpers and the reminder pass.
// Times are stored as "YYYY-MM-DDTHH:mm" strings in Vietnam local time (UTC+7, no zone).
import { atomic, currentDb, now as nowFn } from '@mrerp/core'
import { notify } from '../dashboard_domain/services.js'
import { type Recurrence, addDaysStr, occurrenceDates } from './recurrence.js'

const VN_OFFSET_MS = 7 * 3600 * 1000
const pad = (n: number) => String(n).padStart(2, '0')

/** Date -> "YYYY-MM-DDTHH:mm" in Vietnam time. */
export function localStr(d: Date): string {
  const v = new Date(d.getTime() + VN_OFFSET_MS)
  return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`
}

/** "YYYY-MM-DDTHH:mm" (Vietnam time) -> epoch ms. */
export function parseLocal(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s)
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - VN_OFFSET_MS
}

const DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const D_RE = /^\d{4}-\d{2}-\d{2}$/

export type Range = { start_at: string; end_at: string; error?: undefined } | { error: string }

/** normalizeRange(start, end, allDay): same rules and messages as work.mrecom. */
export function normalizeRange(start: unknown, end: unknown, allDay: unknown): Range {
  const s = String(start || '').trim(), e = String(end || start || '').trim()
  if (allDay) {
    const sd = s.slice(0, 10), ed = (e || s).slice(0, 10)
    if (!D_RE.test(sd) || !D_RE.test(ed)) return { error: 'Ngày không hợp lệ' }
    if (ed < sd) return { error: 'Ngày kết thúc phải sau ngày bắt đầu' }
    return { start_at: `${sd}T00:00`, end_at: `${ed}T23:59` }
  }
  const ss = s.slice(0, 16), ee = e.slice(0, 16)
  if (!DT_RE.test(ss) || !DT_RE.test(ee)) return { error: 'Thời gian không hợp lệ' }
  if (ee < ss) return { error: 'Thời gian kết thúc phải sau thời gian bắt đầu' }
  return { start_at: ss, end_at: ee }
}

/** Display date for notifications: 12/10/2026 14:00 (all-day: date only). */
export function fmtVN(iso: string, allDay: unknown): string {
  const [d, t] = String(iso).split('T')
  const [y, m, day] = d.split('-')
  return allDay ? `${day}/${m}/${y}` : `${day}/${m}/${y} ${t}`
}

/** Notification title column is varchar(180). */
export const clip = (s: string, n: number) => Array.from(s).slice(0, n).join('')

/**
 * One pass of work.mrecom startReminders: notify the creator and non-declined attendees N minutes before start.
 * Guarded by a transaction-scoped advisory lock so two processes never send twice. Returns events reminded.
 */
export async function runCalendarReminders(at?: Date): Promise<number> {
  const current = at ?? nowFn()
  const nowMs = current.getTime()
  return atomic(async () => {
    const db = currentDb()
    const lock = await db.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext('calendar_domain.reminders')) AS ok")
    if (!lock.rows[0]?.ok) return 0
    type Row = { uuid: string; title: string; start_at: string; all_day: boolean; reminder_minutes: number; created_by_id: string; repeat?: boolean }
    const nowStr = localStr(current), weekStr = localStr(new Date(nowMs + 7 * 24 * 3600 * 1000))
    const rows: Row[] = (await db.query<Row>(
      `SELECT uuid, title, start_at, all_day, reminder_minutes, created_by_id FROM calendar_domain_event
       WHERE NOT reminder_sent AND COALESCE(reminder_minutes, 0) > 0 AND recurrence IS NULL
         AND start_at COLLATE "C" >= $1 AND start_at COLLATE "C" <= $2
       ORDER BY start_at COLLATE "C", uuid`,
      [nowStr, weekStr])).rows
    // Repeating events: the next repeat that has not been reminded yet (reminded_through holds the last one sent).
    const repeating = (await db.query<Row & { recurrence: Recurrence; reminded_through: string | null }>(
      `SELECT uuid, title, start_at, all_day, reminder_minutes, created_by_id, recurrence, reminded_through FROM calendar_domain_event
       WHERE recurrence IS NOT NULL AND COALESCE(reminder_minutes, 0) > 0 AND start_at COLLATE "C" <= $1
         AND COALESCE(recurrence->>'until', '9999-12-31') COLLATE "C" >= $2
       ORDER BY uuid`, [weekStr, nowStr.slice(0, 10)])).rows
    for (const ev of repeating) {
      const time = ev.start_at.slice(10)
      const next = occurrenceDates(ev.start_at.slice(0, 10), ev.recurrence, nowStr.slice(0, 10), addDaysStr(nowStr.slice(0, 10), 8))
        .map(d => d + time).find(s => s >= nowStr && (!ev.reminded_through || s > ev.reminded_through))
      if (next) rows.push({ ...ev, start_at: next, repeat: true })
    }
    rows.sort((a, b) => (a.start_at < b.start_at ? -1 : a.start_at > b.start_at ? 1 : a.uuid < b.uuid ? -1 : 1))
    let sent = 0
    for (const ev of rows) {
      const start = parseLocal(ev.start_at)
      const due = start - ev.reminder_minutes * 60000
      if (due > nowMs) continue
      if (ev.repeat) await db.query('UPDATE calendar_domain_event SET reminded_through = $2 WHERE uuid = $1', [ev.uuid, ev.start_at])
      else await db.query('UPDATE calendar_domain_event SET reminder_sent = true WHERE uuid = $1', [ev.uuid])
      const ids = new Set<string>([ev.created_by_id])
      const att = await db.query<{ id: string }>(
        "SELECT employee_id AS id FROM calendar_domain_attendee WHERE event_id = $1 AND status <> 'declined' ORDER BY created_at, uuid", [ev.uuid])
      att.rows.forEach(r => ids.add(r.id))
      const mins = Math.max(0, Math.round((start - nowMs) / 60000))
      const title = ev.all_day ? `Sự kiện hôm nay: ${ev.title}` : `Sắp diễn ra (${mins <= 1 ? 'ngay bây giờ' : `còn ${mins} phút`}): ${ev.title}`
      for (const uid of ids) {
        await notify({
          recipient: { uuid: uid }, kind: 'calendar', title: clip(title, 180), body: fmtVN(ev.start_at, ev.all_day),
          target_type: 'calendar', target_uuid: ev.uuid,
          deduplication_key: `cal-rem:${ev.uuid}:${ev.start_at}:${ev.reminder_minutes}:${uid}`,
        })
      }
      sent++
    }
    return sent
  })
}
