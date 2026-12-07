// Port of approval_domain/worktime.py: working-time arithmetic for the 8-hour approval limit and 2-hour reminders.
//
// User-confirmed 19/11/2026 (closes OD-31): Monday–Saturday, 08:00–12:00 and 13:30–17:30, minus ERP public holidays.
//
// Times are handled as epoch microseconds so Postgres timestamps keep their microseconds exactly like Python
// datetimes. TIME_ZONE is Asia/Bangkok (fixed +07:00, no DST).
import { currentDb } from '@mrerp/core'

const US_MIN = 60_000_000
const US_DAY = 86_400_000_000
const OFFSET_US = 7 * 60 * US_MIN

/** ((open, close), ...) as minutes after local midnight. */
export const WINDOWS: readonly (readonly [number, number])[] = [[8 * 60, 12 * 60], [13 * 60 + 30, 17 * 60 + 30]]
/** Python weekday(): Monday = 0 … Saturday = 5. */
export const WORKDAYS = new Set([0, 1, 2, 3, 4, 5])
export const LIMIT_MINUTES = 8 * 60
export const REMIND_EVERY_MINUTES = 2 * 60

export type When = Date | string

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** Epoch microseconds of a Date, a Postgres timestamptz text or an ISO string (aware). */
export function to_micros(value: When): number {
  if (value instanceof Date) return value.getTime() * 1000
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(value.trim())
  if (!m) throw new Error(`Unparseable timestamp: ${value}`)
  const tz = m[8] ?? 'Z'
  let offMin = 0
  if (tz !== 'Z') {
    const t = /^([+-])(\d{2}):?(\d{2})?$/.exec(tz)!
    offMin = (t[1] === '-' ? -1 : 1) * (Number(t[2]) * 60 + Number(t[3] ?? 0))
  }
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  return ms * 1000 + Number((m[7] ?? '').padEnd(6, '0')) - offMin * US_MIN
}

function fmt(us: number, offsetUs: number, suffix: string): string {
  const local = us + offsetUs
  const micro = ((local % 1_000_000) + 1_000_000) % 1_000_000
  const d = new Date((local - micro) / 1000)
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return `${base}${micro ? '.' + pad(micro, 6) : ''}${suffix}`
}

/** DRF JSONEncoder output of an aware UTC datetime (as read from the database): isoformat with "Z". */
export function iso_utc(value: When | null | undefined): string | null {
  return value == null ? null : fmt(to_micros(value), 0, 'Z')
}

/** isoformat() of timezone.localtime(value): "+07:00". */
export function iso_local(value: When | number | null | undefined): string | null {
  if (value == null) return null
  return fmt(typeof value === 'number' ? value : to_micros(value), OFFSET_US, '+07:00')
}

/** Local (Asia/Bangkok) day number since the epoch. */
const local_day = (us: number) => Math.floor((us + OFFSET_US) / US_DAY)
const day_iso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)
/** Python date.weekday() of a local day number (1970-01-01 was a Thursday = 3). */
const weekday = (day: number) => (((day + 3) % 7) + 7) % 7
/** timezone.make_aware(datetime.combine(day, minute_of_day), tz) in epoch microseconds. */
const at = (day: number, minute: number) => day * US_DAY + minute * US_MIN - OFFSET_US

export async function _holidays(start: string, end: string): Promise<Set<string>> {
  const r = await currentDb().query<{ date: string }>(
    'SELECT date FROM leave_domain_publicholiday WHERE is_active AND date BETWEEN $1 AND $2', [start, end])
  return new Set(r.rows.map(x => String(x.date).slice(0, 10)))
}

export function _is_workday(day: number | string, holidays: Set<string>): boolean {
  const n = typeof day === 'number' ? day : Math.floor(Date.parse(day + 'T00:00:00Z') / 86_400_000)
  return WORKDAYS.has(weekday(n)) && !holidays.has(day_iso(n))
}

/** Whole working minutes between two aware datetimes (0 if end <= start). holidays: ISO dates. */
export async function working_minutes(start: When | null | undefined, end: When | null | undefined, holidays?: Set<string> | null): Promise<number> {
  if (start == null || end == null) return 0
  const s = to_micros(start), e = to_micros(end)
  if (e <= s) return 0
  const first = local_day(s), last = local_day(e)
  const hol = holidays ?? await _holidays(day_iso(first), day_iso(last))
  let total = 0
  for (let day = first; day <= last; day++) {
    if (!_is_workday(day, hol)) continue
    for (const [open, close] of WINDOWS) {
      const a = Math.max(s, at(day, open))
      const b = Math.min(e, at(day, close))
      if (b > a) total += Math.floor((b - a) / US_MIN)
    }
  }
  return total
}

/** add_working_minutes in epoch microseconds (keeps the microseconds of start). */
export async function _add_working_minutes_us(start: When, minutes: number, holidays?: Set<string> | null): Promise<number> {
  let current = to_micros(start)
  const hol = holidays ?? await _holidays(day_iso(local_day(current)), day_iso(local_day(current) + 40))
  let left = minutes
  for (let i = 0; i < 60; i++) {
    const day = local_day(current)
    if (_is_workday(day, hol)) {
      for (const [open, close] of WINDOWS) {
        const a = Math.max(current, at(day, open))
        const b = at(day, close)
        if (b <= a) continue
        const span = Math.floor((b - a) / US_MIN)
        if (left <= span) return a + left * US_MIN
        left -= span
      }
    }
    current = at(day + 1, 0)
  }
  return current
}

/** The moment `minutes` working minutes after `start` (used to show the next reminder), as Python's
 * isoformat() of the local datetime ("2026-11-19T14:30:00+07:00"), which is what the API returns. */
export async function add_working_minutes(start: When, minutes: number, holidays?: Set<string> | null): Promise<string> {
  return iso_local(await _add_working_minutes_us(start, minutes, holidays))!
}
