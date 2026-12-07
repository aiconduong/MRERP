// Port of crm_domain/webcake_blacklist.py.
// Private, atomically replaced configuration. Customer numbers never enter logs.
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ApiError, type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PY_WS, RE_D, isDict, pyDecodeUtf8, pyEnv, pyGet, pyJsonDumpsU, pyLen, pyStr, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { Conflict } from './services.js'
import { drfUtc, pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'

export class BlacklistUnavailable extends Error {
  constructor(msg = 'blacklist_unavailable') { super(msg); this.name = 'BlacklistUnavailable' }
}

/** ValueError('invalid_phone') */
export class InvalidPhone extends Error {
  constructor() { super('invalid_phone'); this.name = 'ValueError' }
}


const PHONE_CHARS = new RegExp(`^[+0-9${PY_WS}().-]+$`, 'u')
const PHONE_SEPARATORS = new RegExp(`[${PY_WS}().-]`, 'gu')

export function normalize_phone(value: unknown): string {
  // Strings only: leading zeroes must not be reconstructed from numeric input.
  if (typeof value !== 'string' || !PHONE_CHARS.test(value)) throw new InvalidPhone()
  const number = value.replace(PHONE_SEPARATORS, '')
  if (!/^\+?[0-9]{6,20}$/.test(number)) throw new InvalidPhone()
  return number.replace(/^\++/, '')
}

export function path(): string {
  return pyEnv('WEBCAKE_BLACKLIST_PATH') ?? '/run/webcake-blacklist/phone-blacklist.json'
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export async function read(): Promise<any> {
  try {
    const p = path()
    if ((await stat(p)).size > 10 * 1024 * 1024) throw new Error()
    const data = JSON.parse(pyDecodeUtf8(await readFile(p)))
    if (!isDict(data)) throw new Error()
    const version = pyGet(data, 'version')
    if (!isInt(version) || version < 1 || !Array.isArray(pyGet(data, 'entries'))) throw new Error()
    const seen = new Set<string>()
    for (const row of data.entries) {
      if (!isDict(row) || !Object.prototype.hasOwnProperty.call(row, 'phone')) throw new Error()
      const number = normalize_phone(row.phone)
      if (number !== row.phone || seen.has(number) || typeof pyGet(row, 'blocked') !== 'boolean' || typeof pyGet(row, 'reason') !== 'string') throw new Error()
      seen.add(number)
    }
    return data
  } catch {
    throw new BlacklistUnavailable('blacklist_unavailable')
  }
}

export const PH_KEY = new RegExp(`^(?:63|0)?(9${RE_D}{9})$`, 'u')

/** ADR-0125: the match key of a phone. A Philippine mobile is written 639XXXXXXXXX (orders), 09XXXXXXXXX or
 * 9XXXXXXXXX (the Sheet list); all three meet at 9XXXXXXXXX. Any other number keeps its exact string, so a
 * Vietnamese, Malaysian or Thai number never meets a Philippine one. */
export function phone_key(number: unknown): string {
  const s = pyTruthy(number) ? pyStr(number) : ''
  const m = PH_KEY.exec(s)
  return m ? m[1] : s
}

export const TH_KEY = new RegExp(`^(?:66|0)?([689]${RE_D}{8})$`, 'u')
export const MY_KEY = new RegExp(`^(?:60|0)?(1${RE_D}{8,9})$`, 'u')

/** ADR-0125 phase B: the key of a Team's own list (one country per Team); never for the shared file. */
export function team_key(number: unknown): string {
  const s = pyTruthy(number) ? pyStr(number) : ''
  for (const rule of [PH_KEY, TH_KEY, MY_KEY]) {
    const m = rule.exec(s)
    if (m) return m[1]
  }
  return s
}

export const _keys: { basis: string | null; keys: ReadonlySet<string> } = { basis: null, keys: new Set() }

/** The keys of the shared file, built once per file version (not 2,000 comparisons per order). */
export function blocked_keys(data: any): ReadonlySet<string> {
  const basis = `${data.version}:${data.entries.length}`
  if (_keys.basis !== basis) {
    _keys.keys = new Set(data.entries.filter((e: any) => e.blocked).map((e: any) => phone_key(e.phone)))
    _keys.basis = basis
  }
  return _keys.keys
}

/** [file version, blocked]. A Team's own Sheet list (TeamPhoneBlock) applies to that Team only. */
export async function check(number: unknown, team: string | null = null): Promise<[number, boolean]> {
  const data = await read()
  const key = phone_key(number)
  let blocked = !!key && blocked_keys(data).has(key)
  if (!blocked && team && key) {
    const r = await currentDb().query('SELECT 1 FROM crm_domain_teamphoneblock WHERE team_uuid = $1::uuid AND key = $2 LIMIT 1', [team, team_key(number)])
    blocked = r.rows.length > 0
  }
  return [data.version, blocked]
}

/** WebcakeLock get_or_create + select_for_update().get(key=key) */
export async function lock(key: string): Promise<{ key: string }> {
  const db = currentDb()
  await db.query('INSERT INTO crm_domain_webcakelock (key) VALUES ($1) ON CONFLICT (key) DO NOTHING', [key])
  return (await db.query<{ key: string }>('SELECT key FROM crm_domain_webcakelock WHERE key = $1 FOR UPDATE', [key])).rows[0]
}

export function require_manager(ctx: any): void {
  if (!['ceo', 'accountant'].includes(ctx?.role)) throw permissionDenied('Chỉ CEO/Kế toán được quản lý blacklist.')
}

export function parse_numbers(values: unknown): [string[], number[], number] {
  if (!Array.isArray(values) || values.length > 50000) throw validationError('Danh sách tối đa 50.000 số, mỗi số là chuỗi.')
  const good: string[] = [], invalid: number[] = []
  let duplicates = 0
  const seen = new Set<string>()
  values.forEach((value, i) => {
    const index = i + 1
    if (typeof value === 'string' && !pyStrip(value)) return
    let number: string
    try { number = normalize_phone(value) } catch { invalid.push(index); return }
    if (seen.has(number)) duplicates += 1
    else { seen.add(number); good.push(number) }
  })
  return [good, invalid, duplicates]
}

export async function atomic_write(p: string, value: unknown): Promise<void> {
  const name = join(dirname(p), '.blacklist-' + randomBytes(6).toString('hex'))
  const f = await open(name, 'wx', 0o600)
  try {
    try {
      // API and worker may run as different UIDs. Atomic replacement must not
      // turn the private worker-readable file into an API-root-only file.
      if (process.platform !== 'win32') {
        const owner = await stat(existsSync(p) ? p : dirname(p))
        await f.chown(owner.uid, owner.gid)
      }
      await f.writeFile(pyJsonDumpsU(value), 'utf8')
      await f.sync()
    } finally {
      await f.close()
    }
    await rename(name, p)
    if (process.platform !== 'win32') {
      const directory = await open(dirname(p), 'r')
      try { await directory.sync() } finally { await directory.close() }
    }
  } finally {
    if (existsSync(name)) await unlink(name)
  }
}

export async function update(ctx: any, version: unknown, numbers: unknown, blocked: unknown, reason: unknown) {
  return atomic(async () => {
    require_manager(ctx)
    if (typeof reason !== 'string' || !pyStrip(reason) || pyLen(reason) > 1000 || typeof blocked !== 'boolean') {
      throw validationError('Cần trạng thái và lý do thay đổi (tối đa 1.000 ký tự).')
    }
    await lock('blacklist:write')
    let old: any
    try { old = await read() } catch (e) {
      if (e instanceof BlacklistUnavailable) throw validationError('File blacklist thiếu/hỏng; cần khôi phục bản trước.')
      throw e
    }
    if (!isInt(version) || old.version !== version) throw Conflict()
    const [good, invalid, duplicates] = parse_numbers(numbers)
    if (invalid.length || !good.length) {
      // ValidationError(dict): list items become strings, a plain string value stays a string (DRF).
      throw new ApiError(400, { invalid_rows: invalid.map(String), detail: 'Sửa các số không hợp lệ trước khi lưu.' })
    }
    const entries = new Map<string, any>(old.entries.map((e: any) => [e.phone, { ...e }]))
    const at = pyIsoUtc(now())
    const why = pyStrip(reason)
    for (const number of good) {
      entries.set(number, { phone: number, blocked, reason: why, updated_at: at, updated_by: ctx.employee_uuid })
    }
    const event = { version: version + 1, actor: ctx.employee_uuid, at, reason: why, blocked, count: good.length, previous_version: version }
    const data = { version: version + 1, entries: [...entries.values()], audit: [...(pyGet(old, 'audit', []) as any[]), event] }
    if (Buffer.byteLength(pyJsonDumpsU(data), 'utf8') > 10 * 1024 * 1024) {
      throw validationError('Cấu hình vượt 10 MB; cần bảo trì trước khi thêm. File hiện tại được giữ nguyên.')
    }
    const p = path()
    await atomic_write(join(dirname(p), `phone-blacklist.v${version}.json`), old)
    // The file includes its own audit, durable even if the process stops before DB commit.
    await currentDb().query(
      `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
       VALUES ($1, $2, 'webcake.blacklist', 'webcake', '00000000-0000-0000-0000-000000000000', $3, $4, $5, $6)`,
      [randomUUID(), ctx.employee_uuid, JSON.stringify({ version }), JSON.stringify(event), why, now().toISOString()])
    await atomic_write(p, data)
    return { version: data.version, updated: good.length, duplicates }
  })
}

/** ADR-0125: each Team's own list is counted here, read-only. Counts, the Sheet it is read from and when; never a number. */
export async function team_lists(ctx: any) {
  const names = new Map<string, string>()
  for (const t of (ctx?.teams ?? [])) {
    if (isDict(t)) names.set(pyStr(pyGet(t, 'uuid')), pyTruthy(pyGet(t, 'name')) ? t.name : '')
  }
  const db = currentDb()
  const sources = new Map<string, { title: string; last_ok_at: string | null; last_error: string }>()
  for (const s of (await db.query<any>(`SELECT team_uuid::text AS team_uuid, title, last_ok_at, last_error FROM crm_domain_webcakesheetsource
      WHERE kind = 'blacklist' AND enabled`)).rows) sources.set(s.team_uuid, s)
  const rows: any[] = []
  for (const row of (await db.query<any>(`SELECT team_uuid::text AS team_uuid, COUNT(id) AS n, MAX(first_seen_at) AS last
      FROM crm_domain_teamphoneblock GROUP BY team_uuid`)).rows) {
    const team = row.team_uuid
    const src = sources.get(team)
    rows.push({
      team_uuid: team, team_name: names.get(team) ?? '', count: Number(row.n),
      source: src ? 'sheet' : 'file', sheet_title: src ? src.title : '',
      read_at: src ? drfUtc(src.last_ok_at) : null, error: !!(src && src.last_error),
      updated_at: drfUtc(row.last),
    })
  }
  const key = (r: any): [string, string] => [r.team_name || 'zzz', r.team_uuid]
  return rows.sort((a, b) => {
    const [x1, x2] = key(a), [y1, y2] = key(b)
    return pyStrCmp(x1, y1) || pyStrCmp(x2, y2)
  })
}

/** Python int(str) for query parameters: surrounding whitespace, sign, '_' between digits. */
function pyInt(raw: unknown): number {
  if (typeof raw === 'number') return raw
  const s = pyStrip(String(raw))
  if (!/^[+-]?\d+(?:_\d+)*$/.test(s)) throw new Error('ValueError')
  return Number(s.replace(/_/g, ''))
}

function body(ctx: Ctx): Record<string, any> {
  const data = ctx.data ?? {}
  if (!isDict(data)) throw new Error("AttributeError: 'list' object has no attribute 'get'")
  return data
}

export const BlacklistView = defineView({
  async get(ctx) {
    require_manager(ctx.auth)
    let data: any
    try { data = await read() } catch (e) {
      if (e instanceof BlacklistUnavailable) return respond(503, { detail: 'File blacklist thiếu hoặc hỏng. Đơn mới đang được giữ chờ.' })
      throw e
    }
    const term = pyStrip(ctx.query.search ?? '')
    let page: number
    try { page = Math.max(1, pyInt(ctx.query.page ?? 1)) } catch { throw validationError('Trang không hợp lệ.') }
    let rows = (data.entries as any[]).filter(e => e.phone.includes(term))
    const state = ctx.query.state ?? 'all'
    if (!['all', 'blocked', 'unblocked'].includes(state)) throw validationError('Trạng thái blacklist không hợp lệ.')
    if (state !== 'all') rows = rows.filter(e => e.blocked === (state === 'blocked'))
    return { version: data.version, count: rows.length, results: rows.slice((page - 1) * 50, page * 50), teams: await team_lists(ctx.auth) }
  },
  async post(ctx) {
    require_manager(ctx.auth)
    const b = body(ctx)
    if (pyGet(b, 'action') === 'preview') {
      const [good, invalid, duplicates] = parse_numbers(pyGet(b, 'numbers'))
      let data: any
      try { data = await read() } catch (e) {
        if (e instanceof BlacklistUnavailable) throw validationError('File blacklist thiếu/hỏng.')
        throw e
      }
      const existing = new Set((data.entries as any[]).map(e => e.phone))
      return { version: data.version, valid: good.length, duplicates, existing: good.filter(n => existing.has(n)).length, invalid_rows: invalid }
    }
    return update(ctx.auth, pyGet(b, 'version'), pyGet(b, 'numbers'), pyGet(b, 'blocked'), pyGet(b, 'reason'))
  },
})
