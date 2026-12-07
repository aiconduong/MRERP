// DRF field representations for values read through core/db (raw Postgres text, UTC session).
// Django settings: TIME_ZONE = "Asia/Bangkok" (fixed +07:00), USE_TZ = True.
import { notFound } from './errors.js'

const OFFSET_MIN = 7 * 60

/** Parses Postgres "2026-12-05 02:23:00.123456+00" (or ISO) into epoch ms + microsecond digits. */
function parseTs(raw: string): { ms: number; micro: string } {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(raw.trim())
  if (!m) throw new Error(`Unparseable timestamp: ${raw}`)
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  const micro = (m[3] ?? '').padEnd(6, '0')
  return { ms: Date.parse(`${m[1]}T${m[2]}${tz}`), micro }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** DRF DateTimeField.to_representation: local (+07:00) isoformat, microseconds only when non-zero. */
export function drfDateTime(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  const { ms, micro } = parseTs(raw)
  const d = new Date(ms + OFFSET_MIN * 60_000)
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return `${base}${micro === '000000' ? '' : '.' + micro}+07:00`
}

/** Calendar date in Asia/Bangkok for a timestamp (Django timezone.localdate). */
export function localDate(raw: string | Date = new Date()): string {
  const ms = raw instanceof Date ? raw.getTime() : parseTs(raw).ms
  const d = new Date(ms + OFFSET_MIN * 60_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Python repr of a UUID / Postgres uuid text is already lowercase hyphenated. */
export const uuidStr = (v: string | null | undefined) => (v == null ? null : String(v))

/** DRF urls.replace_query_param / remove_query_param: query keys sorted, values form-encoded like urlencode. */
function pyUrlencode(pairs: [string, string][]): string {
  const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()*~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&')
}
function withQuery(url: string, key: string, val: string | null): string {
  const u = new URL(url)
  const dict = new Map<string, string[]>()
  for (const [k, v] of u.searchParams) dict.set(k, [...(dict.get(k) ?? []), v])
  if (val === null) dict.delete(key); else dict.set(key, [val])
  const pairs: [string, string][] = []
  for (const k of [...dict.keys()].sort()) for (const v of dict.get(k)!) pairs.push([k, v])
  const q = pyUrlencode(pairs)
  return `${u.protocol}//${u.host}${u.pathname}${q ? '?' + q : ''}`
}

export interface PageRequest { absoluteUrl: string; query: Record<string, unknown> }

/** DRF PageNumberPagination (PAGE_SIZE 20). Returns offset/limit to query and a builder for the response. */
export function pageWindow(req: PageRequest, count: number, pageSize = 20) {
  const numPages = count === 0 ? 1 : Math.ceil(count / pageSize)
  const rawPage = req.query.page
  let page = 1
  if (rawPage !== undefined) {
    const s = String(Array.isArray(rawPage) ? rawPage.at(-1) : rawPage)
    if (s === '') page = 1
    else if (s === 'last') page = numPages
    else if (!/^\s*[+-]?\d+\s*$/.test(s) || Number(s) < 1 || Number(s) > numPages) throw notFound('Invalid page.')
    else page = Number(s)
  }
  return {
    offset: (page - 1) * pageSize,
    limit: pageSize,
    body<T>(results: T[]) {
      const next = page < numPages ? withQuery(req.absoluteUrl, 'page', String(page + 1)) : null
      const previous = page > 1 ? (page - 1 === 1 ? withQuery(req.absoluteUrl, 'page', null) : withQuery(req.absoluteUrl, 'page', String(page - 1))) : null
      return { count, next, previous, results }
    },
  }
}
