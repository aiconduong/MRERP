// Port of crm_domain/webcake_rejections.py — ADR-0105: log of Webcake deliveries the CRM refused, and the
// "Nhật ký nhận đơn" read API.
//
// Only an order summary is kept (page, order number, order time, size, reason). Never name, phone, address,
// order content or key. Refusals come from two places:
// - crm-backend itself (bad key 401, other 4xx) via `record_backend`;
// - the webcake-buffer (body over 16,384 bytes) via summary files on a shared volume, read by `import_buffer`.
//
// Datetimes are kept as the value read (Postgres timestamptz text, Date or PyDateTime) and compared by instant;
// DRF's JSON encoding is applied only when answering.
import { readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { sessionBridge } from '../platform/identity.js'
import { PyValueError, urlsplit, urlunsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { pyAstimezone, pyDateOf, pyHead, pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'
import { headerValue } from '../../../core/src/extra/crm-webcake-b-py.js'
import { type When, addUsTo, combineMin, drfOf, isoOf, localDateOf, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { isDict, pyDecodeUtf8, pyEnv, pyGet, pyStr, pyStrCmp, pyStrip, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { create } from './models.js'
import { SyncError } from './webcake_sync.js'

/** Modules not ported yet (or that would import each other in a cycle) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

/** WebcakeSetupView.finalize_response: every answer (errors too) carries these headers. */
const SETUP_HEADERS = { 'cache-control': 'no-store, private', pragma: 'no-cache' }
const SETUP_OPTIONS = { authenticate: async (ctx: Ctx) => { Object.assign(ctx.responseHeaders, SETUP_HEADERS); await sessionBridge(ctx) } }

export const ZONE = 'Asia/Ho_Chi_Minh'
export const REASONS: ReadonlySet<string> = new Set(['too_large', 'bad_key', 'invalid_request'])
export const KEEP_DAYS = 30
export const SAFE = /[^0-9A-Za-z:._+ T-]/g

const MINUTE = 60_000_000 // µs
const DAY = 24 * 60 * MINUTE

export function _text(value: unknown, limit: number): string {
  return pyStr(value !== null && value !== undefined ? value : '').replace(SAFE, '').slice(0, limit)
}

/** Order identity from a (possibly partial) Webcake payload. Never customer data. */
export async function summary(data: unknown): Promise<Record<string, any>> {
  const out: Record<string, any> = { page_id: null, display_id: '', placed_at: '', organization_id: '' }
  if (!isDict(data)) return out
  const { page_identity } = await load('webcake_dynamic')
  const [page] = await page_identity(data)
  out.page_id = page ?? null
  out.display_id = _text(pyGet(data, 'display_id'), 120)
  out.placed_at = _text(pyGet(data, 'inserted_at'), 40)
  out.organization_id = _text(pyGet(data, 'organization_id'), 100)
  // 23/11: who sent it. Field names only for customer fields; values only for non-personal identifiers.
  const { ads_code } = await import('./webcake_attribution.js')
  const [code] = ads_code(data)
  out.ads_code = _text(code, 40)
  try {
    const location = pyGet(data, 'location')
    const url = urlsplit(pyStr(pyTruthy(location) ? location : ''))
    out.location = ['http', 'https'].includes(url.scheme) ? pyHead(urlunsplit([url.scheme, url.netloc, url.path, '', '']), 500) : ''
  } catch (e) {
    if (!(e instanceof PyValueError)) throw e
    out.location = ''
  }
  const { ids } = await import('./webcake_order_attribution.js')
  let found: Record<string, string>
  try {
    found = ids(data)
  } catch {
    found = {}
  }
  out.ad_id = found.ad ?? ''
  out.campaign_id = found.campaign ?? ''
  const names = Object.keys(data).slice(0, 60).map(k => pyHead(k, 40))
  const inner = pyGet(data, 'fields')
  if (isDict(inner)) names.push(...Object.keys(inner).slice(0, 40).map(k => 'fields.' + pyHead(k, 40)))
  out.fields = names
  return out
}

/** Last 4 hex of SHA-256 of the key used (never the key) and the CRM API configuration it belongs to, if any. */
export async function key_identity(authorization: unknown): Promise<{ key_hint: string; key_config: string; key_team: string | null }> {
  const text = pyStr(authorization)
  const token = text.startsWith('Bearer ') ? text.slice(7) : ''
  if (!token) return { key_hint: '', key_config: '', key_team: null }
  const { key_digest } = await load('webcake_dynamic')
  const digest: string = await key_digest(token)
  const db = currentDb()
  const config = (await db.query<any>(
    `SELECT a.name, a.deleted_at, c.team_uuid FROM crm_domain_webcakeapiconfiguration a
       JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = a.anchor_id WHERE a.key_digest = $1 ORDER BY a.uuid LIMIT 1`, [digest])).rows[0]
  if (config) {
    const state = config.deleted_at ? ' (đã xóa)' : ''
    return { key_hint: digest.slice(-4), key_config: pyHead(config.name + state, 120), key_team: String(config.team_uuid) }
  }
  const link = (await db.query<any>('SELECT enabled, team_uuid FROM crm_domain_webcakeemployeeconnection WHERE key_digest = $1 ORDER BY uuid LIMIT 1', [digest])).rows[0]
  if (link) {
    const state = link.enabled ? '' : ' (đã tắt)'
    return { key_hint: digest.slice(-4), key_config: pyHead('Kết nối cá nhân' + state, 120), key_team: String(link.team_uuid) }
  }
  return { key_hint: digest.slice(-4), key_config: '', key_team: null }
}

export async function team_for(page_id: unknown): Promise<string | null> {
  if (!page_id) return null
  const row = (await currentDb().query<any>(
    `SELECT c.team_uuid FROM crm_domain_webcakeconnectedpage p JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
      WHERE p.page_id = $1 ORDER BY p.page_id LIMIT 1`, [String(page_id)])).rows[0]
  return row ? String(row.team_uuid) : null
}

export const RETRY_WINDOW = 15 * MINUTE

/** int(value) for a parsed JSON value; throws TypeError / ValueError like Python. */
function pyIntValue(v: unknown): number {
  if (typeof v === 'boolean') return Number(v)
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new PyValueErr('cannot convert float to integer')
    return Math.trunc(v)
  }
  if (typeof v === 'string') {
    const s = pyStrip(v)
    if (!/^[+-]?\d+(?:_\d+)*$/.test(s)) throw new PyValueErr(`invalid literal for int() with base 10: ${JSON.stringify(v)}`)
    return Number(s.replace(/_/g, ''))
  }
  throw new TypeError("int() argument must be a string, a bytes-like object or a real number")
}

/** float(value) for a parsed JSON value. */
function pyFloatValue(v: unknown): number {
  if (typeof v === 'boolean') return Number(v)
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const s = pyStrip(v).replace(/(?<=\d)_(?=\d)/g, '')
    if (/^[+-]?(?:inf|infinity|nan)$/i.test(s)) return s.toLowerCase().includes('nan') ? NaN : (s.startsWith('-') ? -Infinity : Infinity)
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) throw new PyValueErr(`could not convert string to float: ${JSON.stringify(v)}`)
    return Number(s)
  }
  throw new TypeError('float() argument must be a string or a real number')
}

class PyValueErr extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

/** Python round() of a float: half to even. */
function roundHalfEven(x: number): number {
  const r = Math.round(x)
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r
}

/** datetime.fromtimestamp(t, tz=timezone.utc) as epoch microseconds. */
function fromTimestampUs(t: number): number {
  if (Number.isNaN(t)) throw new PyValueErr('Invalid value NaN (not a number)')
  if (!Number.isFinite(t)) throw new PyValueErr('cannot convert float infinity to integer')
  let whole = Math.trunc(t)
  const frac = t - whole
  let us = roundHalfEven(frac * 1e6)
  if (us >= 1_000_000) { whole += 1; us -= 1_000_000 } else if (us < 0) { whole -= 1; us += 1_000_000 }
  const ms = whole * 1000
  if (Math.abs(ms) > 8.64e15 || new Date(ms).getUTCFullYear() > 9999 || new Date(ms).getUTCFullYear() < 1) throw new PyValueErr('year is out of range')
  return whole * 1_000_000 + us
}

/** An instant as ISO text with microseconds, UTC (SQL parameter). */
function sqlTime(v: When): string {
  return isoOf(addUsTo(v, 0))
}

/** max/min of instants, keeping the first on a tie like Python. */
const later = (a: When, b: When): When => (whenUs(b) > whenUs(a) ? b : a)

export interface RecordOptions {
  reason: string
  http_status: number
  code?: unknown
  size?: unknown
  data?: unknown
  trace_id?: unknown
  source: string
  seen_at?: When | null
  authorization?: unknown
}

/**
 * Store one refusal. Webcake resends the same delivery about 12 times; a repeat only bumps the attempt count:
 * same page, order and reason, or (when the body carries no order) same key, size and reason within 15 minutes.
 */
export async function record({ reason, http_status, code = '', size = 0, data = null, trace_id = '', source, seen_at = null, authorization = '' }: RecordOptions): Promise<any> {
  if (!REASONS.has(reason)) reason = 'invalid_request'
  const info = await summary(data)
  const key = await key_identity(authorization)
  const seen: When = seen_at ?? now()
  const bytes = Math.max(0, pyIntValue(pyTruthy(size) ? size : 0))
  return atomic(async () => {
    const db = currentDb()
    let row: any
    if (info.page_id && info.display_id) {
      row = (await db.query<any>(
        `SELECT * FROM crm_domain_webcakedeliveryrejection WHERE reason = $1 AND page_id = $2 AND display_id = $3 ORDER BY uuid LIMIT 1 FOR UPDATE`,
        [reason, String(info.page_id), info.display_id])).rows[0]
    } else {
      row = (await db.query<any>(
        `SELECT * FROM crm_domain_webcakedeliveryrejection WHERE reason = $1 AND page_id IS NULL AND display_id = '' AND key_hint = $2 AND size = $3
            AND last_seen_at >= $4 ORDER BY last_seen_at DESC LIMIT 1 FOR UPDATE`,
        [reason, key.key_hint, bytes, sqlTime(addUsTo(seen, -RETRY_WINDOW))])).rows[0]
    }
    if (row) {
      row.attempts += 1
      row.last_seen_at = later(row.last_seen_at, seen)
      await db.query('UPDATE crm_domain_webcakedeliveryrejection SET attempts = $1, last_seen_at = $2 WHERE uuid = $3',
        [row.attempts, sqlTime(row.last_seen_at), row.uuid])
      return row
    }
    return create('WebcakeDeliveryRejection', {
      reason, http_status, code: _text(code, 60), size: bytes,
      page_id: info.page_id ? String(info.page_id) : null, display_id: info.display_id, placed_at: info.placed_at,
      organization_id: info.organization_id, team_uuid: (await team_for(info.page_id)) || key.key_team,
      trace_id: _text(trace_id, 64), source, first_seen_at: sqlTime(seen), last_seen_at: sqlTime(seen),
      ads_code: info.ads_code ?? '', location: info.location ?? '', ad_id: info.ad_id ?? '',
      campaign_id: info.campaign_id ?? '', key_hint: key.key_hint, key_config: key.key_config,
      fields: info.fields ?? [],
    })
  })
}

/** json.loads(bytes): utf-8 (BOM allowed); null on ValueError / UnicodeDecodeError. */
function loadsBody(body: Buffer): unknown {
  try {
    return JSON.parse(pyDecodeUtf8(body, { sig: true }))
  } catch {
    return null
  }
}

/** Called by the receive view for every 4xx answer (except a duplicate, which is 200). */
export async function record_backend(request: Ctx, status: number, code: unknown): Promise<void> {
  let body: Buffer
  try {
    body = request.rawBody ?? Buffer.alloc(0)
  } catch { // stream already consumed: keep what we know
    body = Buffer.alloc(0)
  }
  const data = body.length ? loadsBody(body) : null
  const reason = status === 401 ? 'bad_key' : 'invalid_request'
  try {
    await record({
      reason, http_status: status, code, size: body.length, data,
      trace_id: headerValue(request.headers, 'X-Request-ID'), source: 'backend',
      authorization: headerValue(request.headers, 'Authorization'),
    })
  } catch (e) { // the log must never change the answer Webcake gets
    console.error('webcake rejection: could not record', (e as Error)?.name ?? 'Error')
  }
}

/** The buffer folder setting (crm_config.settings.WEBCAKE_BUFFER_REJECTED). */
function buffer_folder(): string {
  return pyEnv('WEBCAKE_BUFFER_REJECTED') ?? '/run/webcake-buffer-rejected'
}

const isOSError = (e: unknown) => typeof e === 'object' && e !== null && ('errno' in e || 'syscall' in e)

/** Read summary files the webcake-buffer wrote, store them, delete them. Returns how many were stored. */
export async function import_buffer(directory: string | null = null): Promise<number> {
  const folder = directory || buffer_folder()
  // Python: Path('') is '.'; an empty setting must never read (and delete) the working directory's files.
  if (!folder) return 0
  try {
    if (!statSync(folder).isDirectory()) return 0
  } catch {
    return 0
  }
  let stored = 0
  const items = readdirSync(folder).filter(name => name.endsWith('.json')).sort(pyStrCmp).slice(0, 500)
  for (const name of items) {
    const item = join(folder, name)
    try {
      const raw = JSON.parse(pyDecodeUtf8(readFileSync(item)))
      if (!isDict(raw)) throw new TypeError('indices must be integers')
      if (!('received_at' in raw)) throw new Error('KeyError')
      const seen = fromTimestampUs(pyFloatValue(raw.received_at))
      const reason = pyStr(pyGet(raw, 'reason', ''))
      const status = pyIntValue(pyGet(raw, 'status', 413))
      const code = pyStr(pyGet(raw, 'reason', ''))
      const size = pyIntValue(pyGet(raw, 'size', 0))
      const order = pyGet(raw, 'order')
      await record({
        reason, http_status: status, code, size, data: pyTruthy(order) ? order : {}, trace_id: pyStr(pyGet(raw, 'trace', '')),
        source: 'buffer', seen_at: addUsTo(new Date(0), seen),
      })
      stored += 1
    } catch (e) {
      const known = isOSError(e) || e instanceof TypeError || e instanceof SyntaxError || (e as Error)?.name === 'ValueError'
        || (e as Error)?.message === 'KeyError' || (e as Error)?.name === 'TypeError'
      if (!known) throw e
      console.warn('webcake rejection: unreadable buffer file %s', name)
    }
    try {
      unlinkSync(item)
    } catch { /* OSError */ }
  }
  return stored
}

export async function purge(): Promise<void> {
  await currentDb().query('DELETE FROM crm_domain_webcakedeliveryrejection WHERE last_seen_at < $1', [sqlTime(addUsTo(now(), -KEEP_DAYS * DAY))])
}

const pairKey = (page: unknown, number: unknown) => `${String(page)}|${String(number)}`

/** (page, order) -> (when, how) for refused orders that are in the CRM now. */
export async function recovered(rows: any[]): Promise<Map<string, [When, string]>> {
  const keys = new Set(rows.filter(r => r.page_id && r.display_id).map(r => pairKey(r.page_id, r.display_id)))
  const found = new Map<string, [When, string]>()
  if (!keys.size) return found
  const pages = [...new Set(rows.filter(r => r.page_id && r.display_id).map(r => String(r.page_id)))]
  const numbers = [...new Set(rows.filter(r => r.page_id && r.display_id).map(r => String(r.display_id)))]
  const db = currentDb()
  for (const r of (await db.query<any>(
    `SELECT page_id::text AS page_id, display_id, received_at, last_trace_id FROM crm_domain_webcakewebhookinbox
      WHERE page_id = ANY($1::uuid[]) AND display_id = ANY($2::text[])`, [pages, numbers])).rows) {
    const k = pairKey(r.page_id, r.display_id)
    if (keys.has(k)) found.set(k, [r.received_at, pyStr(r.last_trace_id ?? '').startsWith('history-') ? 'history' : 'webhook'])
  }
  for (const r of (await db.query<any>(
    'SELECT display_id, details, last_seen_at FROM crm_domain_webcakesourceorder WHERE display_id = ANY($1::text[])', [numbers])).rows) {
    let page: string
    try {
      page = pyUUID(pyStr(pyGet(isDict(r.details) ? r.details : {}, 'page_id')))
    } catch {
      continue
    }
    const k = pairKey(page, r.display_id)
    if (keys.has(k) && !found.has(k)) found.set(k, [r.last_seen_at, 'history'])
  }
  return found
}

export const LATE = 30 * MINUTE
export const MAX_SPAN = 5000

const NUMERIC = '^[0-9]{1,18}$'

function bisectLeft(a: bigint[], x: bigint): number {
  let lo = 0, hi = a.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < x) lo = mid + 1; else hi = mid }
  return lo
}
function bisectRight(a: bigint[], x: bigint): number {
  let lo = 0, hi = a.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (x < a[mid]) hi = mid; else lo = mid + 1 }
  return lo
}

/**
 * ADR-0105 (23/11): Webcake numbers every order of a workspace in sequence. A number missing between the
 * orders received that day is an order Webcake created but never sent to the CRM.
 * 25/11: the day's range comes from the Team's own orders only. A Team key can be recorded under another
 * Team's workspace ID while its pages number orders in their own workspace (Trend ~91.727 vs EDU ~57.000);
 * its numbers must not widen this Team's range. Numbers another Team received inside the range still count.
 */
export async function order_gaps(organizations: Iterable<string>, start: When, end: When, team: string | null = null): Promise<Record<string, any>> {
  const db = currentDb()
  const orgs = [...organizations].map(String)
  const teamSql = team ? ' AND team_uuid = $4' : ''
  const day = (await db.query<{ display_id: string }>(
    `SELECT display_id FROM crm_domain_webcakewebhookinbox WHERE organization_id = ANY($1::text[]) AND received_at >= $2 AND received_at < $3
       AND display_id ~ '${NUMERIC}'${teamSql}`, team ? [orgs, sqlTime(start), sqlTime(end), team] : [orgs, sqlTime(start), sqlTime(end)])).rows
  const numbers = [...new Set(day.map(r => BigInt(r.display_id)))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  if (numbers.length < 2 || numbers[numbers.length - 1] - numbers[0] > BigInt(MAX_SPAN)) {
    return { total: numbers.length, received: numbers.length, gaps: [] }
  }
  let lo = numbers[0]
  const hi = numbers[numbers.length - 1]
  // 26/11: numbers skipped between the Team's last order before this day and its first order of the day belong to
  // this day (an order at 00:14 was otherwise in no day's range). The previous day's range ends at its own last
  // number, so nothing is counted twice; a far previous number (> MAX_SPAN) never widens the day.
  const before = (await db.query<{ display_id: string }>(
    `SELECT display_id FROM crm_domain_webcakewebhookinbox WHERE organization_id = ANY($1::text[]) AND received_at < $2
       AND display_id ~ '${NUMERIC}'${team ? ' AND team_uuid = $4' : ''} AND received_at >= $3`,
    team ? [orgs, sqlTime(start), sqlTime(addUsTo(start, -3 * DAY)), team] : [orgs, sqlTime(start), sqlTime(addUsTo(start, -3 * DAY))])).rows
  let previous: bigint | null = null
  for (const r of before) {
    const n = BigInt(r.display_id)
    if (n < lo && (previous === null || n > previous)) previous = n
  }
  if (previous !== null && hi - previous <= BigInt(MAX_SPAN)) lo = previous + 1n
  const names: string[] = []
  for (let n = lo - 1n; n <= hi; n++) names.push(n.toString())
  const first = new Map<bigint, When>()
  const pulled = new Set<bigint>()
  for (const r of (await db.query<any>(
    `SELECT display_id, received_at, last_trace_id FROM crm_domain_webcakewebhookinbox WHERE organization_id = ANY($1::text[]) AND display_id = ANY($2::text[])`,
    [orgs, names])).rows) {
    const n = BigInt(pyStrip(r.display_id))
    const when: When = r.received_at
    const known = first.get(n)
    first.set(n, known === undefined || whenUs(when) < whenUs(known) ? when : known)
    if (pyStr(r.last_trace_id ?? '').startsWith('history-')) pulled.add(n)
  }
  const history = new Map<string, When>()
  for (const r of (await db.query<any>(
    'SELECT display_id, last_seen_at FROM crm_domain_webcakesourceorder WHERE organization_id = ANY($1::text[]) AND display_id = ANY($2::text[])',
    [orgs, names])).rows) history.set(r.display_id, r.last_seen_at)
  const seen = [...first.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const gaps: Record<string, any>[] = []
  let received = 0
  for (let n = lo; n <= hi; n++) {
    if (first.has(n)) received += 1
    const i = bisectLeft(seen, n)
    const prior = i > 0 && seen[i - 1] < n ? first.get(seen[i - 1])! : null
    const j = bisectRight(seen, n)
    const after = j < seen.length ? first.get(seen[j])! : null
    let got: When | null, how: string | null
    if (first.has(n)) {
      if (after === null || whenUs(first.get(n)!) <= whenUs(after) + LATE) continue
      got = first.get(n)!; how = pulled.has(n) ? 'history' : 'webhook'
    } else if (history.has(n.toString())) {
      got = history.get(n.toString())!; how = 'history'
    } else {
      got = null; how = null
    }
    gaps.push({ display_id: n.toString(), from: prior, to: after, recovered_at: got, recovered_by: how })
  }
  return { total: Number(hi - lo + 1n), received, gaps }
}

export function people_by_code(ctx: any): Record<string, any> {
  const people: Record<string, any> = {}
  const own = 'performance_employees' in ctx ? ctx.performance_employees : pyGet(ctx, 'employees', [])
  for (const e of [...(own ?? []), ...(pyGet(ctx, 'former_employees', []) ?? [])]) {
    if (pyTruthy(pyGet(e, 'code'))) {
      const key = pySplitJoin(pyStr(e.code).toUpperCase())
      if (!Object.prototype.hasOwnProperty.call(people, key)) people[key] = e
    }
  }
  return people
}

/** Refusals of the day that belong to the Team (by page/key, else by the Ads code); unknown ones only for the CEO. */
export async function team_refusals(ctx: any, team: string, start: When, end: When, people: Record<string, any>): Promise<[any, string | null, any][]> {
  const rows: [any, string | null, any][] = []
  const scope = (await currentDb().query<any>(
    `SELECT * FROM crm_domain_webcakedeliveryrejection WHERE first_seen_at >= $1 AND first_seen_at < $2 AND (team_uuid = $3 OR team_uuid IS NULL)
      ORDER BY first_seen_at`, [sqlTime(start), sqlTime(end), team])).rows
  for (const r of scope) {
    const owner = r.ads_code ? (Object.prototype.hasOwnProperty.call(people, r.ads_code) ? people[r.ads_code] : null) : null
    const row_team = r.team_uuid ? String(r.team_uuid) : (owner && pyTruthy(pyGet(owner, 'team_uuid')) ? pyStr(owner.team_uuid) : null)
    if (row_team === String(team) || (row_team === null && pyGet(ctx, 'role') === 'ceo')) rows.push([r, row_team, owner])
  }
  return rows
}

const STRPTIME_YMD = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\d|0[1-9]|[1-9]| [1-9])$/

/** (day, start, end): the Vietnam day asked for (default today) and its bounds. */
export function day_bounds(value: unknown): [string, When, When] {
  let day: string
  if (value) {
    const m = STRPTIME_YMD.exec(String(value))
    const y = m ? +m[1] : 0, mo = m ? +m[2] : 0, d = m ? +pyStrip(m[3]) : 0
    const probe = new Date(Date.UTC(2000, mo - 1, d))
    probe.setUTCFullYear(y)
    if (!m || y < 1 || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) throw validationError({ date: 'Ngày không hợp lệ.' })
    day = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  } else {
    day = localDateOf(now(), ZONE)
  }
  const start = combineMin(day)
  return [day, start, addUsTo(start, DAY)]
}

export const OPEN_GAP: ReadonlySet<string> = new Set(['missing', 'pulling', 'failed'])
export const GAP_LABELS: Record<string, string> = {
  missing: 'Chưa vào CRM', pulling: 'Đang lấy…', added: 'Đã bổ sung vào CRM',
  processing: 'Đang xử lý', held: 'Chờ kiểm tra', excluded: 'Đã loại',
  other_team: 'Không thuộc Team', test: 'Đơn thử', not_found: 'Khóa đọc không thấy đơn',
  failed: 'Chưa lấy được', paused: 'Tạm dừng', sheet: 'Đã bổ sung từ Sheet',
}
export const PULL_ERRORS: Record<string, string> = {
  auth_required: 'Khóa đọc Webcake bị từ chối', upstream_unavailable: 'Webcake không phản hồi',
  history_connection_missing: 'Chưa có khóa đọc Webcake', configuration_changed: 'Khóa đọc vừa đổi',
}
export const DONE_REASONS: ReadonlySet<string> = new Set(['imported', 'existing', 'existing_pending', 'ready'])

const label = (labels: Record<string, string>, reason: string): string => (Object.prototype.hasOwnProperty.call(labels, reason) ? labels[reason] : reason)

/** display_id -> [state, note] from the pull runs of that day, latest run last. */
export async function pulled_states(team: string, day: string): Promise<Map<string, [string, string]>> {
  const { LABELS } = await load('webcake_history')
  const states = new Map<string, [string, string]>()
  const runs = (await currentDb().query<any>(
    `SELECT * FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1 AND date_from = $2 AND NOT (display_ids = '[]'::jsonb) ORDER BY created_at`,
    [team, day])).rows
  for (const run of runs) {
    const found = new Map<unknown, number>()
    ;(run.rows as any[]).forEach((row, i) => found.set(row.display_id, i))
    for (const number of run.display_ids as string[]) {
      const i = found.get(number)
      if (['queued', 'scanning'].includes(run.state) || (run.state === 'importing' && (i === undefined || i >= run.import_cursor))) {
        states.set(number, ['pulling', ''])
      } else if (run.state === 'paused' && (i === undefined || i >= run.import_cursor)) {
        states.set(number, ['paused', ''])
      } else if (run.state === 'failed') {
        states.set(number, ['failed', Object.prototype.hasOwnProperty.call(PULL_ERRORS, run.error_code) ? PULL_ERRORS[run.error_code] : 'Lỗi khi đọc Webcake'])
      } else if (i === undefined && !pyTruthy(run.expected)) {
        // The key read no order at all that day: it cannot see the Team's pages. Keep the number open.
        states.set(number, ['failed', 'Khóa đọc không thấy đơn nào trong ngày'])
      } else if (i === undefined) {
        states.set(number, ['not_found', ''])
      } else {
        const result = i < run.results.length ? run.results[i] : {}
        const reason = pyGet(isDict(result) ? result : {}, 'reason', '')
        if (reason === 'page_unmapped') states.set(number, ['other_team', ''])
        else if (reason === 'known_test') states.set(number, ['test', ''])
        else if (!DONE_REASONS.has(reason)) states.set(number, ['failed', label(LABELS, reason)])
      }
    }
  }
  return states
}

/** ADR-0105 (23/11): where each skipped number stands now: in the CRM, held for review, or why not. */
export async function gap_states(gaps: Record<string, any>[], organizations: Iterable<string>, team: string, day: string, people: Record<string, any>): Promise<void> {
  const { LABELS } = await load('webcake_history')
  const ids = gaps.map(g => String(g.display_id))
  const db = currentDb()
  const receipts = new Map<string, any>()
  for (const r of (await db.query<any>(
    `SELECT display_id, state, reason, team_uuid, attribution FROM crm_domain_webcakewebhookinbox
      WHERE organization_id = ANY($1::text[]) AND display_id = ANY($2::text[])`, [[...organizations].map(String), ids])).rows) {
    if (!receipts.has(r.display_id) || r.state === 'accepted') receipts.set(r.display_id, r)
  }
  const runs = await pulled_states(team, day)
  // ADR-0119: a skipped number whose order the company Sheet added (its order time lies between the numbers
  // around it). One Sheet order covers one number.
  const { NEAR, created_of } = await import('./sheet_backfill.js')
  const sheet: When[] = []
  for (const r of (await db.query<any>(
    `SELECT payload FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1 AND last_trace_id LIKE 'sheet-%' AND source_day = $2`, [team, day])).rows) {
    const t = created_of(pyTruthy(r.payload) ? r.payload : {})
    if (t) sheet.push(t)
  }
  sheet.sort((a, b) => whenUs(a) - whenUs(b))
  for (const g of gaps) {
    const r = receipts.get(String(g.display_id))
    let code = '', state: string, note: string
    if (r) {
      if (r.team_uuid && String(r.team_uuid) !== String(team)) [state, note] = ['other_team', '']
      else if (r.state === 'accepted') [state, note] = ['added', '']
      else if (r.state === 'excluded') [state, note] = ['excluded', label(LABELS, r.reason)]
      else if (['received', ''].includes(r.reason)) [state, note] = ['processing', '']
      else [state, note] = ['held', label(LABELS, r.reason)]
      const a = pyTruthy(r.attribution) ? r.attribution : {}
      const sub = (k: string) => { const v = pyGet(a, k); return pyTruthy(v) ? v : {} }
      const raw = pyGet(sub('ads'), 'code')
      const radio = pyGet(sub('radio'), 'code')
      code = pySplitJoin(pyStr(pyTruthy(raw) ? raw : pyTruthy(radio) ? radio : '').toUpperCase())
    } else if (pyTruthy(g.recovered_at)) {
      [state, note] = ['added', '']
    } else {
      [state, note] = runs.get(String(g.display_id)) ?? ['missing', '']
      const lo = pyGet(g, 'from'), hi = pyGet(g, 'to')
      const hit = state === 'missing' && (lo || hi)
        ? sheet.find(t => (lo === null || whenUs(t) >= whenUs(lo) - NEAR) && (hi === null || whenUs(t) <= whenUs(hi) + NEAR)) ?? null
        : null
      if (hit) {
        sheet.splice(sheet.indexOf(hit), 1)
        ;[state, note] = ['sheet', '']
      }
    }
    const owner = code && Object.prototype.hasOwnProperty.call(people, code) ? people[code] : null
    Object.assign(g, { state, state_label: GAP_LABELS[state], note, ads_code: code, ads_name: pyGet(owner ?? {}, 'name', '') })
  }
}

export async function pull_status(team: string, organizations: string[]): Promise<Record<string, any>> {
  const history = await load('webcake_history')
  const SyncErr = history.SyncError ?? SyncError
  let configured: boolean
  try {
    configured = organizations.includes((await (history._hooks ?? history).history_config(team)).organization_id)
  } catch (e) {
    if (!(e instanceof SyncErr) && !(e instanceof SyncError)) throw e
    configured = false
  }
  const OPEN: readonly string[] = history.OPEN, RUNNING: readonly string[] = history.RUNNING
  const run = (await currentDb().query<any>(
    'SELECT * FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1 AND state = ANY($2::text[]) ORDER BY created_at LIMIT 1', [team, [...OPEN]])).rows[0]
  if (!run) return { configured, active: false, paused: false, run: null }
  // 23/11: progress of the open run. Reading covers every order of the day; importing only the chosen ones.
  const importing = run.rows.length > 0 && run.results.length === run.rows.length
  const progress = importing ? { phase: 'importing', done: run.import_cursor, total: run.rows.length }
    : { phase: 'reading', done: run.rows.length, total: run.expected }
  return {
    configured, active: RUNNING.includes(run.state), paused: run.state === 'paused',
    run: { uuid: String(run.uuid), state: run.state, date: String(run.date_from), count: run.display_ids.length, ...progress },
  }
}

/** DRF's JSON encoding of the datetimes a gap or refusal carries. */
function encodeTimes<T extends Record<string, any>>(row: T, keys: string[]): T {
  const out: Record<string, any> = { ...row }
  for (const k of keys) if (k in out) out[k] = out[k] === null || out[k] === undefined ? out[k] : drfOf(out[k])
  return out as T
}

export const WebcakeRejectionLogView = defineView({
  async get(request: Ctx) {
    const { require_connections } = await load('webcake_manage')
    const { require_team } = await import('./webcake_teams.js')
    const ctx = request.auth
    await require_connections(ctx)
    if (!['ceo', 'leader'].includes(pyGet(ctx, 'role'))) throw permissionDenied('Chỉ CEO và Leader của Team xem nhật ký nhận đơn.')
    const team = request.query.team ?? ''
    require_team(ctx, team)
    const [day, start, end] = day_bounds(request.query.date)
    await import_buffer()
    await purge()
    const db = currentDb()
    const teams: Record<string, string> = {}
    for (const t of [...(pyGet(ctx, 'teams', []) ?? []), ...(pyGet(ctx, 'webcake_teams', []) ?? [])]) {
      teams[pyStr(t.uuid)] = pyTruthy(pyGet(t, 'name')) ? t.name : pyTruthy(pyGet(t, 'code')) ? t.code : ''
    }
    const people = people_by_code(ctx)
    const rows = await team_refusals(ctx, team, start, end, people)
    const names = new Map<string, string>()
    const pageIds = [...new Set(rows.filter(([r]) => r.page_id).map(([r]) => String(r.page_id)))]
    if (pageIds.length) {
      for (const p of (await db.query<any>('SELECT page_id::text AS page_id, name FROM crm_domain_webcakeconnectedpage WHERE page_id = ANY($1::uuid[])', [pageIds])).rows) names.set(p.page_id, p.name)
    }
    const back = await recovered(rows.map(([r]) => r))
    const camps = new Map<string, string>()
    for (const [r] of rows) {
      if (r.campaign_id && !camps.has(r.campaign_id)) {
        const hit = (await db.query<any>('SELECT name FROM crm_domain_campaignday WHERE campaign_id = $1 ORDER BY date DESC LIMIT 1', [r.campaign_id])).rows[0]
        camps.set(r.campaign_id, hit?.name || '')
      }
      if (r.ad_id && !camps.has('ad:' + r.ad_id)) {
        const hit = (await db.query<any>('SELECT evidence FROM crm_domain_webcakeadsidentity WHERE key = $1 ORDER BY key LIMIT 1', ['ad:' + r.ad_id])).rows[0]?.evidence
        camps.set('ad:' + r.ad_id, isDict(hit) ? pyGet(hit, 'campaign_name', '') : '')
      }
    }
    const organizations: string[] = (await db.query<any>(
      'SELECT DISTINCT organization_id FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = $1', [team])).rows.map(r => r.organization_id)
    const spaces = new Map<string, string>()
    for (const w of (await db.query<any>('SELECT organization_id, name FROM crm_domain_webcakeworkspace')).rows) spaces.set(w.organization_id, w.name)
    const named = organizations.find(o => spaces.has(o))
    const workspace = named !== undefined ? spaces.get(named)! : ''
    const counts = (await db.query<{ received: number; held: number }>(
      `SELECT count(*)::int AS received, count(*) FILTER (WHERE NOT (state = 'accepted'))::int AS held FROM crm_domain_webcakewebhookinbox
        WHERE team_uuid = $1 AND received_at >= $2 AND received_at < $3`, [team, sqlTime(start), sqlTime(end)])).rows[0]
    const results: Record<string, any>[] = []
    for (const [r, row_team, owner] of rows) {
      const got = back.get(pairKey(r.page_id, r.display_id))
      const org = r.organization_id || (row_team && organizations.length ? organizations[0] : '')
      results.push({
        id: String(r.uuid), reason: r.reason, status: r.http_status, code: r.code, size: r.size,
        page_id: r.page_id ? String(r.page_id) : null, page_name: r.page_id ? names.get(String(r.page_id)) ?? '' : '',
        location: r.location, display_id: r.display_id, placed_at: r.placed_at,
        seen_at: r.first_seen_at, last_seen_at: r.last_seen_at, attempts: r.attempts,
        team_known: row_team !== null, team_name: row_team ? teams[row_team] ?? '' : '',
        workspace: org ? spaces.get(org) ?? '' : '', organization_id: org,
        ads_code: r.ads_code, ads_name: pyGet(owner ?? {}, 'name', ''),
        campaign: camps.get(r.campaign_id) || camps.get('ad:' + r.ad_id) || '',
        campaign_id: r.campaign_id, ad_id: r.ad_id,
        key_hint: r.key_hint, key_config: r.key_config, fields: r.fields,
        recovered_at: got ? got[0] : null, recovered_by: got ? got[1] : null,
      })
    }
    // 23/11: a refused order with a Webcake number can be read back like a skipped one; same states.
    const numbered = results.filter(x => x.display_id).map(x => ({ display_id: x.display_id, recovered_at: x.recovered_at }) as Record<string, any>)
    await gap_states(numbered, organizations, team, day, {})
    const states = new Map(numbered.map(x => [x.display_id, x]))
    for (const x of results) {
      const g = states.get(x.display_id) ?? {}
      Object.assign(x, { state: g.state ?? '', state_label: g.state_label ?? '', note: g.note ?? '' })
    }
    const missing = results.filter(r => !pyTruthy(r.recovered_at)).length
    const webcake = await order_gaps(organizations, start, end, team)
    await gap_states(webcake.gaps, organizations, team, day, people)
    // 26/11/2026: an opened skipped number shows the Team's orders just before and after it.
    const { employee_codes, gap_neighbors } = await import('./review_detail.js')
    await gap_neighbors(webcake.gaps.filter((g: any) => OPEN_GAP.has(g.state)), organizations, team, employee_codes(request.auth))
    const gap_missing = webcake.gaps.filter((g: any) => OPEN_GAP.has(g.state)).length
    const pull = await pull_status(team, organizations)
    return {
      date: day, received: counts.received, held: counts.held, rejected: results.length,
      missing, recovered: results.length - missing, limit: 16384,
      results: results.map(x => encodeTimes(x, ['seen_at', 'last_seen_at', 'recovered_at'])),
      webcake_total: webcake.total, webcake_received: webcake.received,
      gap_missing, gaps: webcake.gaps.map((g: any) => encodeTimes(g, ['from', 'to', 'recovered_at'])),
      workspace: { organization_id: organizations.length ? organizations[0] : '', name: workspace },
      can_name_workspace: pyGet(ctx, 'role') === 'ceo', pull,
    }
  },
}, SETUP_OPTIONS)

const DIGITS = /^[0-9]{1,18}$/

/** request.data.get(...) on a JSON body that is not an object fails in Python (AttributeError, 500). */
function dataDict(request: Ctx): Record<string, any> {
  const data = request.data ?? {}
  if (!isDict(data)) throw new Error("AttributeError: 'list' object has no attribute 'get'")
  return data
}

/**
 * ADR-0105 (23/11): the CEO or the Team Leader picks skipped numbers of one day; the CRM reads exactly those
 * orders from Webcake with the read key and judges them like any webhook order (held ones go to review).
 */
export const WebcakeGapPullView = defineView({
  post(request: Ctx) {
    return atomic(async () => {
      const { require_connections } = await load('webcake_manage')
      const { require_team } = await import('./webcake_teams.js')
      const history = await load('webcake_history')
      const { lock } = await import('./webcake_blacklist.js')
      const ctx = request.auth
      await require_connections(ctx)
      if (!['ceo', 'leader'].includes(pyGet(ctx, 'role'))) throw permissionDenied('Chỉ CEO và Leader của Team lấy đơn về CRM.')
      const data = dataDict(request)
      const team = pyStr(pyGet(data, 'team', ''))
      require_team(ctx, team, true)
      const [day, start, end] = day_bounds(pyStr(pyGet(data, 'date', '')))
      let ids: any = pyGet(data, 'display_ids')
      if (!Array.isArray(ids) || !(ids.length >= 1 && ids.length <= 200) || !ids.every(i => DIGITS.test(pyStr(i)))) {
        throw validationError({ display_ids: 'Chọn từ 1 đến 200 mã đơn Webcake.' })
      }
      ids = [...new Set((ids as unknown[]).map(i => BigInt(pyStr(i)).toString()))].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0))
      const db = currentDb()
      const organizations: string[] = (await db.query<any>(
        'SELECT DISTINCT organization_id FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = $1', [team])).rows.map(r => r.organization_id)
      const SyncErr = history.SyncError ?? SyncError
      let c: Record<string, any>
      try {
        c = await (history._hooks ?? history).history_config(team)
      } catch (e) {
        if (e instanceof SyncErr || e instanceof SyncError) throw validationError('Chưa có khóa đọc Webcake cho workspace của Team.')
        throw e
      }
      if (!organizations.includes(c.organization_id)) throw validationError('Khóa đọc Webcake không thuộc workspace của Team.')
      await lock('webcake-history:' + team)
      const OPEN: readonly string[] = history.OPEN
      if ((await db.query('SELECT 1 FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1 AND state = ANY($2::text[]) LIMIT 1', [team, [...OPEN]])).rows.length) {
        throw validationError('Đang có lượt lấy đơn khác (đang chạy hoặc tạm dừng). Chờ xong hoặc tiếp tục lượt đó.')
      }
      const gaps = (await order_gaps(organizations, start, end, team)).gaps as Record<string, any>[]
      await gap_states(gaps, organizations, team, day, {})
      const allowed = new Set(gaps.filter(g => ['missing', 'failed'].includes(g.state)).map(g => g.display_id))
      const refused = (await team_refusals(ctx, team, start, end, people_by_code(ctx)))
        .filter(([r]) => r.display_id && DIGITS.test(r.display_id)).map(([r]) => ({ display_id: r.display_id, recovered_at: null }) as Record<string, any>)
      await gap_states(refused, organizations, team, day, {})
      for (const x of refused) if (['missing', 'failed'].includes(x.state)) allowed.add(x.display_id)
      if (!(ids as string[]).every(i => allowed.has(i))) throw validationError({ display_ids: 'Chỉ lấy được số đơn đang “Chưa vào CRM” của ngày này.' })
      const last = addUsTo(end, -1)
      const current = now()
      const until: When = whenUs(last) < whenUs(current) ? last : current
      // 26/11: a number skipped overnight (between yesterday's last order and today's first) may have been placed
      // late yesterday, so the read starts from the day of the order received just before it.
      const chosen = new Set(ids as string[])
      let earliest: When | null = null
      for (const g of gaps) if (chosen.has(g.display_id) && g.from && (earliest === null || whenUs(g.from) < whenUs(earliest))) earliest = g.from
      const earliestDay = earliest !== null ? pyDateOf(pyAstimezone(addUsTo(earliest, 0), ZONE)) : null
      const date_from = earliestDay !== null && earliestDay < day ? earliestDay : day
      const run = await create('WebcakeHistoryRun', {
        team_uuid: team, actor_uuid: ctx.employee_uuid, organization_id: c.organization_id,
        date_from, until: sqlTime(until), credential_revision: await (history._hooks ?? history).revision(c), display_ids: ids,
      })
      await create('Audit', {
        actor_uuid: ctx.employee_uuid, action: 'webcake_history.pull_gaps', kind: 'webcake_history',
        object_uuid: run.uuid, after: { team_uuid: team, date: day, count: ids.length },
      })
      return respond(202, { uuid: String(run.uuid), count: ids.length })
    })
  },
}, SETUP_OPTIONS)

/** ADR-0105 (23/11): the CEO names a Webcake workspace once; Webcake only sends its numeric ID. */
export const WebcakeWorkspaceView = defineView({
  async put(request: Ctx) {
    const { require_connections } = await load('webcake_manage')
    const ctx = request.auth
    await require_connections(ctx)
    if (pyGet(ctx, 'role') !== 'ceo') throw permissionDenied('Chỉ CEO đặt tên workspace Webcake.')
    const data = dataDict(request)
    const org = pyStrip(pyStr(pyGet(data, 'organization_id', '')))
    const name = pySplitJoin(pyStr(pyGet(data, 'name', '')))
    const db = currentDb()
    if (!/^[A-Za-z0-9-]{1,100}$/.test(org)
      || !(await db.query('SELECT 1 FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 LIMIT 1', [org])).rows.length) {
      throw validationError({ organization_id: 'Workspace không có trong kết nối Webcake.' })
    }
    if (!([...name].length >= 1 && [...name].length <= 120)) throw validationError({ name: 'Tên workspace từ 1 đến 120 ký tự.' })
    await atomic(async () => {
      await db.query(
        `INSERT INTO crm_domain_webcakeworkspace (organization_id, name, updated_by, updated_at) VALUES ($1, $2, $3, $4)
          ON CONFLICT (organization_id) DO UPDATE SET name = EXCLUDED.name, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [org, name, pyGet(ctx, 'employee_uuid'), now()])
    })
    return { organization_id: org, name }
  },
}, SETUP_OPTIONS)
