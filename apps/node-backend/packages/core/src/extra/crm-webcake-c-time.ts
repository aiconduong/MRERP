// Aware datetime helpers for the Webcake sync/history/reconcile ports (key crm-webcake-c).
// A value is a PyDateTime (crm-sales-py), a JS Date (timezone.now()) or Postgres timestamptz text; all compare by
// epoch microseconds, and isoformat()/DRF encoding keep Python's text exactly (microseconds, offset, "Z").
import { tsParts } from './crm-facebook-helpers.js'
import { type PyDateTime, pyAstimezone, pyDateOf, pyIsoformat } from './crm-sales-py.js'

export type When = PyDateTime | Date | string

const isPy = (v: unknown): v is PyDateTime => typeof v === 'object' && v !== null && !(v instanceof Date) && 'mo' in (v as object)

/** An aware datetime as PyDateTime (Date and database text are UTC, offset 0). */
export function toPy(v: When): PyDateTime {
  if (isPy(v)) return v
  const { ms, micro } = tsParts(v as string | Date)
  return fromUs(ms * 1000 + Number(micro), 0)
}

/** Epoch microseconds (a naive PyDateTime is read as UTC). */
export function whenUs(v: When): number {
  if (isPy(v)) return (Date.UTC(v.y, v.mo - 1, v.d, v.h, v.mi, v.s) - (v.offset ?? 0) * 60000) * 1000 + v.us
  const { ms, micro } = tsParts(v as string | Date)
  return ms * 1000 + Number(micro)
}

/** The instant `us` as a PyDateTime shown at `offset` minutes east of UTC. */
export function fromUs(us: number, offset: number | null = 0): PyDateTime {
  const micro = ((us % 1_000_000) + 1_000_000) % 1_000_000
  const t = new Date((us - micro) / 1000 + (offset ?? 0) * 60000)
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), us: micro, offset }
}

/** value + timedelta(microseconds=delta), keeping the value's offset. */
export function addUsTo(v: When, delta: number): PyDateTime {
  const p = toPy(v)
  return fromUs(whenUs(p) + delta, p.offset)
}

/** datetime.isoformat() */
export const isoOf = (v: When): string => pyIsoformat(toPy(v))

/** rest_framework JSONEncoder for a datetime: isoformat(), "+00:00" written as "Z". */
export function drfOf(v: When | null | undefined): string | null {
  if (v === null || v === undefined) return null
  const iso = isoOf(v)
  return iso.endsWith('+00:00') ? iso.slice(0, -6) + 'Z' : iso
}

/** value.astimezone(ZoneInfo(zone)).date().isoformat() */
export const localDateOf = (v: When, zone: string): string => pyDateOf(pyAstimezone(toPy(v), zone))

/** value.astimezone(ZoneInfo(zone)) */
export const inZone = (v: When, zone: string): PyDateTime => pyAstimezone(toPy(v), zone)

/** datetime.combine(day, time.min, tzinfo=ZoneInfo(zone)) for a fixed-offset zone such as Asia/Ho_Chi_Minh (+07:00). */
export function combineMin(day: string, offset = 7 * 60): PyDateTime {
  return { y: +day.slice(0, 4), mo: +day.slice(5, 7), d: +day.slice(8, 10), h: 0, mi: 0, s: 0, us: 0, offset }
}

/** datetime.combine(day, time.max, tzinfo=ZoneInfo(zone)) for a fixed-offset zone (+07:00). */
export function combineMax(day: string, offset = 7 * 60): PyDateTime {
  return { y: +day.slice(0, 4), mo: +day.slice(5, 7), d: +day.slice(8, 10), h: 23, mi: 59, s: 59, us: 999999, offset }
}

/** date(...).isoformat() of a value a ported module returns as a date (ISO text or PyDateTime). */
export function dateText(v: unknown): string {
  if (typeof v === 'string') return v.slice(0, 10)
  if (isPy(v)) return pyDateOf(v)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v)
}
