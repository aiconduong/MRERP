// crm_domain/campaigns.py: Team-scoped read-only Facebook source. No business AdCost writes.
//
// Node port notes:
// - `class CampaignView(APIView)` -> `CampaignView(name, methods)`: a ViewDef whose handlers first run
//   CampaignView.initial (role check, JSON object body) and whose responses (errors included) carry
//   `Cache-Control: private, no-store` (finalize_response). `name` is the Python class name (published reads).
// - QuerySets become rows: `accounts_in_scope(ctx, team)` returns the CampaignAccount rows (with `connection`);
//   `accounts_in_scope_sql(ctx, team)` gives the same set as SQL for callers that filter/order further.
// - Datetimes stay raw Postgres text in rows; responses format them like DRF's JSON encoder (drfJsonDateTime).
// - Facebook/BM: read-only reader operations only (MetaClient).
import { one_team } from './people_teams.js'
import { type Ctx, type Methods, Out, type ViewDef, type ViewOptions, atomic, currentDb, defineView, enqueue, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { addDays, daysBetween, drfJsonDateTime, fromIsoDate, monotonic, pyDumps, pyIsoUtc, pyLen, pyStr, tsKey, tsParts, validZone, writeLock, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { sessionBridge } from '../platform/identity.js'
import { MESSAGES, MetaClient, MetaError } from './facebook_client.js'
import { setting } from './reader_client.js'
import { account_source, fresh_source } from './facebook_tokens.js'
import { create, get_or_create, save } from './models.js'
import type { CampaignAccount, CampaignConnection, CampaignReset, CampaignToken } from './models.js'

export const ACTIVE = ['queued', 'running', 'ready']

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Python str ordering (code points). */
export function pyStrCmp(a: string, b: string): number {
  if (a === b) return 0
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i].codePointAt(0)! < y[i].codePointAt(0)! ? -1 : 1
  }
  return x.length - y.length < 0 ? -1 : x.length === y.length ? 0 : 1
}

/** A timezone-aware value to a Date (for zone arithmetic). */
const asDate = (raw: string | Date): Date => (raw instanceof Date ? raw : new Date(tsParts(raw).ms + Number(tsParts(raw).micro.slice(0, 3))))

/** [start, ..., end] as ISO dates. */
export function days(start: string, end: string): string[] {
  const n = daysBetween(start, end)
  const out: string[] = []
  for (let i = 0; i <= n; i++) out.push(addDays(start, i))
  return out
}

/** str(UUID(str(value))), ValidationError otherwise. */
export function identifier(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    let hex = pyStr(value).replace(/urn:/g, '').replace(/uuid:/g, '')
    hex = hex.replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
    if (hex.length === 32 && /^[0-9a-fA-F]{32}$/.test(hex)) {
      const h = hex.toLowerCase()
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }
  }
  throw validationError('UUID không hợp lệ.')
}

export function allowed_team(ctx: any, value: unknown): string {
  const team = identifier(value)
  if (!(ctx['teams'] as any[]).some(t => t['uuid'] === team)) throw permissionDenied('Team ngoài phạm vi được cấp.')
  return team
}

export function references(ctx: any): Record<string, any>[] {
  return 'performance_employees' in ctx ? ctx['performance_employees'] : ctx['employees']
}

const SEPARATORS = ' -_|:/.,()[]'
const squash = (s: string): string => s.toUpperCase().split(/\s+/u).filter(Boolean).join(' ')

export function recognizable(name: string, refs: Record<string, any>[]): Record<string, any> | null {
  const normalized = Array.from(squash(name))
  const found: Record<string, any>[] = []
  for (const employee of refs) {
    const code = Array.from(squash(employee['code']))
    if (code.length && code.every((c, i) => normalized[i] === c) && (normalized.length === code.length || SEPARATORS.includes(normalized[code.length]))) {
      found.push(employee)
    }
  }
  return found.length === 1 ? found[0] : null
}

export async function expire(): Promise<void> {
  const db = currentDb()
  const at = now()
  await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'timeout', finished_at = $1, payload = '{}'::jsonb
    WHERE status IN ('queued', 'running') AND created_at <= $2`, [at, new Date(at.getTime() - 10 * 60_000)])
  const at2 = now()
  await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'timeout', finished_at = $1, payload = '{}'::jsonb
    WHERE status = 'ready' AND created_at <= $2 AND NOT (uuid IN (
      SELECT i.job_id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
       WHERE c.status IN ('collecting', 'ready', 'blocked', 'paused') AND i.job_id IS NOT NULL))`, [at2, new Date(at2.getTime() - 86_400_000)])
}

/** The latest retry_at (raw timestamp) of a source still resting after a rate limit, or null. */
export async function cooldown(source_revision: string): Promise<string | null> {
  return (await currentDb().query<{ retry_at: string }>(
    'SELECT retry_at FROM crm_domain_campaignreset WHERE source_revision = $1 AND retry_at > $2 ORDER BY retry_at DESC LIMIT 1',
    [source_revision, now()])).rows[0]?.retry_at ?? null
}

export async function record_cooldown(job: { uuid: string; source_revision: string }, error: MetaError): Promise<Date | null> {
  if (error.code !== 'rate_limit') return null
  // Rotating accounts must not reset a shared source's exponential backoff.
  const db = currentDb()
  const window = new Date(now().getTime() - 3600_000)
  const last_success = (await db.query<{ fetched_at: string }>(
    `SELECT fetched_at FROM crm_domain_campaignreset WHERE source_revision = $1 AND status IN ('ready', 'complete') AND fetched_at >= $2
      ORDER BY fetched_at DESC LIMIT 1`, [job.source_revision, window])).rows[0]?.fetched_at ?? null
  const previous = Number((await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM crm_domain_campaignreset WHERE source_revision = $1 AND error_code = 'rate_limit' AND created_at >= $2`,
    [job.source_revision, last_success ?? window])).rows[0].n)
  return atomic(async () => {
    const current = (await currentDb().query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1 FOR UPDATE', [job.uuid])).rows[0]
    if (!current) throw new Error('CampaignReset.DoesNotExist: CampaignReset matching query does not exist.')
    const attempts = current.status === 'ready' ? (current.payload?.['_rate_limit_attempts'] ?? 0) : previous
    const delay = Math.max(error.retry_after, Math.min(1800, 120 * 2 ** Math.min(attempts, 4)))
    const retry_at = new Date(now().getTime() + delay * 1000)
    let payload = current.payload
    if (current.status === 'ready') payload = { ...current.payload, _rate_limit_attempts: attempts + 1 }
    await currentDb().query('UPDATE crm_domain_campaignreset SET retry_at = $2, payload = $3 WHERE uuid = $1', [job.uuid, retry_at, JSON.stringify(payload)])
    return retry_at
  })
}

export function account_info(account: CampaignAccount) {
  const today = zoneDate(now(), account.timezone)
  return {
    uuid: String(account.uuid), account_id: account.account_id, name: account.name, currency: account.currency,
    timezone: account.timezone, today, default_from: addDays(today, -7), default_to: addDays(today, -1),
  }
}

export function run_info(run: CampaignReset) {
  return {
    uuid: String(run.uuid), account_uuid: String(run.account_id), from: String(run.date_from), to: String(run.date_to),
    status: run.status, created_at: drfJsonDateTime(run.created_at), fetched_at: drfJsonDateTime(run.fetched_at), finished_at: drfJsonDateTime(run.finished_at),
    error_code: run.error_code, error: run.error_code ? (MESSAGES[run.error_code] ?? 'Kết nối đã thay đổi; hãy lấy lại dữ liệu.') : '',
    revision: run.revision, retry_at: drfJsonDateTime(run.retry_at),
  }
}

export function visible(ctx: any, row: Record<string, any>): boolean {
  const person = row['employee_uuid']
  if (ctx['role'] === 'ceo') return true
  if (!person || !references(ctx).some(e => e['uuid'] === person && e['team_uuid'] === row['team_uuid'])) return false
  if (!(ctx['teams'] as any[]).some(t => t['uuid'] === row['team_uuid'])) return false
  return Boolean(ctx['team_read_access'] || ctx['role'] === 'leader' || person === ctx['employee_uuid'])
}

/** accounts_in_scope as SQL: `SELECT a.* ...` (params $1.. used). */
export function accounts_in_scope_sql(ctx: any, team: string): { sql: string; params: unknown[] } {
  const base = `SELECT a.* FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
    WHERE c.team_uuid = $1::uuid AND a.available`
  if (ctx['role'] === 'ads' && !ctx['team_read_access']) {
    // A shared account is disclosed only after at least one own campaign was published.
    return {
      sql: `${base} AND a.uuid IN (SELECT r.account_id FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
        WHERE r.account_id IN (SELECT a2.uuid FROM crm_domain_campaignaccount a2 JOIN crm_domain_campaignconnection c2 ON c2.uuid = a2.connection_id
          WHERE c2.team_uuid = $1::uuid AND a2.available) AND r.status = 'complete' AND d.employee_uuid = $2::uuid AND d.team_uuid = $1::uuid)`,
      params: [team, ctx['employee_uuid']],
    }
  }
  return { sql: base, params: [team] }
}

export type ScopedAccount = CampaignAccount & { connection: CampaignConnection; token?: CampaignToken | null }

/** CampaignAccount rows of the Team the actor may see (select_related('connection')); `order` is an ORDER BY clause. */
export async function accounts_in_scope(ctx: any, team: string, { order = '' }: { order?: string } = {}): Promise<ScopedAccount[]> {
  const q = accounts_in_scope_sql(ctx, team)
  const rows = (await currentDb().query<CampaignAccount>(`SELECT * FROM (${q.sql}) s${order ? ' ORDER BY ' + order : ''}`, q.params)).rows
  if (!rows.length) return []
  const connections = new Map((await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = ANY($1::uuid[])',
    [[...new Set(rows.map(r => r.connection_id))]])).rows.map(c => [c.uuid, c]))
  return rows.map(r => ({ ...r, connection: connections.get(r.connection_id)! }))
}

const PUBLISHED_READ = new Set(['CampaignReportView', 'CostDetailsView'])

/** CampaignView.initial (after authentication and the default permissions). */
export function campaign_initial(request: Ctx, name = ''): void {
  const published_read = ['GET', 'HEAD'].includes(request.method) && request.auth['team_read_access'] && PUBLISHED_READ.has(name)
  if (!['ceo', 'leader', 'ads'].includes(request.auth['role']) && !published_read) {
    throw permissionDenied('Vai trò này không có quyền truy cập campaign Facebook.')
  }
  if (request.method === 'POST' && !isDict(request.data)) throw validationError('Yêu cầu phải là một JSON object.')
}

/** CampaignView.finalize_response: every response (errors included) is `Cache-Control: private, no-store`. */
export async function campaignAuthenticate(request: Ctx): Promise<void> {
  request.responseHeaders['cache-control'] = 'private, no-store'
  await sessionBridge(request)
}

/** `class <name>(CampaignView)`: the handlers run after CampaignView.initial. */
export function CampaignView(name: string, methods: Methods, options: ViewOptions = {}): ViewDef {
  const wrapped: Methods = {}
  for (const [m, h] of Object.entries(methods) as [keyof Methods, NonNullable<Methods[keyof Methods]>][]) {
    wrapped[m] = async (request: Ctx) => { campaign_initial(request, name); return h(request) }
  }
  return defineView(wrapped, { authenticate: campaignAuthenticate, ...options })
}

async function connectionOf(team: string): Promise<CampaignConnection | null> {
  return (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0] ?? null
}

/** Python == between JSON values (1 == 1.0 == True). */
function pyEq(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => (typeof v === 'boolean' ? Number(v) : v)
  a = n(a); b = n(b)
  if (Array.isArray(a) || Array.isArray(b) || isDict(a) || isDict(b)) return JSON.stringify(a) === JSON.stringify(b)
  return a === b
}

export const ConnectionsView = CampaignView('ConnectionsView', {
  async get(request: Ctx) {
    const team = allowed_team(request.auth, request.query['team'] ?? null)
    const connection = await connectionOf(team)
    return {
      configured: Boolean(connection), revision: connection ? connection.revision : 0,
      accounts: (await accounts_in_scope(request.auth, team)).map(account_info),
    }
  },
  async post(request: Ctx) {
    if (request.auth['role'] === 'ads') throw permissionDenied()
    const data = request.data as Record<string, any>
    const team = allowed_team(request.auth, data['team'] ?? null)
    if (request.auth['role'] !== 'ceo') throw permissionDenied('Chỉ CEO được cấp tài khoản nguồn cho Team.')
    if (Object.keys(data).some(k => !['team', 'revision', 'account_ids'].includes(k))) throw validationError('Không nhận token hoặc trường ngoài cấu hình nguồn.')
    const selected = Object.hasOwn(data, 'account_ids') ? data['account_ids'] : []
    if (!Array.isArray(selected) || !(selected.length >= 1 && selected.length <= 1000) || selected.some(v => typeof v !== 'string' || !/^act_\p{Nd}{1,40}$/u.test(v))) {
      throw validationError('Chọn rõ ít nhất một Account ID; không tự cấp toàn bộ nguồn.')
    }
    try {
      const client = new MetaClient({ deadline: monotonic() + 90 })
      await client.verify_read_only()
      const accounts = new Map<string, ReturnType<typeof validate_account>>()
      for await (const raw of client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' })) {
        const item = validate_account(raw)
        if (accounts.has(item.account_id) && !pyEq(accounts.get(item.account_id), item)) throw new MetaError('invalid_data')
        accounts.set(item.account_id, item)
        if (accounts.size > 1000) throw new MetaError('invalid_data')
      }
      if (!accounts.size || selected.some((s: string) => !accounts.has(s))) throw new MetaError('permission')
      return await atomic(async () => {
        const db = currentDb()
        await writeLock()
        let connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [team])).rows[0] ?? null
        const current = connection ? connection.revision : 0
        if (!pyEq(Object.hasOwn(data, 'revision') ? data['revision'] : 0, current)) {
          return respond(409, { detail: 'Kết nối đã thay đổi. Tải lại trước khi lưu.' })
        }
        if (connection === null) {
          connection = await create('CampaignConnection', { team_uuid: team, revision: current + 1, source_id: 'legacy', source_revision: client.revision })
        } else {
          Object.assign(connection, { revision: current + 1, source_id: 'legacy', source_revision: client.revision })
          await save('CampaignConnection', connection)
        }
        const conn = connection!
        await db.query('UPDATE crm_domain_campaignaccount SET available = false WHERE connection_id = $1', [conn.uuid])
        for (const [key, item] of accounts) {
          if (!selected.length || selected.includes(key)) {
            const existing = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND account_id = $2 ORDER BY uuid LIMIT 1', [conn.uuid, key])).rows[0]
            if (existing && (existing.currency !== item.currency || existing.timezone !== item.timezone)
              && (await db.query('SELECT 1 FROM crm_domain_campaigncoverage WHERE account_id = $1 LIMIT 1', [existing.uuid])).rows.length) {
              throw new MetaError('invalid_data')
            }
            // update_or_create(connection, account_id, defaults={name, currency, timezone, available: True})
            const locked = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND account_id = $2 FOR UPDATE', [conn.uuid, key])).rows[0]
            if (locked) {
              await db.query('UPDATE crm_domain_campaignaccount SET account_id = $2, name = $3, currency = $4, timezone = $5, available = true, connection_id = $6, token_id = $7 WHERE uuid = $1',
                [locked.uuid, key, item.name, item.currency, item.timezone, conn.uuid, locked.token_id])
            } else {
              await create('CampaignAccount', { connection_id: conn.uuid, account_id: key, name: item.name, currency: item.currency, timezone: item.timezone, available: true })
            }
          }
        }
        await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'revision', finished_at = $2, payload = '{}'::jsonb
          WHERE account_id IN (SELECT uuid FROM crm_domain_campaignaccount WHERE connection_id = $1) AND status = ANY($3)`, [conn.uuid, now(), ACTIVE])
        // ADR-0108: the shared source gets the same read schedule as a Team's own token.
        const { ensure } = await import('./team_cost_setup.js')
        await ensure(conn, request.auth['employee_uuid'])
        return { configured: true, revision: conn.revision, accounts: (await accounts_in_scope(request.auth, team)).map(account_info) }
      })
    } catch (exc) {
      if (exc instanceof MetaError) return respond(400, { detail: exc.message })
      if (isOSError(exc)) return respond(503, { detail: 'Không kết nối được dịch vụ đọc.' })
      throw exc
    }
  },
})

/** OSError stand-in: Node system errors (ECONNREFUSED, ENOENT, ...). */
function isOSError(e: unknown): boolean {
  return e instanceof Error && typeof (e as any).code === 'string' && typeof (e as any).syscall === 'string'
}

export function validate_account(raw: unknown): { account_id: string; name: string; currency: string; timezone: string } {
  if (!isDict(raw) || !/^act_\p{Nd}{1,40}$/u.test(pyStr(Object.hasOwn(raw, 'id') ? raw['id'] : '')) || !/^[A-Z]{3}$/.test(pyStr(Object.hasOwn(raw, 'currency') ? raw['currency'] : ''))
    || typeof raw['name'] !== 'string' || pyLen(raw['name']) > 255) {
    throw new MetaError('invalid_data')
  }
  if (!Object.hasOwn(raw, 'timezone_name') || !validZone(raw['timezone_name'])) throw new MetaError('invalid_data')
  return { account_id: raw['id'], name: raw['name'], currency: raw['currency'], timezone: raw['timezone_name'] }
}

/** (start, end) as ISO dates from `from`/`to`. */
export function period(data: Record<string, any>, today: string | null = null): [string, string] {
  const get = (k: string) => (data && Object.hasOwn(data, k) ? data[k] : '')
  const start = fromIsoDate(get('from')), end = fromIsoDate(get('to'))
  if (start === null || end === null) throw validationError('Chọn ngày bắt đầu và kết thúc.')
  const span = daysBetween(start, end)
  if (!(span >= 0 && span <= 30) || (today && end > today)) throw validationError('Chọn tối đa 31 ngày, không lấy ngày tương lai.')
  return [start, end]
}

async function current_month() { return import('./current_month.js') }

export const ResetsView = CampaignView('ResetsView', {
  async get(request: Ctx) {
    const team = allowed_team(request.auth, request.query['team'] ?? null)
    await expire()
    const { visible: history_visible } = await import('./history_access.js')
    const scope = accounts_in_scope_sql(request.auth, team)
    const params = [...scope.params]
    let sql = `SELECT r.* FROM crm_domain_campaignreset r WHERE r.account_id IN (SELECT s.uuid FROM (${scope.sql}) s)
      AND ${history_visible(null, request.auth, 'r.date_from')} AND ${history_visible(null, request.auth, 'r.date_to')}`
    if (request.auth['role'] === 'ads') {
      params.push(request.auth['employee_uuid'])
      sql += ` AND r.actor_uuid = $${params.length}::uuid`
    }
    const jobs = (await currentDb().query<CampaignReset>(`${sql} ORDER BY r.created_at DESC LIMIT 50`, params)).rows
    return { results: jobs.map(run_info) }
  },
  async post(request: Ctx) {
    const db = currentDb()
    const id = identifier(request.data['account_uuid'] ?? null)
    const account = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1 AND available', [id])).rows[0]
    if (!account) throw notFound()
    const conn = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [account.connection_id])).rows[0]
    const team = allowed_team(request.auth, String(conn.team_uuid))
    if (!(await accounts_in_scope(request.auth, team)).some(a => a.uuid === account.uuid)) throw permissionDenied()
    const [start, end] = period(request.data, zoneDate(now(), account.timezone))
    const cm = await current_month()
    cm.require_current(start, end)
    const outcome = await atomic(async () => {
      const db = currentDb()
      const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [account.connection_id])).rows[0]
      const fresh = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [account.uuid])).rows[0]
      if (!fresh.available) throw permissionDenied()
      await expire()
      const [, source_revision] = await fresh_source(account.uuid) // ADR-0124: the token that reads this account
      const retry_at = await cooldown(source_revision)
      if (retry_at) {
        return respond(429, { detail: 'Nguồn đang nghỉ theo giới hạn truy vấn. Sẽ tiếp tục phần còn thiếu.', code: 'rate_limit', retry_at: drfJsonDateTime(retry_at) })
      }
      const active = (await db.query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE account_id = $1 AND status = ANY($2) ORDER BY uuid LIMIT 1', [account.uuid, ACTIVE])).rows[0]
      if (active) {
        if (String(active.date_from) === start && String(active.date_to) === end && active.revision === connection.revision) {
          // Staff cannot read another actor's reset UUID/history.
          if (request.auth['role'] === 'ads' && String(active.actor_uuid) !== request.auth['employee_uuid']) {
            return respond(409, { detail: 'Nguồn đang được làm mới. Thử lại sau.' })
          }
          return respond(202, run_info(active))
        }
        return respond(409, { detail: 'Tài khoản đang lấy kỳ khác. Chờ hoàn tất rồi thử lại.' })
      }
      if ((await db.query('SELECT 1 FROM crm_domain_campaignreset WHERE account_id = $1 AND actor_uuid = $2 AND created_at > $3 LIMIT 1',
        [account.uuid, request.auth['employee_uuid'], new Date(now().getTime() - 60_000)])).rows.length) {
        return respond(429, { detail: 'Vui lòng chờ 60 giây giữa hai lần reset.' })
      }
      return await create('CampaignReset', {
        account_id: account.uuid, revision: connection.revision, actor_uuid: request.auth['employee_uuid'], date_from: start, date_to: end,
        currency: account.currency, timezone: account.timezone, source_revision,
      }) as CampaignReset
    })
    if (outcome instanceof Out) return outcome
    let job = outcome as CampaignReset
    try {
      await enqueue('crm_domain.collect_campaigns', [String(job.uuid)])
    } catch {
      await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'queue', finished_at = $2 WHERE uuid = $1`, [job.uuid, now()])
      job = (await currentDb().query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).rows[0]
    }
    return respond(202, run_info(job))
  },
})

/** django.utils.dateparse.parse_datetime: a Date when the value carries an offset; 'naive' without one; null when unparsable. */
function parse_datetime(raw: string): Date | 'naive' | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,6})\d{0,6})?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(raw)
  if (!m) {
    // datetime.fromisoformat (Python 3.11+) also takes compact forms; anything else is invalid.
    return null
  }
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 59) throw new Error('ValueError')
  if (!m[8]) return 'naive'
  let tz = m[8]
  if (tz !== 'Z') tz = tz.length === 3 ? tz + ':00' : tz.length === 5 ? tz.slice(0, 3) + ':' + tz.slice(3) : tz
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  const ms = Number(((m[7] ?? '') + '000').slice(0, 3))
  return new Date(`${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}.${pad(ms, 3)}${tz}`)
}

export const ResetProgressView = CampaignView('ResetProgressView', {
  async get(request: Ctx) {
    const db = currentDb()
    const team = allowed_team(request.auth, request.query['team'] ?? null)
    const [start, end] = period(request.query)
    await expire()
    const accounts = await accounts_in_scope(request.auth, team, { order: 'name, uuid' })
    const ids = accounts.map(a => a.uuid)
    const params: unknown[] = [ids, start]
    let sql = 'SELECT uuid, revision, actor_uuid, date_from, date_to, created_at, fetched_at, finished_at, status, error_code, currency, timezone, account_id, source_revision, retry_at, insights_only, lead_query FROM crm_domain_campaignreset WHERE account_id = ANY($1::uuid[]) AND date_from = $2'
    if (request.query['since']) {
      let since: Date | 'naive' | null
      try { since = parse_datetime(request.query['since']) } catch { since = null }
      if (since === null || since === 'naive') throw validationError('Mốc làm mới không hợp lệ.')
      params.push(since)
      sql += ` AND created_at >= $${params.length}`
    }
    if (request.auth['role'] === 'ads') {
      params.push(request.auth['employee_uuid'])
      sql += ` AND actor_uuid = $${params.length}::uuid`
    }
    const jobs = (await db.query<CampaignReset>(sql + ' ORDER BY created_at DESC', params)).rows
    const latest = new Map<string, CampaignReset>()
    const ends = new Map(accounts.map(a => {
      const today = zoneDate(now(), a.timezone)
      return [a.uuid, end < today ? end : today]
    }))
    const revisions = new Map<string, [number, string]>()
    for (const a of accounts) revisions.set(a.uuid, [a.connection.revision, (await account_source(a))[1]])
    for (const job of jobs) {
      const [rev, src] = revisions.get(job.account_id)!
      if (job.revision !== rev || job.source_revision !== src) continue
      if (!latest.has(job.account_id) && String(job.date_to) === ends.get(job.account_id)) latest.set(job.account_id, job)
    }
    let retry_at: string | null = null
    for (const revision of new Set([...revisions.values()].map(([, r]) => r))) {
      const v = await cooldown(revision)
      if (v && (retry_at === null || tsKey(v) > tsKey(retry_at))) retry_at = v
    }
    // Published coverage survives credential rotation and is independent of active jobs.
    const covered = new Map<string, Set<string>>()
    for (const r of (await db.query<{ account_id: string; date: string }>(
      `SELECT cv.account_id, cv.date FROM crm_domain_campaigncoverage cv JOIN crm_domain_campaignreset r ON r.uuid = cv.reset_id
        WHERE cv.account_id = ANY($1::uuid[]) AND cv.date BETWEEN $2 AND $3 AND r.status = 'complete'`, [ids, start, end])).rows) {
      if (!covered.has(r.account_id)) covered.set(r.account_id, new Set())
      covered.get(r.account_id)!.add(String(r.date))
    }
    const published_accounts = accounts.map(account => {
      const observed = [...(covered.get(account.uuid) ?? [])].sort()
      const expected_days = Math.max(0, daysBetween(start, ends.get(account.uuid)!) + 1)
      const job = latest.get(account.uuid)
      return {
        ...account_info(account), job: job ? run_info(job) : null,
        covered_days: observed.length, expected_days,
        covered_from: observed.length ? observed[0] : null, covered_to: observed.length ? observed[observed.length - 1] : null,
        coverage_complete: Boolean(expected_days) && observed.length === expected_days,
      }
    })
    return { accounts: published_accounts, retry_at: drfJsonDateTime(retry_at) }
  },
})

export type ScopedRun = CampaignReset & { account: CampaignAccount & { connection: CampaignConnection } }

export async function scoped_run(request: Ctx, uuid: string): Promise<ScopedRun> {
  await expire()
  const db = currentDb()
  const job = (await db.query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])).rows[0]
  if (!job) throw notFound()
  const account = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [job.account_id])).rows[0]
  const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [account.connection_id])).rows[0]
  const team = allowed_team(request.auth, String(connection.team_uuid))
  if (request.auth['role'] === 'ads' && (String(job.actor_uuid) !== request.auth['employee_uuid']
    || !(await accounts_in_scope(request.auth, team)).some(a => a.uuid === job.account_id))) {
    throw permissionDenied()
  }
  return { ...job, account: { ...account, connection } }
}

export const ResetView = CampaignView('ResetView', {
  async get(request: Ctx) { return run_info(await scoped_run(request, request.params['uuid'])) },
})

const combinedRead = () => /^(1|true)$/i.test(String(setting('FACEBOOK_COMBINED_READ', '0')))

/** crm_domain.collect_campaigns (Celery, soft limit 590 s). */
export async function collect_campaigns(uuid: string): Promise<void> {
  const cm = await current_month()
  await cm.stop_closed()
  await expire()
  const db = currentDb()
  if (!(await db.query(`UPDATE crm_domain_campaignreset SET status = 'running' WHERE uuid = $1 AND status = 'queued'`, [uuid])).rowCount) return
  const job = (await db.query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])).rows[0]
  const account = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [job.account_id])).rows[0]
  const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [account.connection_id])).rows[0]
  const token = account.token_id ? (await db.query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE uuid = $1', [account.token_id])).rows[0] ?? null : null
  const date_from = String(job.date_from), date_to = String(job.date_to)
  let client: MetaClient | undefined
  try {
    cm.require_current(date_from, date_to)
    const remaining = 600 - (now().getTime() - asDate(job.created_at).getTime()) / 1000
    client = new MetaClient({ deadline: monotonic() + Math.max(0, remaining), source: (await account_source({ ...account, token, connection }))[0], expected_revision: job.source_revision || 'invalid' })
    client.fetch_period = [date_from, date_to]
    if (job.insights_only && combinedRead()) {
      await client.prepare_account_insights(account.account_id, date_from, date_to, { cost_only: true })
    }
    const info = validate_account(await client.get(account.account_id, { fields: 'id,name,currency,timezone_name' }))
    if (info.account_id !== account.account_id || info.currency !== job.currency || info.timezone !== job.timezone) throw new MetaError('invalid_data')
    const catalog = new Map<string, { id: string; name: string; status: string }>()
    if (!job.insights_only) {
      for await (const row of client.pages(`${account.account_id}/campaigns`, { fields: 'id,name,status' })) {
        if (!isDict(row) || !/^\p{Nd}{1,80}$/u.test(pyStr(Object.hasOwn(row, 'id') ? row['id'] : '')) || typeof row['name'] !== 'string' || typeof row['status'] !== 'string') {
          throw new MetaError('invalid_data')
        }
        const item = { id: row['id'], name: row['name'], status: row['status'] }
        if (catalog.has(row['id']) && !pyEq(catalog.get(row['id']), item)) throw new MetaError('invalid_data')
        catalog.set(row['id'], item)
        if (catalog.size > 10000) throw new MetaError('invalid_data')
      }
    }
    const spend = new Map<string, string>(), leads = new Map<string, string>()
    const collect_conversions = !job.insights_only
    const lead_query = collect_conversions
      ? { action_type: 'offsite_conversion.fb_pixel_complete_registration', action_report_time: 'impression', use_unified_attribution_setting: true }
      : {}
    const fields = 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
    const params = {
      fields: fields + (collect_conversions ? ',actions' : ''), level: 'campaign', time_increment: 1,
      time_range: pyDumps({ since: date_from, until: date_to }),
    }
    for await (const row of client.pages(`${account.account_id}/insights`, params)) {
      let valid = false
      let day = '', amount: PyDecimal | null = null, lead: PyDecimal | null = null, campaign: any = null
      try {
        if (!isDict(row)) throw new TypeError()
        const need = (k: string) => { if (!Object.hasOwn(row, k)) throw new TypeError('KeyError'); return row[k] }
        const parsed = fromIsoDate(need('date_start'))
        if (parsed === null) throw new TypeError()
        day = parsed
        amount = decimalOf(need('spend'))
        lead = collect_conversions ? decimalOf(need('website_leads')) : null
        campaign = need('campaign_id')
        const a = amount
        const l = lead
        valid = need('date_start') === need('date_stop') && date_from <= day && day <= date_to
          && pyStr(need('account_id')) === account.account_id.replace(/^act_/, '') && need('account_currency') === job.currency
          && (() => { if (typeof campaign !== 'string') throw new TypeError(); return /^\p{Nd}{1,80}$/u.test(campaign) })()
          && typeof need('campaign_name') === 'string' && a.isFinite() && a.ge(0) && a.lt('1e18') && a.exp >= -6
          && (l === null || (l.isFinite() && l.ge(0) && l.lt('1e18') && l.exp >= -6))
      } catch {
        valid = false
      }
      if (!valid) throw new MetaError('invalid_data')
      const key = `${campaign}:${day}`
      if (spend.has(key) && (!PyDecimal.of(spend.get(key)!).eq(amount!) || (collect_conversions && !PyDecimal.of(leads.get(key)!).eq(lead!)))) {
        throw new MetaError('invalid_data')
      }
      spend.set(key, amount!.toString())
      if (collect_conversions) leads.set(key, lead!.toString())
      // Insights can contain archived campaigns absent from current inventory.
      if (job.insights_only && catalog.has(campaign) && catalog.get(campaign)!.name !== row['campaign_name']) throw new MetaError('invalid_data')
      if (!catalog.has(campaign)) catalog.set(campaign, { id: campaign, name: row['campaign_name'], status: job.insights_only ? 'INSIGHTS' : 'HISTORICAL' })
      if (spend.size > 100000 || catalog.size > 10000) throw new MetaError('invalid_data')
    }
    if ((now().getTime() - asDate(job.created_at).getTime()) / 1000 >= 600) throw new MetaError('timeout')
    await client.verify_read_only()
    cm.require_current(date_from, date_to)
    await atomic(async () => {
      const db = currentDb()
      const locked = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [account.connection_id])).rows[0]
      if (locked.revision !== job.revision || (await fresh_source(job.account_id))[1] !== job.source_revision) throw new MetaError('revision')
      await db.query(`UPDATE crm_domain_campaignreset SET status = 'ready', payload = $2, lead_query = $3, fetched_at = $4 WHERE uuid = $1 AND status = 'running'`, [
        job.uuid, JSON.stringify({ catalog: [...catalog.values()], spend: Object.fromEntries(spend), website_leads: Object.fromEntries(leads) }), JSON.stringify(lead_query), now(),
      ])
    })
  } catch (exc) {
    const code = !cm.allowed(date_from, date_to) ? 'period_closed' : (exc instanceof MetaError ? exc.code : 'internal')
    if (exc instanceof MetaError) await record_cooldown(job, exc)
    await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = $2, finished_at = $3, payload = '{}'::jsonb WHERE uuid = $1 AND status = ANY($4)`,
      [job.uuid, code, now(), ACTIVE])
  } finally {
    const item = (await currentDb().query<{ id: number }>(`SELECT i.id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
      WHERE i.job_id = $1 AND c.selective ORDER BY i.id LIMIT 1`, [job.uuid])).rows[0]
    if (item) {
      const { record_evidence } = await import('./selective_sync.js' as string)
      const c: any = client ?? {}
      const evidence: Record<string, number> = {}
      for (const [k, attr] of [['reader_requests', 'request_count'], ['pages', 'page_count']] as const) {
        const v = c[attr] ?? 0
        if (Number.isInteger(v)) evidence[k] = v
      }
      for (const [k, v] of Object.entries((c.operation_seconds ?? {}) as Record<string, number>)) evidence[`reader_${k}_seconds`] = pyRound3(v)
      for (const [k, v] of Object.entries((c.source_metrics ?? {}) as Record<string, number>)) evidence[`source_${k}`] = pyRound3(v)
      await record_evidence(item.id, evidence, { additive: true })
    }
  }
}

/** Decimal(value) for JSON values (str / int / float); TypeError for anything else. */
function decimalOf(v: unknown): PyDecimal {
  if (typeof v === 'string' || typeof v === 'number') return PyDecimal.of(v)
  throw new TypeError('conversion from this type to Decimal is not supported')
}

const pyRound3 = (v: number): number => Math.round(v * 1000) / 1000

export const PublishView = CampaignView('PublishView', {
  async post(request: Ctx) {
    const checked = await scoped_run(request, request.params['uuid'])
    const cm = await current_month()
    if (checked.status !== 'complete') cm.require_current(String(checked.date_from), String(checked.date_to))
    if ((await currentDb().query(`SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
        WHERE i.job_id = $1 AND c.selective LIMIT 1`, [checked.uuid])).rows.length) {
      return respond(409, { detail: 'Lượt chọn lọc được tự đối chiếu trước khi công bố.' })
    }
    if (checked.status !== 'complete') {
      const retry_at = await cooldown(checked.source_revision)
      if (retry_at) return respond(429, { detail: 'Đang chờ hạn mức nguồn phục hồi.', code: 'rate_limit', retry_at: drfJsonDateTime(retry_at) })
      try {
        await new MetaClient({ deadline: monotonic() + 30, source: (await account_source(checked.account))[0], expected_revision: checked.source_revision || 'invalid' }).verify_read_only()
      } catch (error) {
        if (!(error instanceof MetaError)) throw error
        const retry_at = await record_cooldown(checked, error)
        return respond(409, { detail: error.message, code: error.code, retry_at: drfJsonDateTime(retry_at) })
      }
    }
    return publish_ready(checked, request.auth)
  },
})

export interface PublishOptions { batch_source_revision?: string | null; source_refs?: Record<string, any>[] | null; employee_scope?: string | null }

const DAY_COLUMNS = ['campaign_id', 'name', 'source_status', 'date', 'spend', 'website_leads', 'employee_uuid', 'team_uuid', 'employee_name', 'employee_code', 'basis', 'reset_id'] as const

async function bulkCreateDays(rows: Record<string, any>[]): Promise<void> {
  const db = currentDb()
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000)
    const params: unknown[] = []
    const values = batch.map(r => `(${DAY_COLUMNS.map(c => { params.push(r[c] ?? (c === 'employee_name' || c === 'employee_code' ? '' : null)); return `$${params.length}` }).join(', ')})`)
    await db.query(`INSERT INTO crm_domain_campaignday (${DAY_COLUMNS.join(', ')}) VALUES ${values.join(', ')}`, params)
  }
}

/** Publishes a ready job (one transaction). Returns the DRF Response (status + body). */
export async function publish_ready(checked: CampaignReset & { account?: CampaignAccount }, ctx: any, { batch_source_revision = null, source_refs = null, employee_scope = null }: PublishOptions = {}): Promise<Out> {
  let committed: { account_id: string; days: string[] } | null = null
  const out = await atomic(async () => {
    const db = currentDb()
    // Same lock order as connection replacement; global lock serializes shared accounts' recognition.
    await writeLock()
    const checkedAccount = checked.account ?? (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [checked.account_id])).rows[0]
    const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [checkedAccount.connection_id])).rows[0]
    if (!connection) throw new Error('CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
    const job = (await db.query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1 FOR UPDATE', [checked.uuid])).rows[0]
    const account = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1 FOR UPDATE', [job.account_id])).rows[0]
    if (job.status === 'complete') return respond(200, run_info(job))
    const cm = await current_month()
    const date_from = String(job.date_from), date_to = String(job.date_to)
    cm.require_current(date_from, date_to)
    if (job.status !== 'ready' || connection.revision !== job.revision || !account.available) {
      return respond(409, { detail: 'Tác vụ chưa sẵn sàng hoặc kết nối đã thay đổi.' })
    }
    // Rotation can succeed in the reader even if the CRM response was lost.
    // ADR-0124: the job must still match the token that reads its account now (Token 1 or a later one).
    const [source_id, source_revision] = await fresh_source(job.account_id)
    if (source_revision !== job.source_revision) return respond(409, { detail: MESSAGES['revision'], code: 'revision' })
    if (batch_source_revision === null) {
      try {
        await new MetaClient({ deadline: monotonic() + 30, source: source_id, expected_revision: job.source_revision || 'invalid' }).verify_read_only()
      } catch (error) {
        if (!(error instanceof MetaError)) throw error
        return respond(409, { detail: error.message, code: error.code })
      }
    }
    const fetched_iso = pyIsoUtc(job.fetched_at)!
    const observed = zoneDate(asDate(job.fetched_at!), job.timezone)
    const { source_references, repairable_history } = await import('./campaign_identity.js')
    // ADR-0168: a person of two Teams counts in the Team whose ad account ran the campaign.
    const refs = one_team(source_refs ?? await source_references(references(ctx)), connection.team_uuid)
    const own_codes = new Set(references(ctx).map(e => e['code']))
    const team_ids = new Set((ctx['teams'] as any[]).map(t => t['uuid']))
    const result: Record<string, any>[] = []
    const payload = job.payload ?? {}
    const spendMap: Record<string, string> = payload['spend'] ?? {}
    for (const campaign of payload['catalog'] as { id: string; name: string; status: string }[]) {
      const owner = recognizable(campaign['name'], refs)
      const [recognition] = await get_or_create('CampaignRecognition', { account_id: account.account_id, campaign_id: campaign['id'] })
      let history: Record<string, any>[] = recognition.history
      if (owner && !own_codes.has(owner['code'])) history = repairable_history(history, owner, name => recognizable(name, refs))
      const assignment = {
        employee_uuid: owner ? owner['uuid'] : null, team_uuid: owner ? owner['team_uuid'] : null,
        employee_name: owner ? owner['name'] : '', employee_code: owner ? owner['code'] : '',
      }
      const event = { ...assignment, name: campaign['name'], observed_at: fetched_iso }
      if (!history.length) {
        history = [{ ...event, from: '0001-01-01', basis: 'first_observation' }]
      } else {
        const last = history[history.length - 1]
        if (last['employee_uuid'] !== assignment.employee_uuid || last['team_uuid'] !== assignment.team_uuid) {
          // Never reinterpret a foreign Team because its refs are intentionally hidden from this actor.
          const foreign = last['team_uuid'] && !team_ids.has(last['team_uuid'])
          if (!foreign && pyStrCmp(fetched_iso, last['observed_at']) >= 0) {
            history = history.filter(h => pyStrCmp(h['from'], observed) < 0)
            // ADR-0168: the same person, now counted in another of their own Teams: nothing to review.
            const same_person = owner && last['employee_uuid'] === owner['uuid'] && owner['own_teams']?.includes(last['team_uuid'])
            if (same_person) history = [...history, { ...event, from: observed, basis: 'observed_change' }]
            else history = [...history,
              { ...event, employee_uuid: null, team_uuid: null, employee_name: '', employee_code: '', from: observed, basis: 'review_required' },
              { ...event, from: addDays(observed, 1), basis: 'observed_change' }]
          }
        }
      }
      recognition.history = history
      recognition.observations = [...(recognition.observations ?? []), { name: campaign['name'], observed_at: fetched_iso, reset_uuid: String(job.uuid) }]
      await save('CampaignRecognition', recognition, { update_fields: ['history', 'observations'] })
      for (const day of days(date_from, date_to)) {
        const key = `${campaign['id']}:${day}`
        if (job.insights_only && !Object.hasOwn(spendMap, key)) continue
        let attribution: Record<string, any> | null = null
        for (let i = history.length - 1; i >= 0; i--) if (pyStrCmp(history[i]['from'], day) <= 0) { attribution = history[i]; break }
        const leadsMap = payload['website_leads'] ?? {}
        result.push({
          campaign_id: campaign['id'], name: campaign['name'], source_status: campaign['status'], date: day,
          spend: Object.hasOwn(spendMap, key) ? spendMap[key] : '0',
          website_leads: Object.hasOwn(leadsMap, key) ? leadsMap[key] : (isDict(job.lead_query) && Object.keys(job.lead_query).length ? '0' : null),
          ...(attribution
            ? Object.fromEntries(['employee_uuid', 'team_uuid', 'employee_name', 'employee_code', 'basis'].map(k => [k, attribution![k]]))
            : { employee_uuid: null, team_uuid: null, basis: 'review_required' }),
        })
      }
    }
    cm.require_current(date_from, date_to)
    await bulkCreateDays(result.map(r => ({ ...r, reset_id: job.uuid })))
    const finished_at = now()
    await db.query(`UPDATE crm_domain_campaignreset SET payload = '{}'::jsonb, status = 'complete', finished_at = $2 WHERE uuid = $1`, [job.uuid, finished_at])
    Object.assign(job, { payload: {}, status: 'complete', finished_at })
    for (const day of days(date_from, date_to)) {
      const existing = (await db.query<{ id: number; reset_id: string; fetched_at: string | null }>(
        `SELECT cv.id, cv.reset_id, r.fetched_at FROM crm_domain_campaigncoverage cv JOIN crm_domain_campaignreset r ON r.uuid = cv.reset_id
          WHERE cv.account_id = $1 AND cv.date = $2 ORDER BY cv.id LIMIT 1`, [account.uuid, day])).rows[0]
      // A deferred historical run may finish after a newer selective fetch.
      // Keep its immutable rows, but never move published coverage backwards.
      if (existing && existing.fetched_at && tsKey(existing.fetched_at) > tsKey(job.fetched_at!)) continue
      if (employee_scope) {
        const previous = (await db.query<{ fetched_at: string | null }>(
          `SELECT r.fetched_at FROM crm_domain_employeecampaigncoverage ec JOIN crm_domain_campaignreset r ON r.uuid = ec.reset_id
            WHERE ec.account_id = $1 AND ec.date = $2 AND ec.employee_uuid = $3 ORDER BY ec.id LIMIT 1`, [account.uuid, day, employee_scope])).rows[0]
        if (previous && tsKey(previous.fetched_at!) > tsKey(job.fetched_at!)) continue
        // A campaign cannot contribute to two employees in mixed snapshots.
        // Reassignment needs a full-account publication with history review.
        const new_ids = new Set(result.filter(r => String(r['employee_uuid'] ?? 'None') === employee_scope && r['date'] === day).map(r => r['campaign_id']))
        const { overlays, scoped_rows } = await import('./employee_cpqc.js')
        const base_covers = existing ? [(await db.query('SELECT * FROM crm_domain_campaigncoverage WHERE id = $1', [existing.id])).rows[0]] : []
        const old_rows: any[] = await scoped_rows(base_covers, await overlays([account], day, day, base_covers), day, day)
        if (old_rows.some(r => new_ids.has(r.campaign_id) && String(r.employee_uuid ?? 'None') !== employee_scope)) {
          throw validationError('Campaign đổi người phụ trách; cần đối chiếu toàn nguồn.')
        }
        const found = (await db.query<{ id: number }>('SELECT id FROM crm_domain_employeecampaigncoverage WHERE account_id = $1 AND date = $2 AND employee_uuid = $3 FOR UPDATE', [account.uuid, day, employee_scope])).rows[0]
        if (found) await db.query('UPDATE crm_domain_employeecampaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, job.uuid])
        else await create('EmployeeCampaignCoverage', { account_id: account.uuid, date: day, employee_uuid: employee_scope, reset_id: job.uuid })
      } else {
        await _hooks.update_or_create_coverage(account.uuid, day, job.uuid)
      }
    }
    // ADR-0082: once this publication is committed, older snapshot rows of the same
    // account-days are no longer read by anything; keep only what reports use.
    committed = { account_id: job.account_id, days: days(date_from, date_to) }
    const { record_publication } = await import('./report_publication.js')
    const selective = (await db.query(`SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
      WHERE i.job_id = $1 AND c.selective LIMIT 1`, [job.uuid])).rows.length > 0
    if (selective) {
      const bucket = Math.floor(Math.floor(now().getTime() / 1000) / 30)
      await record_publication('selective', `${account.connection_id}:${bucket}`, date_from, date_to)
    } else {
      await record_publication('campaign', job.uuid, date_from, date_to)
    }
    cm.require_current(date_from, date_to)
    return respond(200, run_info(job))
  })
  if (committed) {
    // transaction.on_commit(purge_after_publication): runs once this transaction committed.
    const done = committed as { account_id: string; days: string[] }
    const { purge_after_publication } = await import('./snapshot_purge.js')
    await purge_after_publication(done.account_id, done.days)
  }
  return out
}

/** CampaignCoverage.objects.update_or_create(account=..., date=..., defaults={'reset': job}) */
export async function update_or_create_coverage(account_id: string, day: string, reset_id: string): Promise<void> {
  const db = currentDb()
  const found = (await db.query<{ id: number }>('SELECT id FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2 FOR UPDATE', [account_id, day])).rows[0]
  if (found) await db.query('UPDATE crm_domain_campaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, reset_id])
  else await create('CampaignCoverage', { account_id, date: day, reset_id })
}

/** Indirection so tests can make the coverage write fail (patch CampaignCoverage.objects.update_or_create). */
export const _hooks = { update_or_create_coverage }

/** int(str) with Python int() syntax, or null (ValueError). */
function pyInt(raw: string): number | null {
  const s = raw.trim()
  if (!/^[+-]?\d(_?\d)*$/.test(s)) return null
  return Number(s.replace(/_/g, ''))
}

/** Django `icontains` pattern (UPPER(col) LIKE UPPER(%s) with %, _ and \ escaped). */
const likeContains = (s: string) => `%${s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`

async function campaign_report(request: Ctx) {
  const ctx = request.auth, query = request.query
  const db = currentDb()
  const team = allowed_team(ctx, query['team'] ?? null)
  const [start, end] = period(query)
  let accounts = await accounts_in_scope(ctx, team)
  if (query['account']) {
    const account_uuid = identifier(query['account'])
    if (!accounts.some(a => a.uuid === account_uuid)) throw permissionDenied('Tài khoản ngoài phạm vi được xem.')
    accounts = accounts.filter(a => a.uuid === account_uuid)
  }
  const employee = query['employee'] ?? ''
  if (employee && !(ctx['employees'] as any[]).some(e => e['uuid'] === employee)) throw permissionDenied()
  if (query['unassigned'] === '1' && ctx['role'] !== 'ceo') throw permissionDenied()
  const { unit_people } = await import('./ads_units.js')
  // ADR-0094: FB is the Team's whole Facebook source; GG (no Google cost source yet) is empty.
  const unit_members = unit_people(ctx, team, query['unit'] ?? null)
  const page = query['page'] === undefined ? 1 : pyInt(query['page'])
  if (page === null || page < 1) throw validationError('Trang không hợp lệ.')
  const grouped = new Map<string, Record<string, any>>()
  const totals = new Map<string, PyDecimal>()
  const sources: Record<string, any>[] = []
  const all_days = days(start, end)
  let complete = accounts.length > 0
  for (const account of accounts) {
    if (!totals.has(account.currency)) totals.set(account.currency, PyDecimal.of(0))
    const covers = (await db.query<{ date: string; reset_id: string; fetched_at: string | null }>(
      `SELECT cv.date, cv.reset_id, r.fetched_at FROM crm_domain_campaigncoverage cv JOIN crm_domain_campaignreset r ON r.uuid = cv.reset_id
        WHERE cv.account_id = $1 AND cv.date BETWEEN $2 AND $3`, [account.uuid, start, end])).rows
    const covered = new Map(covers.map(c => [String(c.date), c.reset_id]))
    const enough = covered.size === all_days.length
    complete = complete && enough
    let latest: string | null = null
    for (const c of covers) if (c.fetched_at && (latest === null || tsKey(c.fetched_at) > tsKey(latest))) latest = c.fetched_at
    sources.push({ ...account_info(account), complete: enough, covered_days: covered.size, fetched_at: drfJsonDateTime(latest) })
    const params: unknown[] = [account.uuid, start, end]
    let where = `r.account_id = $1 AND d.date BETWEEN $2 AND $3 AND cv.date = d.date AND cv.account_id = $1`
    params.push(team)
    if (ctx['role'] === 'ceo') {
      where += ` AND (d.team_uuid = $${params.length}::uuid OR d.employee_uuid IS NULL)`
    } else {
      params.push(references(ctx).filter(e => e['team_uuid'] === team).map(e => e['uuid']))
      where += ` AND d.team_uuid = $${params.length - 1}::uuid AND d.employee_uuid = ANY($${params.length}::uuid[])`
    }
    if (ctx['role'] === 'ads' && !ctx['team_read_access']) {
      params.push(ctx['employee_uuid'])
      where += ` AND d.employee_uuid = $${params.length}::uuid`
    }
    if (employee) {
      params.push(employee)
      where += ` AND d.employee_uuid = $${params.length}::uuid`
    }
    if (unit_members !== null) where += ' AND FALSE'
    if (query['unassigned'] === '1') where += ' AND d.employee_uuid IS NULL'
    if (query['search']) {
      params.push(likeContains(query['search']))
      where += ` AND UPPER(d.name::text) LIKE UPPER($${params.length})`
    }
    const fetchedBy = new Map(covers.map(c => [c.reset_id, c.fetched_at]))
    const rows = (await db.query<Record<string, any>>(
      `SELECT d.campaign_id, d.name, d.source_status, d.employee_uuid, d.employee_name, d.employee_code, d.basis, d.date, d.spend, d.reset_id
         FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
         JOIN crm_domain_campaigncoverage cv ON cv.reset_id = d.reset_id
        WHERE ${where} ORDER BY d.date, d.id`, params)).rows
    for (const row of rows) {
      // Scope has already been applied in SQL, before grouping, counts, totals or paging.
      const key = JSON.stringify([account.account_id, row.campaign_id, row.employee_uuid === null ? 'None' : String(row.employee_uuid)])
      let group = grouped.get(key)
      if (!group) {
        group = {
          campaign_id: row.campaign_id, name: row.name, source_status: row.source_status, employee_uuid: row.employee_uuid,
          employee_name: row.employee_name, employee_code: row.employee_code, basis: row.basis,
          account: account_info(account), daily: [], spend: PyDecimal.of(0), complete: enough, fetched_at: drfJsonDateTime(fetchedBy.get(row.reset_id) ?? null),
        }
        grouped.set(key, group)
      }
      group.daily.push({ date: String(row.date), spend: PyDecimal.of(row.spend).toString(), basis: row.basis })
      group.spend = (group.spend as PyDecimal).add(row.spend)
      totals.set(account.currency, totals.get(account.currency)!.add(row.spend))
    }
  }
  const result = [...grouped.values()].sort((a, b) =>
    pyStrCmp(a.employee_code || '~', b.employee_code || '~') || pyStrCmp(a.name, b.name) || pyStrCmp(a.campaign_id, b.campaign_id))
  for (const row of result) {
    row.daily.sort((x: any, y: any) => pyStrCmp(x.date, y.date))
    row.spend = row.complete ? (row.spend as PyDecimal).toString() : null
  }
  return {
    count: result.length, page, page_size: 50, complete,
    totals: complete ? Object.fromEntries([...totals].map(([k, v]) => [k, v.toString()])) : null,
    sources, results: result.slice((page - 1) * 50, page * 50),
    basis: 'Lịch sử lần đầu được nhận diện theo tên campaign tại thời điểm lấy. Chi phí nguồn chưa phải CPQC nghiệp vụ.',
  }
}

const reportCacheEnabled = () => String(setting('CRM_REPORT_CACHE_ENABLED', 'false')).toLowerCase() === 'true'

export const CampaignReportView = CampaignView('CampaignReportView', {
  // @cached_report(ttl=60, employee_overlays=False)
  async get(request: Ctx) {
    if (!reportCacheEnabled()) return campaign_report(request)
    const { cached_report } = await import('./report_cache.js')
    return cached_report(campaign_report, { ttl: 60, employee_overlays: false })(request)
  },
})
