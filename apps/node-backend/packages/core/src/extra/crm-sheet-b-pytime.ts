// Aware-datetime stand-ins used by the Sheet backfill / Sheet tab ports (key crm-sheet-b):
// Django parse_datetime, datetime.strptime('%Y-%m-%d %H:%M:%S'), aware arithmetic in microseconds and
// isoformat(). Datetimes are the PyDateTime of crm-sales-py (wall-clock fields + UTC offset in minutes).
import { type PyDateTime, pyAstimezone, pyDatetimeFromIso, pyIsoformat, pyLocalize } from './crm-sales-py.js'

export type { PyDateTime }

export class PyDateValueError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

/** Epoch microseconds of an aware datetime (a naive one is read as UTC). */
export function epochUs(dt: PyDateTime): number {
  return (Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s) - (dt.offset ?? 0) * 60000) * 1000 + dt.us
}

/** A JS Date as an aware UTC datetime (Django's timezone.now()). */
export function fromDate(d: Date): PyDateTime {
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), us: d.getUTCMilliseconds() * 1000, offset: 0 }
}

/** The instant as a JS Date (microseconds below the millisecond are dropped). */
export function toDate(dt: PyDateTime): Date {
  return new Date(Math.floor(epochUs(dt) / 1000))
}

/** dt + timedelta(microseconds=delta), keeping dt's offset. */
export function addUs(dt: PyDateTime, delta: number): PyDateTime {
  const us = epochUs(dt) + delta
  const off = dt.offset ?? 0
  const wallMs = Math.floor(us / 1000) + off * 60000
  const t = new Date(wallMs)
  const micro = ((us % 1_000_000) + 1_000_000) % 1_000_000
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), us: micro, offset: dt.offset }
}

export const MINUTE_US = 60_000_000
export const DAY_US = 86_400_000_000

function validDate(y: number, m: number, d: number): boolean {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return false
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
  return d <= dim
}

const DJ_DATETIME = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,6})\d*)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/

/** django.utils.dateparse.parse_datetime: null when not well formatted; raises when well formatted but invalid. */
export function parse_datetime(value: string): PyDateTime | null {
  const iso = pyDatetimeFromIso(value)
  if (iso) return iso
  const m = DJ_DATETIME.exec(value)
  if (!m) return null
  const [y, mo, d, h, mi] = [+m[1], +m[2], +m[3], +m[4], +m[5]]
  const s = m[6] ? +m[6] : 0
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 59) throw new PyDateValueError('invalid datetime')
  const us = m[7] ? Number(m[7].padEnd(6, '0')) : 0
  let offset: number | null = null
  if (m[8]) {
    if (m[8] === 'Z') offset = 0
    else {
      const digits = m[8].slice(1).replace(':', '')
      offset = (m[8][0] === '-' ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || 0))
    }
  }
  return { y, mo, d, h, mi, s, us, offset }
}

/** datetime.strptime(value, '%Y-%m-%d %H:%M:%S') (naive). */
export function strptime_ymd_hms(value: string): PyDateTime {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(value)
  if (!m) throw new PyDateValueError(`time data '${value}' does not match format '%Y-%m-%d %H:%M:%S'`)
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 61) throw new PyDateValueError('unconverted data')
  if (s > 59) throw new PyDateValueError('second must be in 0..59')
  return { y, mo, d, h, mi, s, us: 0, offset: null }
}

/** value if aware else value.replace(tzinfo=ZoneInfo(zone)) */
export function make_aware(dt: PyDateTime, zone: string): PyDateTime {
  return dt.offset === null ? pyLocalize(dt, zone) : dt
}

export { pyAstimezone as astimezone, pyIsoformat as isoformat, pyLocalize as localize }

/** dt.date().isoformat() */
export const dateIso = (dt: PyDateTime): string => `${String(dt.y).padStart(4, '0')}-${String(dt.mo).padStart(2, '0')}-${String(dt.d).padStart(2, '0')}`

/** date + timedelta(days=n) on ISO date text. */
export function addDaysIso(iso: string, n: number): string {
  const t = new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000)
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}
