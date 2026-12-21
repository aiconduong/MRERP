// Port of rewards_domain/kanban_ranking.py: company Test leaderboard through the dedicated Kanban projection only.
// fetch_projection signs an EdDSA JWT (PyJWT 2.x layout) with node:crypto and reads the projection through
// httpFetch() without following redirects.
import { createPrivateKey, sign as signBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ApiError, currentDb, defineView, httpFetch, now, respond, validationError } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { settings } from '../config/settings.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee, Team } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { VIEW_REWARDS } from './capabilities.js'

export const PATH = '/mrekanban/api/test-ranking/'

/** APIException(503, code 'kanban_unavailable'). */
export class SourceUnavailable extends ApiError {
  static default_detail = 'Không tải được bảng Test từ MREKANBAN. Vui lòng thử lại.'
  static default_code = 'kanban_unavailable'
  constructor(detail: string = SourceUnavailable.default_detail) { super(503, detail, SourceUnavailable.default_code) }
}

// ---------------------------------------------------------------- Python error semantics
// The view turns OSError/ValueError/KeyError/TypeError/PyJWTError into 503; anything else (AttributeError) is a 500.
export class PyValueError extends Error { override name = 'ValueError' }
export class PyKeyError extends Error { override name = 'KeyError' }
export class PyTypeError extends Error { override name = 'TypeError' }
export class PyOSError extends Error { override name = 'OSError' }
export class PyAttributeError extends Error { override name = 'AttributeError' }

export const is_dict = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** obj[key] for a str key. */
export function py_item(obj: unknown, key: string): any {
  if (is_dict(obj)) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) throw new PyKeyError(key)
    return obj[key]
  }
  throw new PyTypeError('not subscriptable by str')
}

/** obj.get(key) (None when missing); AttributeError when obj is not a dict. */
export function py_get(obj: unknown, key: unknown): any {
  if (!is_dict(obj)) throw new PyAttributeError("object has no attribute 'get'")
  if (key !== null && typeof key === 'object') throw new PyTypeError('unhashable type')
  const k = String(key)
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : null
}

/** `key in dict` for a dict keyed by str. */
function py_in(key: unknown, dict: Map<string, unknown>): boolean {
  if (key !== null && typeof key === 'object') throw new PyTypeError('unhashable type')
  return typeof key === 'string' && dict.has(key)
}

/** str(uuid.UUID(value)) */
export function py_UUID(value: unknown): string {
  if (value === null || value === undefined) throw new PyTypeError('one of the hex, bytes, bytes_le, fields, or int arguments must be given')
  if (typeof value !== 'string') throw new PyAttributeError("object has no attribute 'replace'")
  const hex = value.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9A-Fa-f]{32}$/.test(hex)) throw new PyValueError('badly formed hexadecimal UUID string')
  const h = hex.toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** Python == for JSON values (True == 1, 1 == 1.0, deep for dict/list). */
export function py_eq(a: unknown, b: unknown): boolean {
  const num = (v: unknown) => (typeof v === 'boolean' ? Number(v) : v)
  if ((typeof a === 'number' || typeof a === 'boolean') && (typeof b === 'number' || typeof b === 'boolean')) return num(a) === num(b)
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => py_eq(x, b[i]))
  }
  if (is_dict(a) || is_dict(b)) {
    if (!is_dict(a) || !is_dict(b)) return false
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && py_eq(a[k], b[k]))
  }
  return a === b
}

/** Python str comparison (code points). */
export const py_cmp = (a: string, b: string): number => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

// ---------------------------------------------------------------- signing and transport

/** jwt.encode(payload, pem, algorithm='EdDSA', headers={'kid': kid}) as PyJWT 2.x lays it out (sorted header). */
export function jwt_encode_eddsa(payload: Record<string, unknown>, key: Buffer, kid: unknown): string {
  if (typeof kid !== 'string') throw new PyTypeError('Key ID header parameter must be a string')
  let privateKey
  try { privateKey = createPrivateKey(key) } catch { throw new PyValueError('Could not deserialize key data.') }
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new PyValueError('Expecting a EllipticCurvePrivateKey/PublicKey.')
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url')
  const signing = `${enc({ alg: 'EdDSA', kid, typ: 'JWT' })}.${enc(payload)}`
  return `${signing}.${signBytes(null, Buffer.from(signing), privateKey).toString('base64url')}`
}

/** build_opener(NoRedirect).open(request, timeout=8).read(2_000_001) + json.loads. */
export async function open_json(url: string, init: { method: string; headers: Record<string, string>; body?: Buffer }): Promise<any> {
  let res: Response
  try {
    res = await httpFetch(url, { method: init.method, headers: init.headers, body: init.body ? new Uint8Array(init.body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(8000) })
  } catch (e) {
    throw new PyOSError(`urlopen error: ${(e as Error).message}`)
  }
  if (res.status < 200 || res.status > 299) throw new PyOSError(`HTTP Error ${res.status}`)
  const chunks: Buffer[] = []
  let size = 0
  if (res.body) {
    const reader = res.body.getReader()
    while (size <= 2_000_000) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value)); size += value.length
    }
    if (size > 2_000_000) await reader.cancel().catch(() => {})
  }
  if (size > 2_000_000) throw new PyValueError('source too large')
  const text = Buffer.concat(chunks).toString('utf8')
  try { return JSON.parse(text) } catch (e) { throw new PyValueError((e as Error).message) }
}

// ---------------------------------------------------------------- module functions

export function load_config(): any {
  const path = settings().KANBAN_RANKING_CONFIG ?? ''
  if (!path) throw new SourceUnavailable('Chưa cấu hình kết nối MREKANBAN.')
  let text: string
  try { text = readFileSync(path, 'utf8') } catch (e) { throw new PyOSError((e as Error).message) }
  try { return JSON.parse(text) } catch (e) { throw new PyValueError((e as Error).message) }
}

const str_arg = (v: unknown): string => { if (typeof v !== 'string') throw new PyTypeError('expected str'); return v }

export async function fetch_projection(config: any, month: string): Promise<any> {
  const origin = urlsplit(str_arg(py_item(config, 'origin')))
  if (origin.scheme !== 'https' || !origin.hostname || origin.username || origin.password
      || !['', '/'].includes(origin.path) || origin.query || origin.fragment) {
    throw new PyValueError('invalid origin')
  }
  const target = PATH + '?' + new URLSearchParams({ month }).toString()
  // Backdate within a fixed 30-second lifetime; tolerate small clock skew without extending the server's expiry window.
  const issued = Math.floor(now().getTime() / 1000) - 2
  let key: Buffer
  try { key = readFileSync(str_arg(py_item(config, 'private_key_path'))) } catch (e) { if (e instanceof PyTypeError) throw e; throw new PyOSError((e as Error).message) }
  const token = jwt_encode_eddsa({
    iss: 'mrerp-test-ranking', aud: 'mrekanban-test-ranking', iat: issued, exp: issued + 30, scope: 'test-ranking:read',
    method: 'GET', target,
  }, key, py_item(config, 'key_id'))
  return open_json(`https://${origin.netloc}${target}`, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } })
}

export interface TestRankingRow {
  employee_uuid: string
  employee_code: string
  display_name: string
  win_count: number
  /** User 16/12/2026: same number of win codes → lower test cost per win code ranks higher. Null when no win card carries a cost. */
  test_cost: number | null
  cost_per_win: number | null
  rank: number
  teams: { team_uuid: string; team_name: string; win_count: number }[]
}

export async function aggregate(data: any, config: any, month: string): Promise<Record<string, unknown>> {
  const version = py_item(data, 'version')
  if (!py_eq(version, 1) || py_item(data, 'month') !== month || typeof py_item(data, 'configured') !== 'boolean') throw new PyValueError('invalid projection')
  const cards = py_item(data, 'cards')
  if (!Array.isArray(cards) || cards.length > 10000) throw new PyValueError('invalid cards')
  const db = currentDb()
  const people = new Map((await db.query<Employee>('SELECT * FROM people_domain_employee ORDER BY employee_code')).rows.map(e => [e.uuid, e]))
  const teams = new Map((await db.query<Team>('SELECT * FROM people_domain_team ORDER BY name')).rows.map(t => [t.uuid, t]))
  const counts = new Map<string, number>() // key: JSON [employee_id, team_id]
  const costs = new Map<string, { sum: number; cards: number }>() // key: employee_id; only win cards whose projection carries a cost
  const pending = new Map<string, number>()
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
  const seen = new Map<string, unknown>()
  for (const card of cards) {
    const card_id = py_UUID(py_item(card, 'card_id'))
    py_UUID(py_item(card, 'board_id')); py_UUID(py_item(card, 'workspace_id'))
    if (seen.has(card_id)) {
      if (!py_eq(seen.get(card_id), card)) throw new PyValueError('conflicting card')
      continue
    }
    seen.set(card_id, card)
    const workspace = py_item(card, 'workspace_id')
    const team_id = py_get(py_item(config, 'workspaces'), workspace)
    if (!py_in(team_id, teams)) { bump(pending, 'unmapped_workspace'); continue }
    const status = py_item(card, 'status')
    if (!['ready', 'no_author', 'multiple_authors', 'unmapped_author'].includes(status)) throw new PyValueError('invalid status')
    if (status !== 'ready') { bump(pending, status); continue }
    const author = py_item(card, 'author_id')
    if (typeof author !== 'string' || !author) throw new PyValueError('invalid author')
    const employee_id = py_get(py_item(config, 'authors'), author)
    if (!py_in(employee_id, people)) { bump(pending, 'unmapped_employee'); continue }
    bump(counts, JSON.stringify([employee_id, team_id]))
    // Optional "cost" (VND, read from the Trello card by MREKANBAN). Absent or null means the card states no cost.
    const cost = (card as Record<string, unknown>).cost
    if (cost !== undefined && cost !== null) {
      if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 1e12) throw new PyValueError('invalid cost')
      const c = costs.get(employee_id) ?? { sum: 0, cards: 0 }
      c.sum += cost; c.cards += 1; costs.set(employee_id, c)
    }
  }
  const totals = new Map<string, number>()
  const pairs = [...counts.entries()].map(([k, count]) => { const [p, t] = JSON.parse(k) as [string, string]; return { p, t, count } })
  for (const { p, count } of pairs) totals.set(p, (totals.get(p) ?? 0) + count)
  const perWin = (p: string) => { const c = costs.get(p); return c && c.cards ? Math.round(c.sum / c.cards) : null }
  // Fewer wins lose; on equal wins the lower cost per win code wins, people without a cost come after those with one.
  const byCost = (a: string, b: string) => { const x = perWin(a), y = perWin(b); return x === y ? 0 : x === null ? 1 : y === null ? -1 : x - y }
  const ordered = [...totals.keys()].sort((a, b) =>
    (totals.get(b)! - totals.get(a)!) || byCost(a, b) || py_cmp(people.get(a)!.employee_code, people.get(b)!.employee_code) || py_cmp(a, b))
  const sortedPairs = [...pairs].sort((x, y) => py_cmp(x.p, y.p) || py_cmp(x.t, y.t))
  const rows: TestRankingRow[] = []
  let previous: string | null = null, rank = 0
  for (const pk of ordered) {
    const key = JSON.stringify([totals.get(pk), perWin(pk)])
    if (key !== previous) rank += 1
    previous = key
    const person = people.get(pk)!
    rows.push({
      employee_uuid: pk, employee_code: person.employee_code, display_name: person.display_name, win_count: totals.get(pk)!,
      test_cost: costs.get(pk)?.sum ?? null, cost_per_win: perWin(pk), rank,
      teams: sortedPairs.filter(x => x.p === pk).map(x => ({ team_uuid: x.t, team_name: teams.get(x.t)!.name, win_count: x.count })),
    })
  }
  return {
    month, results: rows, pending_count: [...pending.values()].reduce((a, b) => a + b, 0),
    pending_reasons: Object.fromEntries(pending), total_wins: [...totals.values()].reduce((a, b) => a + b, 0),
    configured: py_item(data, 'configured'), updated_at: py_item(data, 'generated_at'),
  }
}

/** Test seam for unittest.mock.patch('rewards_domain.kanban_ranking.load_config' / '.fetch_projection'). */
export const _deps = { load_config, fetch_projection }

const MONTH_RE = /^20\p{Nd}{2}-(0[1-9]|1[0-2])$/u

export const TestLeaderboardView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const month = request.query.month ?? ''
    if (!MONTH_RE.test(month)) throw validationError('Chọn tháng hợp lệ.')
    let result
    try {
      const config = await _deps.load_config()
      result = await aggregate(await _deps.fetch_projection(config, month), config, month)
    } catch (e) {
      if (e instanceof SourceUnavailable || e instanceof PyAttributeError) throw e
      if (e instanceof ApiError) throw e
      throw new SourceUnavailable()
    }
    return respond(200, result, { 'cache-control': 'no-store' })
  },
})
