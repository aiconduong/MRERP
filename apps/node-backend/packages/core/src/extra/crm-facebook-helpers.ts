// Small Python/Django stand-ins used by the ported CRM Facebook modules (crm-facebook):
// datetime.isoformat() of UTC values, DRF's JSON datetime encoding, urlencode, json.dumps, date.fromisoformat,
// ZoneInfo checks, time.monotonic, and a few SQL shortcuts (Model.objects.create, WriteLock, Audit).
import { randomUUID } from 'node:crypto'
import { currentDb, now } from '../runtime.js'

/** Parses Postgres timestamptz text ("2026-12-05 02:23:00.123456+00"), ISO text or a Date: epoch ms + 6 micro digits. */
export function tsParts(raw: string | Date): { ms: number; micro: string } {
  if (raw instanceof Date) return { ms: raw.getTime() - raw.getUTCMilliseconds(), micro: String(raw.getUTCMilliseconds() * 1000).padStart(6, '0') }
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(String(raw).trim())
  if (!m) throw new Error(`Unparseable timestamp: ${raw}`)
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ':' + tz.slice(3)
  const micro = (m[3] ?? '').padEnd(6, '0')
  return { ms: Date.parse(`${m[1]}T${m[2]}${tz}`), micro }
}

/** Sort key (microseconds since epoch) for timestamps. */
export function tsKey(raw: string | Date): bigint {
  const { ms, micro } = tsParts(raw)
  return BigInt(Math.floor(ms / 1000)) * 1_000_000n + BigInt(micro)
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** datetime.isoformat() of an aware UTC datetime (Django USE_TZ values): "2026-12-05T02:23:00.123456+00:00". */
export function pyIsoUtc(raw: string | Date | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  const { ms, micro } = tsParts(raw)
  const d = new Date(ms)
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return `${base}${micro === '000000' ? '' : '.' + micro}+00:00`
}

/** rest_framework.utils.encoders.JSONEncoder for a datetime placed directly in Response data ("...Z"). */
export function drfJsonDateTime(raw: string | Date | null | undefined): string | null {
  const iso = pyIsoUtc(raw)
  return iso === null ? null : iso.slice(0, -6) + 'Z'
}

/** str(datetime) of an aware UTC datetime: "2026-12-05 02:23:00.123456+00:00". */
export function pyStrUtc(raw: string | Date | null | undefined): string | null {
  const iso = pyIsoUtc(raw)
  return iso === null ? null : iso.replace('T', ' ')
}

/** urllib.parse.quote_plus */
export function quotePlus(s: string): string {
  return Array.from(Buffer.from(s, 'utf8')).map(b => {
    const c = String.fromCharCode(b)
    if (/[A-Za-z0-9_.\-~]/.test(c)) return c
    if (b === 0x20) return '+'
    return '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }).join('')
}

/** urllib.parse.urlencode(dict) with str() values. */
export function urlencode(query: Record<string, unknown>): string {
  return Object.entries(query).map(([k, v]) => `${quotePlus(k)}=${quotePlus(pyStr(v))}`).join('&')
}

/** str() of a JSON-ish value as Python prints it. */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'string') return v
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v)
  return JSON.stringify(v)
}

/** json.dumps(obj) with the default separators and ensure_ascii=True. */
export function pyDumps(value: unknown): string {
  const esc = (s: string) => JSON.stringify(s).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (typeof v === 'string') return esc(v)
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    return '{' + Object.entries(v as object).map(([k, x]) => `${esc(k)}: ${enc(x)}`).join(', ') + '}'
  }
  return enc(value)
}

/** datetime.date.fromisoformat (YYYY-MM-DD or YYYYMMDD); null when Python raises ValueError. Non-strings: null (TypeError). */
export function fromIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(raw)
  if (!m || (raw.length === 10) !== raw.includes('-')) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  d.setUTCFullYear(+m[1])
  if (+m[1] < 1 || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() + 1 !== +m[2] || d.getUTCDate() !== +m[3]) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

/** date + timedelta(days=n) on ISO dates. */
export function addDays(iso: string, n: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
  d.setUTCDate(d.getUTCDate() + n)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** (end - start).days on ISO dates. */
export function daysBetween(start: string, end: string): number {
  const a = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10))
  const b = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

/** ZoneInfo(name) succeeds (IANA key, case-sensitive like the tz database files). */
export function validZone(name: unknown): name is string {
  if (typeof name !== 'string' || !name || name.length > 255 || name.startsWith('/') || name.split('/').includes('..') || !/^[A-Za-z0-9_+\-/]+$/.test(name)) return false
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
    // Intl ignores case; the tz database files do not.
    if (resolved.toLowerCase() === name.toLowerCase() && resolved !== name) {
      return (Intl as any).supportedValuesOf?.('timeZone')?.includes(name) ?? false
    }
    return true
  } catch { return false }
}

/** now.astimezone(ZoneInfo(zone)).date() */
export function zoneDate(at: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const get = (t: string) => parts.find(p => p.type === t)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** time.monotonic() in seconds. */
export const monotonic = (): number => performance.now() / 1000

/** len(str) in code points. */
export const pyLen = (s: string): number => Array.from(s).length

/** INSERT a row (Model.objects.create); json columns must already be JSON strings or plain values. Returns the row. */
export async function insertRow<T = any>(table: string, values: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(values)
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`
  const r = await currentDb().query<T>(sql, keys.map(k => values[k]))
  return r.rows[0]
}

/** WriteLock.objects.get_or_create(pk=1); WriteLock.objects.select_for_update().get(pk=1) */
export async function writeLock(): Promise<void> {
  await currentDb().query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT (id) DO NOTHING')
  await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
}

/** Audit.objects.create(...) */
export async function createAudit(a: { actor_uuid: string; action: string; kind: string; object_uuid: string; before?: unknown; after?: unknown; reason?: string }): Promise<any> {
  return insertRow('crm_domain_audit', {
    uuid: randomUUID(), actor_uuid: String(a.actor_uuid), action: a.action, kind: a.kind, object_uuid: String(a.object_uuid),
    before: JSON.stringify(a.before ?? {}), after: JSON.stringify(a.after ?? {}), reason: a.reason ?? '', created_at: now(),
  })
}

/** Python truthiness of a JSON value (None/False/0/''/[]/{} are false). */
export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object' && !(v instanceof Date)) return Object.keys(v as object).length > 0 || typeof (v as any).toFixedPy === 'function'
  return !Number.isNaN(v)
}

/** Python `a or b` */
export const pyOr = <A, B>(a: A, b: B): A | B => (pyTruthy(a) ? a : b)
