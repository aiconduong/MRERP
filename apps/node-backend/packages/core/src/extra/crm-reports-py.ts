// Small Python/Django stand-ins for the ported CRM report modules (key crm-reports): settings lookup, a JSON value
// codec for the Django cache (Python stored pickles; Node stores 'node-json:' + JSON with Decimal tags, and each side
// treats the other's entries as a miss), uuid checks and the security cache.
import { currentCache, currentConfig } from '../runtime.js'
import type { DjangoCache } from '../cache/cache.js'
import { PyDecimal } from './crm-sheet-a-pydecimal.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
/** Values Django could compare with a uuid column (invalid ones can never match a row). */
export const uuids = (values: Iterable<unknown>): string[] => [...values].map(v => String(v)).filter(isUuid)

function config(): any {
  try { return currentConfig<any>() ?? {} } catch { return {} }
}

/** settings.<name>: CRM config (top level or `extra`), then the environment variable crm_config/settings.py reads. */
export function crmSetting(name: string, env: string, fallback: string): string {
  const cfg = config()
  const v = cfg[name] ?? cfg.extra?.[name] ?? process.env[env]
  return v === undefined || v === null ? fallback : String(v)
}

/** settings.APP_ENV (CRM_ENV). */
export function appEnv(): string {
  const cfg = config()
  return String(cfg.APP_ENV ?? cfg.env ?? process.env.CRM_ENV ?? 'development')
}

/** settings.CRM_REPORT_CACHE_ENABLED */
export function reportCacheEnabled(): boolean {
  const cfg = config()
  const v = cfg.CRM_REPORT_CACHE_ENABLED ?? cfg.extra?.CRM_REPORT_CACHE_ENABLED ?? process.env.CRM_REPORT_CACHE_ENABLED ?? 'false'
  return v === true || String(v).toLowerCase() === 'true'
}

/** caches['security'] (production Redis 'mrecrm-security'); the default cache when the runtime has no separate one. */
export function securityCache(): DjangoCache {
  const cfg = config()
  return (cfg.securityCache as DjangoCache | undefined) ?? currentCache()
}

const PREFIX = 'node-json:'

const replacer = function (this: any, key: string, value: unknown) {
  const raw = this[key]
  if (raw instanceof PyDecimal) return { __pydecimal__: raw.toString() }
  if (typeof raw === 'bigint') return Number(raw)
  if (raw instanceof Set) return [...raw]
  return value
}
const reviver = (_k: string, v: any) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v)
    if (keys.length === 1 && keys[0] === '__pydecimal__') return PyDecimal.of(v.__pydecimal__)
  }
  return v
}

/** Serialized form of a cache value (also its size measure, the stand-in for len(pickle.dumps(value))). */
export const encodeValue = (value: unknown): string => PREFIX + JSON.stringify(value, replacer)

/** cache.get(key): undefined (None) when missing or written by the Python side. Cache errors propagate. */
export async function cacheGet(key: string, cache: DjangoCache = currentCache()): Promise<any> {
  const raw = await cache.get(key)
  if (raw === null || raw === undefined || !raw.startsWith(PREFIX)) return undefined
  try { return JSON.parse(raw.slice(PREFIX.length), reviver) } catch { return undefined }
}

/** cache.set(key, value, timeout) */
export async function cacheSet(key: string, value: unknown, timeout: number, cache: DjangoCache = currentCache()): Promise<void> {
  await cache.set(key, encodeValue(value), timeout)
}

/** Case-insensitive request header lookup (Django request.headers). */
export function header(headers: Record<string, string | undefined> | undefined | null, name: string): string | undefined {
  if (!headers) return undefined
  const want = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want) return v
  return undefined
}

const TS_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:?\d{2})?|Z)$/
const pad2 = (n: number) => String(n).padStart(2, '0')
/** str(aware UTC datetime) for a Postgres timestamptz text or a Date: "2026-12-05 02:23:00.123456+00:00". */
function strUtc(raw: string | Date): string {
  let ms: number, micro: string
  if (raw instanceof Date) { ms = raw.getTime() - raw.getUTCMilliseconds(); micro = String(raw.getUTCMilliseconds() * 1000).padStart(6, '0') } else {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(raw.trim())!
    let tz = m[4]
    if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
    else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ':' + tz.slice(3)
    ms = Date.parse(`${m[1]}T${m[2]}${tz}`); micro = (m[3] ?? '').padEnd(6, '0')
  }
  const d = new Date(ms)
  const base = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`
  return `${base}${micro === '000000' ? '' : '.' + micro}+00:00`
}

/** The value json.dumps(default=str) sees for database rows: timestamps become str(datetime) (UTC), other values
 * (dates, numerics as text, uuids, ints, JSON) stay as they are. */
export function pyJsonValue(v: unknown): unknown {
  if (v instanceof Date) return strUtc(v)
  if (typeof v === 'string' && TS_RE.test(v)) return strUtc(v)
  if (Array.isArray(v)) return v.map(pyJsonValue)
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pyJsonValue(x)]))
  }
  return v
}
