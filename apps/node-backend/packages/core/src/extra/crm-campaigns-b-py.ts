// Python/Django/Celery stand-ins used by the ported campaign collection/schedule modules (crm-campaigns-b):
// an aware datetime that renders like Python (isoformat, str, repr, DRF JSON), dict/list repr for Audit
// `str(value)`, and Celery `self.retry(countdown=...)`.
import { enqueue } from '../runtime.js'

const pad = (n: number | string, w = 2) => String(n).padStart(w, '0')

/** An aware datetime: epoch ms (whole milliseconds dropped into `micro`), microseconds and a fixed UTC offset. */
export class PyDateTime {
  constructor(readonly ms: number, readonly micro: number, readonly offsetMin = 0, readonly zone: string | null = null) {}

  /** From Postgres timestamptz text, ISO text, a Date or another PyDateTime (UTC, like values read by Django). */
  static of(raw: string | Date | PyDateTime): PyDateTime {
    if (raw instanceof PyDateTime) return raw
    if (raw instanceof Date) {
      const ms = raw.getTime()
      const sub = ((ms % 1000) + 1000) % 1000
      return new PyDateTime(ms - sub, sub * 1000)
    }
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(String(raw).trim())
    if (!m) throw new Error(`Unparseable timestamp: ${raw}`)
    let tz = m[4] ?? 'Z'
    if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
    else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ':' + tz.slice(3)
    return new PyDateTime(Date.parse(`${m[1]}T${m[2]}${tz}`), Number((m[3] ?? '').padEnd(6, '0')))
  }

  static maybe(raw: string | Date | PyDateTime | null | undefined): PyDateTime | null {
    return raw === null || raw === undefined ? null : PyDateTime.of(raw)
  }

  /** Same instant shown in a fixed-offset zone (datetime.astimezone / datetime.combine(..., tzinfo=ZoneInfo)). */
  inZone(offsetMin: number, zone: string): PyDateTime { return new PyDateTime(this.ms, this.micro, offsetMin, zone) }

  /** Microseconds since the epoch (ordering key). */
  key(): bigint { return BigInt(Math.round(this.ms)) * 1000n + BigInt(this.micro) }
  /** A JS Date (milliseconds) for SQL parameters. */
  toDate(): Date { return new Date(this.ms + Math.floor(this.micro / 1000)) }

  private parts() {
    const d = new Date(this.ms + this.offsetMin * 60_000)
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
  }
  private offset(): string {
    const sign = this.offsetMin < 0 ? '-' : '+', a = Math.abs(this.offsetMin)
    return `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  }
  /** datetime.isoformat() */
  isoformat(sep = 'T'): string {
    const p = this.parts()
    return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}${sep}${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${this.micro ? '.' + pad(this.micro, 6) : ''}${this.offset()}`
  }
  /** str(datetime) */
  toString(): string { return this.isoformat(' ') }
  /** rest_framework JSONEncoder: isoformat with "+00:00" -> "Z". */
  toJSON(): string {
    const iso = this.isoformat()
    return iso.endsWith('+00:00') ? iso.slice(0, -6) + 'Z' : iso
  }
  /** repr(datetime) */
  repr(): string {
    const p = this.parts()
    const l = [p.y, p.mo, p.d, p.h, p.mi, p.s, this.micro]
    if (l[l.length - 1] === 0) l.pop()
    if (l[l.length - 1] === 0) l.pop()
    const tz = this.zone ? `zoneinfo.ZoneInfo(key='${this.zone}')` : this.offsetMin === 0 ? 'datetime.timezone.utc' : `datetime.timezone(datetime.timedelta(seconds=${this.offsetMin * 60}))`
    return `datetime.datetime(${l.join(', ')}, tzinfo=${tz})`
  }
  /** datetime + timedelta(seconds=...) */
  plusSeconds(seconds: number): PyDateTime {
    const totalMicro = BigInt(Math.round(seconds * 1_000_000)) + this.key()
    const ms = Number(totalMicro / 1000n), sub = ((ms % 1000) + 1000) % 1000
    return new PyDateTime(ms - sub, Number(((totalMicro % 1_000_000n) + 1_000_000n) % 1_000_000n), this.offsetMin, this.zone)
  }
  /** .date() in its own zone */
  date(): string { const p = this.parts(); return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}` }
}

/** Compares two timestamps (text, Date or PyDateTime): -1, 0, 1. */
export function dtCmp(a: string | Date | PyDateTime, b: string | Date | PyDateTime): number {
  const x = PyDateTime.of(a).key(), y = PyDateTime.of(b).key()
  return x < y ? -1 : x > y ? 1 : 0
}

/** SQL parameter for a timestamp value. */
export const dtParam = (v: string | Date | PyDateTime | null | undefined): unknown =>
  v === null || v === undefined ? null : v instanceof PyDateTime ? v.isoformat() : v

/** repr() of a str. */
export function pyReprStr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'"
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (ch === quote) out += '\\' + ch
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (c < 0x20 || c === 0x7f) out += '\\x' + pad(c.toString(16), 2)
    else out += ch
  }
  return quote + out + quote
}

/** repr() of a JSON-ish Python value (dict/list/str/int/bool/None/datetime). */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'string') return pyReprStr(v)
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v)
  if (v instanceof PyDateTime) return v.repr()
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']'
  if (typeof v === 'object') return '{' + Object.entries(v as object).map(([k, x]) => `${pyReprStr(k)}: ${pyRepr(x)}`).join(', ') + '}'
  return String(v)
}

/** str() of a Python value. */
export function pyStrOf(v: unknown): string {
  if (typeof v === 'string') return v
  if (v instanceof PyDateTime) return v.toString()
  return pyRepr(v)
}

/** celery.exceptions.Retry */
export class Retry extends Error {
  constructor(readonly countdown: number) { super(`Retry in ${countdown}s`); this.name = 'Retry' }
}
/** celery.exceptions.MaxRetriesExceededError */
export class MaxRetriesExceededError extends Error {
  constructor(task: string) { super(`Can't retry ${task}`); this.name = 'MaxRetriesExceededError' }
}

/**
 * `raise self.retry(countdown=...)` of a bound task: re-enqueues the task with `{ retries: n + 1 }` as the trailing
 * options argument (Celery keeps the count in the request), then throws Retry. Past max_retries: MaxRetriesExceededError.
 */
export async function task_retry(name: string, args: unknown[], o: { retries: number; max_retries: number; countdown: number }): Promise<never> {
  if (o.retries >= o.max_retries) throw new MaxRetriesExceededError(name)
  await enqueue(name, [...args, { retries: o.retries + 1 }], { countdown: o.countdown })
  throw new Retry(o.countdown)
}
