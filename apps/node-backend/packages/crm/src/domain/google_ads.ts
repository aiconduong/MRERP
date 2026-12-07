// Port of crm_domain/google_ads.py.
// ADR-0091: Google Ads through each Team's MCC — key configuration, accounts and a cost preview.
//
// The key never reaches CRM: the browser encrypts it for google-ads-reader and CRM only forwards the
// envelope. Phase 1 is a preview: nothing here feeds CPQC, reports or rankings.
import { randomBytes, randomUUID } from 'node:crypto'
import { ApiError, type Ctx, atomic, currentDb, defineView, localDate, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, daysBetween, fromIsoDate, pyDumps, pyIsoUtc, urlencode, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyHead, pySplit } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyStr, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import type { GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsMcc, GoogleAdsSync } from './models.js'
import { NoRedirect, type ReaderResponse, reader_request } from './reader_client.js'

void NoRedirect

export const SOURCE = /^gteam-[a-f0-9]{12}$/
export const CUSTOMER = /^\d{10}$/
export const CLIENT_DIR = '/run/google-reader-client'
export const MESSAGES: Record<string, string> = {
  not_configured: 'Team chưa có khóa Google Ads.',
  token: 'Khóa service account không đăng nhập được Google. Kiểm tra lại file JSON.',
  permission: 'File JSON hợp lệ nhưng email service account chưa được thêm vào MCC này. Kiểm tra lại mã MCC, '
    + 'rồi thêm email vào Google Ads → Quản trị → Quyền truy cập và bảo mật với vai trò Chỉ đọc.',
  not_read_only: 'Service account phải có vai trò Chỉ đọc trên MCC. Đổi vai trò trong Google Ads rồi thử lại.',
  not_approved: 'Google Cloud project chưa được cấp quyền đọc tài khoản thật (cần mức Explorer trở lên).',
  rate_limit: 'Google đang giới hạn số lần gọi. Thử lại sau ít phút.',
  revision: 'Khóa vừa thay đổi. Tải lại trang rồi thử lại.',
  invalid_data: 'Mã MCC hoặc file JSON không hợp lệ.',
  network: 'Chưa kết nối được bộ đọc Google.',
  sheet_permission: 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account.',
  sheet_api_disabled: 'Google Sheets API chưa bật trong Google Cloud project của khóa.',
  sheet_not_found: 'Không tìm thấy Sheet hoặc trang tính này.',
}

/** APIException(409) with {"detail": message, "code": code}. */
export class ReaderError extends ApiError {
  declare code: string
  constructor(code: unknown) {
    const c = typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? code : 'network'
    super(409, { detail: MESSAGES[c], code: c }, c)
    this.name = 'ReaderError'
    this.code = c
  }
}

const MAX = 4 * 1024 * 1024
const REVISION = /^[a-f0-9]{64}$/

/** One request to google-ads-reader over mutual TLS (no proxy, no redirects, 60 s). Tests stub t.rt.fetch. */
export async function _open(url: string, data: string | null = null): Promise<Record<string, any>> {
  let response: ReaderResponse
  try {
    response = await reader_request(url, {
      method: data !== null ? 'POST' : 'GET',
      headers: data !== null ? { 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      body: data ?? undefined, timeoutSeconds: 60, maxBytes: MAX,
      tls: { ca: CLIENT_DIR + '/ca.crt', cert: CLIENT_DIR + '/client.crt', key: CLIENT_DIR + '/client.key' },
    })
  } catch {
    throw new ReaderError('network')
  }
  if (response.status < 200 || response.status >= 300) {
    let body: any
    try { body = JSON.parse(response.body.subarray(0, 2048).toString('utf8')) } catch { body = {} }
    throw new ReaderError(isDict(body) ? (Object.hasOwn(body, 'code') ? body.code : 'network') : 'network')
  }
  if (response.body.length > MAX) throw new ReaderError('invalid_data')
  let result: any
  try { result = JSON.parse(response.body.toString('utf8')) } catch { throw new ReaderError('network') }
  if (!isDict(result)) throw new ReaderError('invalid_data')
  return result
}

/** POST to the reader configuration API (never logs the body). */
export async function configure(operation: string, body: Record<string, unknown>): Promise<Record<string, any>> {
  if (!['status', 'challenge', 'rotate', 'restore', 'remove'].includes(operation)) throw new ReaderError('invalid_data')
  return await _open('https://google-ads-reader:8444/configuration/' + operation, pyDumps(body))
}

/** read(source, operation, **query) -> read(source, operation, query) */
export async function read(source: string, operation: string, query: Record<string, unknown> = {}): Promise<Record<string, any>> {
  if (typeof source !== 'string' || !SOURCE.test(source) || !['status', 'accounts', 'costs', 'sheet'].includes(operation)) { // sheet: ADR-0119
    throw new ReaderError('invalid_data')
  }
  const qs = Object.keys(query).length ? '?' + urlencode(query) : ''
  const result = await _open(`https://google-ads-reader:8443/v1/${source}/${operation}` + qs)
  if (!REVISION.test(pyStr(Object.hasOwn(result, 'revision') ? result.revision : ''))) throw new ReaderError('invalid_data')
  return result
}

async function getConnection(uuid: string): Promise<GoogleAdsConnection> {
  return (await currentDb().query<GoogleAdsConnection>('SELECT * FROM crm_domain_googleadsconnection WHERE uuid = $1', [uuid])).rows[0]
}

async function getMcc(uuid: string): Promise<GoogleAdsMcc | null> {
  return (await currentDb().query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE uuid = $1', [uuid])).rows[0] ?? null
}

/**
 * Accounts follow each MCC's listing; rows are never deleted (read history keeps its account).
 *
 * ADR-0096 (several MCCs): an account already read through another live MCC stays one row on that MCC, so
 * its cost is never counted twice; only this MCC's accounts that left its listing become unavailable.
 */
export async function mirror(connection: GoogleAdsConnection, rows: unknown, mcc: GoogleAdsMcc | null = null): Promise<void> {
  if (!Array.isArray(rows)) return
  const db = currentDb()
  const seen = new Set<string>()
  for (const row of rows) {
    if (!isDict(row) || !CUSTOMER.test(pyStr(Object.hasOwn(row, 'customer_id') ? row.customer_id : ''))) continue
    const customer = pyStr(row.customer_id)
    seen.add(customer)
    const get = (k: string) => pyStr(Object.hasOwn(row, k) ? row[k] : '')
    const values = {
      name: pyHead(get('name'), 255), currency: pyHead(get('currency'), 8), timezone: pyHead(get('timezone'), 80),
      manager: row.manager === true, status: pyHead(get('status'), 32), available: true,
    }
    const account = (await db.query<GoogleAdsAccount>('SELECT * FROM crm_domain_googleadsaccount WHERE connection_id = $1 AND customer_id = $2 ORDER BY uuid LIMIT 1', [connection.uuid, customer])).rows[0]
    if (account === undefined) {
      await db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id, mcc_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [randomUUID(), customer, values.name, values.currency, values.timezone, values.manager, values.status, values.available, connection.uuid, mcc ? mcc.uuid : null])
      continue
    }
    const owner = account.mcc_id ? await getMcc(account.mcc_id) : null
    if (mcc !== null && owner !== null && owner.uuid !== mcc.uuid && owner.removed_at === null && !DEAD_STATES.has(owner.state)) {
      continue // read through its other MCC: one row, no double cost
    }
    const mccId = mcc !== null ? mcc.uuid : account.mcc_id
    await db.query(`UPDATE crm_domain_googleadsaccount SET customer_id = $2, name = $3, currency = $4, timezone = $5, manager = $6, status = $7,
      available = $8, connection_id = $9, mcc_id = $10 WHERE uuid = $1`,
    [account.uuid, account.customer_id, values.name, values.currency, values.timezone, values.manager, values.status, values.available, account.connection_id, mccId])
  }
  const params: unknown[] = [connection.uuid, [...seen]]
  let sql = 'UPDATE crm_domain_googleadsaccount SET available = false WHERE connection_id = $1 AND NOT (customer_id = ANY($2::text[]))'
  if (mcc !== null) { sql += ' AND mcc_id = $3'; params.push(mcc.uuid) }
  await db.query(sql, params)
}

export const DEAD_STATES = new Set(['permission', 'not_read_only'])

export type MccRow = GoogleAdsMcc & { connection?: GoogleAdsConnection }

/** Ask the reader, with the Team's one key, whether this MCC is still read-only and which accounts it has. */
export async function check_mcc(row: MccRow): Promise<string> {
  const connection = row.connection ?? (row.connection = await getConnection(row.connection_id))
  let rows: unknown, code: string
  try {
    await read(connection.source_id, 'status', { revision: connection.source_revision, mcc: row.mcc_id })
    const result = await read(connection.source_id, 'accounts', { revision: connection.source_revision, mcc: row.mcc_id })
    rows = Object.hasOwn(result, 'data') ? result.data : null
    code = ''
  } catch (e) {
    if (!(e instanceof ReaderError)) throw e
    rows = null; code = e.code
  }
  await atomic(async () => {
    row.state = rows !== null ? 'ok' : (DEAD_STATES.has(code) ? code : 'error')
    row.checked_at = now() as any
    await currentDb().query('UPDATE crm_domain_googleadsmcc SET state = $2, checked_at = $3 WHERE uuid = $1', [row.uuid, row.state, row.checked_at])
    if (rows !== null) await mirror(connection, rows, row)
    else if (DEAD_STATES.has(row.state)) await currentDb().query('UPDATE crm_domain_googleadsaccount SET available = false WHERE mcc_id = $1', [row.uuid])
  })
  return code
}

const iso = (v: string | Date | null | undefined) => (v ? pyIsoUtc(v) : null)

export async function mccs_payload(connection: GoogleAdsConnection | null): Promise<any[]> {
  if (!connection) return []
  const db = currentDb()
  const out: any[] = []
  const rows = (await db.query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE connection_id = $1 AND removed_at IS NULL ORDER BY added_at', [connection.uuid])).rows
  for (const row of rows) {
    const last = (await db.query<{ finished_at: string }>(`SELECT s.finished_at FROM crm_domain_googleadssync s JOIN crm_domain_googleadsaccount a ON a.uuid = s.account_id
      WHERE a.mcc_id = $1 AND s.state = 'ok' ORDER BY s.finished_at DESC LIMIT 1`, [row.uuid])).rows[0]?.finished_at
    const accounts = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_domain_googleadsaccount WHERE mcc_id = $1 AND available AND NOT manager', [row.uuid])).rows[0].n
    out.push({ id: String(row.uuid), mcc: row.mcc_id, name: row.name, state: row.state, checked_at: iso(row.checked_at), accounts, last_ok_at: iso(last) })
  }
  return out
}

/** scope(request, team_value, write=False) */
export async function scope(request: Ctx, team_value: unknown, write = false): Promise<string> {
  const { require_connections } = await import('./webcake_manage.js' as string)
  await require_connections(request.auth)
  const { allowed_team } = await import('./campaigns.js')
  const team: string = await allowed_team(request.auth, team_value)
  if (write) {
    const { _manager } = await import('./campaign_source.js')
    if (!(await _manager(request.auth, team))) throw permissionDenied('Chỉ CEO hoặc Leader của Team được cấu hình Google Ads.')
  }
  return team
}

export async function accounts_payload(connection: GoogleAdsConnection | null): Promise<any[]> {
  if (!connection) return []
  const rows = (await currentDb().query<GoogleAdsAccount & { mcc_code: string | null }>(`SELECT a.*, m.mcc_id AS mcc_code FROM crm_domain_googleadsaccount a
    LEFT JOIN crm_domain_googleadsmcc m ON m.uuid = a.mcc_id WHERE a.connection_id = $1 ORDER BY a.manager, a.name`, [connection.uuid])).rows
  return rows.map(a => ({ customer_id: a.customer_id, name: a.name, currency: a.currency, timezone: a.timezone,
    manager: a.manager, status: a.status, available: a.available, mcc: a.mcc_id ? a.mcc_code : null }))
}

/** Last scheduled read of the Team's accounts (ADR-0096): when CRM last got Google costs, and the last error. */
export async function sync_payload(connection: GoogleAdsConnection | null): Promise<any> {
  if (!connection) return null
  const base = `SELECT s.* FROM crm_domain_googleadssync s JOIN crm_domain_googleadsaccount a ON a.uuid = s.account_id
    WHERE a.connection_id = $1 AND s.kind = 'schedule'`
  const ok = (await currentDb().query<GoogleAdsSync>(`${base} AND s.state = 'ok' ORDER BY s.finished_at DESC LIMIT 1`, [connection.uuid])).rows[0]
  const last = (await currentDb().query<GoogleAdsSync>(`${base} ORDER BY s.finished_at DESC LIMIT 1`, [connection.uuid])).rows[0]
  const failed = last !== undefined && last.state === 'error'
  return { last_ok_at: ok ? pyIsoUtc(ok.finished_at) : null, last_error: failed ? last.error_code : null,
    last_error_at: failed ? pyIsoUtc(last.finished_at) : null }
}

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const dataOf = (request: Ctx): Record<string, any> => (isDict(request.data) ? request.data : {})
const sameKeys = (data: Record<string, any>, keys: string[]) => {
  const have = Object.keys(data)
  return have.length === keys.length && keys.every(k => have.includes(k))
}

async function connectionOfTeam(team: string, { configured = false, forUpdate = false } = {}): Promise<GoogleAdsConnection | null> {
  return (await currentDb().query<GoogleAdsConnection>(`SELECT * FROM crm_domain_googleadsconnection WHERE team_uuid = $1${configured ? " AND NOT (source_revision = '')" : ''}
    ORDER BY uuid LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [team])).rows[0] ?? null
}

/** int (bool included) as Python isinstance(x, int) sees parsed JSON. */
const isPyInt = (v: unknown): v is number | boolean => typeof v === 'boolean' || (typeof v === 'number' && Number.isInteger(v))

async function saveConnection(connection: GoogleAdsConnection, isNew: boolean): Promise<void> {
  connection.updated_at = now() as any
  const db = currentDb()
  const values = [connection.uuid, connection.team_uuid, connection.source_id, connection.source_revision, connection.mcc_id, connection.identity, connection.version, connection.updated_at, connection.rate]
  if (!isNew) {
    const r = await db.query(`UPDATE crm_domain_googleadsconnection SET team_uuid = $2, source_id = $3, source_revision = $4, mcc_id = $5, identity = $6,
      version = $7, updated_at = $8, rate = $9 WHERE uuid = $1`, values)
    if (r.rowCount) return
  }
  await db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, values)
}

async function saveMcc(row: GoogleAdsMcc, isNew: boolean): Promise<void> {
  const db = currentDb()
  const values = [row.uuid, row.mcc_id, row.name, row.state, row.checked_at, row.added_at, row.removed_at, row.connection_id]
  if (!isNew) {
    const r = await db.query(`UPDATE crm_domain_googleadsmcc SET mcc_id = $2, name = $3, state = $4, checked_at = $5, added_at = $6, removed_at = $7,
      connection_id = $8 WHERE uuid = $1`, values)
    if (r.rowCount) return
  }
  await db.query(`INSERT INTO crm_domain_googleadsmcc (uuid, mcc_id, name, state, checked_at, added_at, removed_at, connection_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, values)
}

const newMcc = (mcc_id: string, connection: GoogleAdsConnection): GoogleAdsMcc => ({
  uuid: randomUUID(), mcc_id, name: '', state: 'ok', checked_at: null, added_at: now() as any, removed_at: null, connection_id: connection.uuid,
})

const SHAPES: Record<string, string[]> = {
  challenge: ['team', 'action'], rotate: ['team', 'action', 'envelope', 'source'], restore: ['team', 'action'], remove: ['team', 'action'],
}
const LIMITS: Record<string, number> = { nonce: 64, key: 1024, iv: 24, ciphertext: 32000 }

export const GoogleConfigurationView = defineView({
  async get(request: Ctx) {
    const team = await scope(request, request.query.team ?? null)
    const connection = await connectionOfTeam(team)
    const { _manager } = await import('./campaign_source.js')
    const can_configure = Boolean(await _manager(request.auth, team))
    const configured = Boolean(connection && connection.source_revision)
    let previous: any = null
    if (configured && can_configure) {
      try {
        const state = await configure('status', { actor: request.auth['employee_uuid'], source: connection!.source_id })
        const kept: any = pyTruthy(state.previous) ? state.previous : {}
        if (!isDict(kept)) throw new TypeError("AttributeError: object has no attribute 'get'")
        if (pyTruthy(kept.configured) && REVISION.test(pyStr(Object.hasOwn(kept, 'revision') ? kept.revision : ''))) {
          const saved = kept.saved_at
          previous = {
            fingerprint: String(kept.revision).slice(0, 8), mcc: kept.mcc ?? null,
            saved_at: isPyInt(saved) ? pyIsoUtc(new Date(Number(saved) * 1000)) : null,
          }
        }
      } catch (e) {
        if (!(e instanceof ReaderError)) throw e
        previous = null
      }
    }
    return respond(200, {
      configured, can_configure, can_restore: Boolean(previous),
      mcc: configured ? connection!.mcc_id : null, identity: configured ? connection!.identity : null,
      fingerprint: configured ? connection!.source_revision.slice(0, 8) : null, previous,
      accounts: configured ? await accounts_payload(connection) : [],
      sync: configured ? await sync_payload(connection) : null,
      mccs: configured ? await mccs_payload(connection) : [],
    }, NO_STORE)
  },

  async post(request: Ctx) {
    const data = dataOf(request)
    const action = data.action
    if (typeof action !== 'string' || !Object.hasOwn(SHAPES, action) || !sameKeys(data, SHAPES[action])) {
      throw validationError('Chỉ nhận yêu cầu cấu hình đã mã hóa.')
    }
    const team = await scope(request, data.team ?? null, true)
    const actor = request.auth['employee_uuid']
    if (action === 'rotate') {
      const envelope = data.envelope
      if (!isDict(envelope) || !sameKeys(envelope, Object.keys(LIMITS)) || Object.entries(LIMITS).some(([k, n]) =>
        typeof envelope[k] !== 'string' || !(1 <= Array.from(envelope[k] as string).length && Array.from(envelope[k] as string).length <= n)
        || !/^[A-Za-z0-9_+/=-]+$/.test(envelope[k]))) {
        throw validationError('Yêu cầu mã hóa không hợp lệ.')
      }
    }
    let configured = false
    let connection: GoogleAdsConnection | null = null
    const early = await atomic(async () => {
      await writeLock()
      connection = await connectionOfTeam(team, { forUpdate: true })
      const current = connection ? connection.source_id : null
      let source: string, result: Record<string, any>, event: string
      if (action === 'challenge') {
        source = current || 'gteam-' + randomBytes(6).toString('hex')
        return respond(200, { ...(await configure('challenge', { actor, source })), actor, source })
      }
      if (action === 'rotate') {
        source = data.source
        if (typeof source !== 'string' || !SOURCE.test(source)
          || (source !== current && (await currentDb().query('SELECT 1 FROM crm_domain_googleadsconnection WHERE source_id = $1 LIMIT 1', [source])).rows.length > 0)
          || (current && source !== current)) {
          throw validationError('Nguồn không hợp lệ.')
        }
        result = await configure('rotate', { actor, source, envelope: data.envelope })
        event = 'google_source_saved'
      } else {
        if (!connection || (!connection.source_revision && action !== 'remove')) throw validationError('Team chưa có khóa Google Ads.')
        source = current!
        result = await configure(action, { actor, source })
        event = 'google_source_' + (action === 'restore' ? 'restored' : 'removed')
      }
      const before = connection ? { revision: connection.source_revision.slice(0, 8), mcc: connection.mcc_id } : {}
      const isNew = connection === null
      const conn: GoogleAdsConnection = connection ?? {
        uuid: randomUUID(), team_uuid: team, source_id: source, source_revision: '', mcc_id: '', identity: '', version: 1, updated_at: now() as any, rate: '400',
      }
      connection = conn
      configured = result.configured === true && REVISION.test(pyStr(Object.hasOwn(result, 'revision') ? result.revision : ''))
      conn.source_revision = configured ? result.revision : ''
      conn.mcc_id = configured ? pyStr(pyTruthy(result.mcc) ? result.mcc : '') : ''
      conn.identity = configured ? pyHead(pyStr(pyTruthy(result.identity) ? result.identity : ''), 160) : ''
      conn.version += 1 // the primary key is set even before the first save (uuid4 default)
      await saveConnection(conn, isNew)
      if (configured) {
        // The MCC sent with the key becomes (or stays) one of the Team's MCC cards.
        let primary = (await currentDb().query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE mcc_id = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [conn.mcc_id])).rows[0] ?? null
        if (primary === null || primary.removed_at !== null || primary.connection_id === conn.uuid) {
          const isNewMcc = primary === null
          primary = primary ?? newMcc(conn.mcc_id, conn)
          primary.connection_id = conn.uuid; primary.removed_at = null; primary.state = 'ok'; primary.checked_at = now() as any
          await saveMcc(primary, isNewMcc)
          await mirror(conn, Object.hasOwn(result, 'accounts') ? result.accounts : null, primary)
        }
      } else {
        await currentDb().query('UPDATE crm_domain_googleadsaccount SET available = false WHERE connection_id = $1', [conn.uuid])
      }
      await createAudit({ actor_uuid: actor, action: event, kind: 'google', object_uuid: conn.uuid,
        before, after: { revision: conn.source_revision.slice(0, 8), mcc: conn.mcc_id } })
      return null
    })
    if (early) return early
    const conn = connection as unknown as GoogleAdsConnection
    if (configured && (action === 'rotate' || action === 'restore')) {
      // A new key keeps the Team's other MCCs: each is checked again with it (no new file needed to add MCCs).
      const others = (await currentDb().query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE connection_id = $1 AND removed_at IS NULL AND NOT (mcc_id = $2)', [conn.uuid, conn.mcc_id])).rows
      for (const row of others) await check_mcc({ ...row, connection: conn })
    }
    return {
      configured: Boolean(configured), mcc: conn.mcc_id || null, identity: conn.identity || null,
      fingerprint: conn.source_revision.slice(0, 8) || null, accounts: configured ? await accounts_payload(conn) : [],
      mccs: configured ? await mccs_payload(conn) : [],
    }
  },
})

/** Which visible Teams have a Google source (for the Team list icons). */
export const GoogleSourcesView = defineView({
  async get(request: Ctx) {
    const { require_connections } = await import('./webcake_manage.js' as string)
    await require_connections(request.auth)
    const teams = [...new Set(((request.auth.teams ?? []) as any[]).map(t => t.uuid))]
    const rows = (await currentDb().query<GoogleAdsConnection & { n: number }>(`SELECT c.*, (SELECT count(*)::int FROM crm_domain_googleadsaccount a
      WHERE a.connection_id = c.uuid AND a.available AND NOT a.manager) AS n FROM crm_domain_googleadsconnection c
      WHERE c.team_uuid::text = ANY($1::text[]) AND NOT (c.source_revision = '')`, [teams.map(String)])).rows
    return respond(200, { teams: rows.map(c => ({ team: String(c.team_uuid), configured: true, mcc: c.mcc_id, accounts: c.n })) }, NO_STORE)
  },
})

async function mccsOf(connection: GoogleAdsConnection, { live = true } = {}): Promise<GoogleAdsMcc[]> {
  return (await currentDb().query<GoogleAdsMcc>(`SELECT * FROM crm_domain_googleadsmcc WHERE connection_id = $1${live ? ' AND removed_at IS NULL' : ''}`, [connection.uuid])).rows
}

export const GoogleAccountsRefreshView = defineView({
  async post(request: Ctx) {
    const data = dataOf(request)
    if (!sameKeys(data, ['team'])) throw validationError('Dữ liệu không hợp lệ.')
    const team = await scope(request, data.team, true)
    const connection = await connectionOfTeam(team, { configured: true })
    if (!connection) throw validationError('Team chưa có khóa Google Ads.')
    const rows = await mccsOf(connection)
    if (rows.length) {
      for (const row of rows) await check_mcc({ ...row, connection })
    } else if ((await mccsOf(connection, { live: false })).length) {
      // ADR-0124: every MCC was removed on purpose; read nothing until one is added again
    } else {
      const result = await read(connection.source_id, 'accounts', { revision: connection.source_revision })
      await atomic(() => mirror(connection, Object.hasOwn(result, 'data') ? result.data : null))
    }
    return { accounts: await accounts_payload(connection), mccs: await mccs_payload(connection) }
  },
})

/** format((Decimal(micros) / Decimal(1_000_000)).quantize(Decimal('0.01')), 'f') — the division is exact. */
export function money(micros: number | bigint | string): string {
  const value = PyDecimal.of(typeof micros === 'number' ? BigInt(micros) : micros)
  return new PyDecimal(value.sign, value.coef, value.exp - 6).quantize('0.01').toFixedPy()
}

export async function preview_payload(account: GoogleAdsAccount, start: string, end: string): Promise<Record<string, any>> {
  const days = (await currentDb().query<GoogleAdsCampaignDay>(`SELECT * FROM crm_domain_googleadscampaignday WHERE account_id = $1 AND date BETWEEN $2 AND $3
    ORDER BY date, id`, [account.uuid, start, end])).rows
  const campaigns = new Map<string, { campaign_id: string; name: string; status: string; total: bigint | string; days: Record<string, string> }>()
  for (const row of days) {
    let item = campaigns.get(row.campaign_id)
    if (!item) campaigns.set(row.campaign_id, item = { campaign_id: row.campaign_id, name: row.name, status: row.status, total: 0n, days: {} })
    item.days[String(row.date)] = money(row.cost_micros)
    item.total = (item.total as bigint) + BigInt(row.cost_micros)
    item.name = row.name; item.status = row.status
  }
  const rows = [...campaigns.values()].sort((a, b) => ((b.total as bigint) > (a.total as bigint) ? 1 : (b.total as bigint) < (a.total as bigint) ? -1 : 0))
  for (const item of rows) item.total = money(item.total as bigint)
  const fetched = (await currentDb().query<{ fetched_at: string }>(`SELECT fetched_at FROM crm_domain_googleadscampaignday WHERE account_id = $1
    AND date BETWEEN $2 AND $3 ORDER BY fetched_at DESC LIMIT 1`, [account.uuid, start, end])).rows[0]?.fetched_at ?? null
  return {
    account: { customer_id: account.customer_id, name: account.name, currency: account.currency, timezone: account.timezone },
    from: start, to: end, fetched_at: fetched ? pyIsoUtc(fetched) : null,
    campaigns: rows, total: money(days.reduce((s, d) => s + BigInt(d.cost_micros), 0n)), counts_in_cpqc: false, counts_in_gg_unit: true,
  }
}

export function period(start_value: unknown, end_value: unknown): [string, string] {
  const start = fromIsoDate(pyStr(start_value)), end = fromIsoDate(pyStr(end_value))
  if (start === null || end === null) throw validationError('Chọn kỳ hợp lệ.')
  const today = localDate(now())
  const span = daysBetween(start, end)
  if (!(0 <= span && span <= 30) || end > today) throw validationError('Kỳ đọc thử tối đa 31 ngày và không vượt hôm nay.')
  return [start, end]
}

/** ADR-0096 (direction A): add an MCC to the Team's one key. The reader must find the key READ_ONLY on it. */
export const GoogleMccsView = defineView({
  async post(request: Ctx) {
    const data = dataOf(request)
    const keys = Object.keys(data)
    if (!(keys.includes('team') && keys.includes('mcc') && keys.every(k => ['team', 'mcc', 'name'].includes(k)))) throw validationError('Dữ liệu không hợp lệ.')
    const team = await scope(request, data.team, true)
    const mcc = pyStr(data.mcc).replace(/[\s-]/g, '')
    if (!CUSTOMER.test(mcc)) throw validationError('Mã MCC gồm 10 chữ số, ví dụ 123-456-7890.')
    const name = pyHead(pySplit(pyStr(pyTruthy(data.name) ? data.name : '')).join(' '), 80)
    const connection = await connectionOfTeam(team, { configured: true })
    if (!connection) throw validationError('Team chưa có khóa Google Ads. Lưu khóa trước, rồi thêm MCC.')
    const taken = (await currentDb().query<GoogleAdsMcc & { team_uuid: string }>(`SELECT m.*, c.team_uuid FROM crm_domain_googleadsmcc m
      JOIN crm_domain_googleadsconnection c ON c.uuid = m.connection_id WHERE m.mcc_id = $1 AND m.removed_at IS NULL ORDER BY m.uuid LIMIT 1`, [mcc])).rows[0]
    if (taken) {
      if (taken.connection_id === connection.uuid) throw validationError('MCC này đã có trong Team.')
      const found = ((request.auth.teams ?? []) as any[]).find(t => pyStr(t.uuid) === String(taken.team_uuid))
      const other = found ? (Object.hasOwn(found, 'name') ? found.name : null) : null
      throw validationError(pyTruthy(other) ? `MCC này đang gắn cho Team ${pyStr(other)}.` : 'MCC này đang gắn cho một Team khác.')
    }
    // The reader checks READ_ONLY with the Team's key; on any refusal nothing is added.
    await read(connection.source_id, 'status', { revision: connection.source_revision, mcc })
    const listing = await read(connection.source_id, 'accounts', { revision: connection.source_revision, mcc })
    const rows = Object.hasOwn(listing, 'data') ? listing.data : null
    await atomic(async () => {
      const existing = (await currentDb().query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE mcc_id = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [mcc])).rows[0] ?? null
      if (existing && existing.removed_at === null && existing.connection_id !== connection.uuid) {
        throw validationError('MCC này đang gắn cho một Team khác.') // added meanwhile by another Team
      }
      const row = existing ?? newMcc(mcc, connection)
      row.connection_id = connection.uuid; row.name = name; row.state = 'ok'; row.checked_at = now() as any; row.removed_at = null
      await saveMcc(row, existing === null)
      await mirror(connection, rows, row)
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'google_mcc_added', kind: 'google',
        object_uuid: connection.uuid, before: {}, after: { mcc, name } })
    })
    return respond(201, { mccs: await mccs_payload(connection), accounts: await accounts_payload(connection) })
  },
})

/** Check one MCC again, or remove it (its read costs stay in reports; new reads stop). */
async function mccRow(request: Ctx, uuid: string): Promise<MccRow & { connection: GoogleAdsConnection }> {
  const row = (await currentDb().query<GoogleAdsMcc>('SELECT * FROM crm_domain_googleadsmcc WHERE uuid = $1 AND removed_at IS NULL', [uuid])).rows[0]
  if (!row) throw notFound('Không tìm thấy MCC.')
  const connection = await getConnection(row.connection_id)
  await scope(request, String(connection.team_uuid), true)
  return { ...row, connection }
}

export const GoogleMccView = defineView({
  async post(request: Ctx) {
    const row = await mccRow(request, request.params.uuid)
    if (!row.connection.source_revision) throw validationError('Team chưa có khóa Google Ads.')
    const code = await check_mcc(row)
    return {
      state: row.state, error: code ? (MESSAGES[code] ?? null) : null,
      mccs: await mccs_payload(row.connection), accounts: await accounts_payload(row.connection),
    }
  },

  async delete(request: Ctx) {
    const row = await mccRow(request, request.params.uuid)
    const connection = row.connection
    // ADR-0124 (user 02/12/2026: "thêm xóa được bất cứ BM nào, tương tự với MCC"): any MCC can be removed,
    // the last one too; the key stays and the Team reads no Google account until an MCC is added again.
    await atomic(async () => {
      await currentDb().query('UPDATE crm_domain_googleadsmcc SET removed_at = $2 WHERE uuid = $1', [row.uuid, now()])
      await currentDb().query('UPDATE crm_domain_googleadsaccount SET available = false WHERE mcc_id = $1', [row.uuid])
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'google_mcc_removed', kind: 'google',
        object_uuid: connection.uuid, before: { mcc: row.mcc_id, name: row.name }, after: {} })
    })
    return { mccs: await mccs_payload(connection), accounts: await accounts_payload(connection) }
  },
})

async function previewAccount(team: string, customer: unknown): Promise<GoogleAdsAccount> {
  if (!CUSTOMER.test(pyStr(pyTruthy(customer) ? customer : ''))) throw validationError('Chọn tài khoản Google Ads.')
  const account = (await currentDb().query<GoogleAdsAccount>(`SELECT a.* FROM crm_domain_googleadsaccount a JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
    WHERE c.team_uuid = $1 AND a.customer_id = $2 AND NOT a.manager ORDER BY a.uuid LIMIT 1`, [team, pyStr(customer)])).rows[0]
  if (!account) throw permissionDenied('Tài khoản không thuộc MCC của Team.')
  return account
}

export const GooglePreviewView = defineView({
  async get(request: Ctx) {
    const q = request.query
    const team = await scope(request, q.team ?? null)
    const [start, end] = period(q.from ?? null, q.to ?? null)
    return respond(200, await preview_payload(await previewAccount(team, q.account ?? null), start, end), NO_STORE)
  },

  async post(request: Ctx) {
    const data = dataOf(request)
    if (!sameKeys(data, ['team', 'account', 'from', 'to'])) throw validationError('Dữ liệu không hợp lệ.')
    const team = await scope(request, data.team, true) // each read spends the Team's Google quota
    const [start, end] = period(data.from, data.to)
    const account = await previewAccount(team, data.account)
    if (!(await getConnection(account.connection_id)).source_revision) throw validationError('Team chưa có khóa Google Ads.')
    await read_costs(account, start, end, 'preview')
    return await preview_payload(account, start, end)
  },
})

/**
 * Read one account's campaign costs and replace its days in [start, end] (ADR-0096).
 *
 * Every attempt is recorded as a GoogleAdsSync. A failed read deletes nothing: earlier rows stay and
 * the days are simply not covered by an `ok` read, so a report shows them as missing, never as zero.
 */
export async function read_costs(account: GoogleAdsAccount, start: string, end: string, kind: string, record: GoogleAdsSync | null = null): Promise<GoogleAdsSync> {
  const connection = await getConnection(account.connection_id)
  const started = now()

  const finish = async (values: Record<string, unknown>): Promise<GoogleAdsSync> => {
    const db = currentDb()
    if (record !== null) { // a scheduled slot reserved its row before reading
      const keys = Object.keys(values)
      await db.query(`UPDATE crm_domain_googleadssync SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [record.id, ...keys.map(k => values[k])])
      Object.assign(record, (await db.query<GoogleAdsSync>('SELECT * FROM crm_domain_googleadssync WHERE id = $1', [record.id])).rows[0])
      return record
    }
    const row: Record<string, unknown> = { account_id: account.uuid, kind, date_from: start, date_to: end, started_at: started, slot: null,
      state: '', error_code: '', operations: 0, rows: 0, ...values }
    const keys = Object.keys(row)
    return (await db.query<GoogleAdsSync>(`INSERT INTO crm_domain_googleadssync (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map(k => row[k]))).rows[0]
  }

  let result: Record<string, any>, rows: unknown
  try {
    const mcc = account.mcc_id ? await getMcc(account.mcc_id) : null
    const through = account.mcc_id ? { mcc: mcc!.mcc_id } : {} // ADR-0096: read via the account's own MCC
    result = await read(connection.source_id, 'costs', { account: account.customer_id, from: start, to: end, revision: connection.source_revision, ...through })
    rows = Object.hasOwn(result, 'data') ? result.data : null
    if (!Array.isArray(rows)) throw new ReaderError('invalid_data')
  } catch (e) {
    if (e instanceof ReaderError) await finish({ state: 'error', error_code: e.code, finished_at: now() })
    throw e
  }
  const fetched = now()
  const acc = pyTruthy(result.account) ? result.account : {}
  if (!isDict(acc)) throw new TypeError("AttributeError: object has no attribute 'get'")
  const currency = pyHead(pyStr(pyTruthy(acc.currency) ? acc.currency : account.currency), 8)
  const kept: Record<string, unknown>[] = []
  for (const r of rows as unknown[]) {
    if (!isDict(r)) continue
    const day = pyStr(Object.hasOwn(r, 'date') ? r.date : '')
    if (!(start <= day && day <= end) || !/^\d{1,18}$/.test(pyStr(Object.hasOwn(r, 'cost_micros') ? r.cost_micros : ''))) continue
    if (!Object.hasOwn(r, 'campaign_id')) throw new Error("KeyError: 'campaign_id'")
    const date = fromIsoDate(r.date)
    if (date === null) throw new Error(`ValueError: Invalid isoformat string: ${pyStr(r.date)}`)
    kept.push({
      account_id: account.uuid, campaign_id: pyHead(pyStr(r.campaign_id), 20), name: pyHead(pyStr(Object.hasOwn(r, 'name') ? r.name : ''), 255),
      status: pyHead(pyStr(Object.hasOwn(r, 'status') ? r.status : ''), 32), date, cost_micros: BigInt(pyStr(r.cost_micros)).toString(), currency,
      source_revision: connection.source_revision, fetched_at: fetched,
    })
  }
  const ops = result.operations
  const operations = isPyInt(ops) ? Number(ops) : 0
  return await atomic(async () => {
    const db = currentDb()
    await db.query('DELETE FROM crm_domain_googleadscampaignday WHERE account_id = $1 AND date BETWEEN $2 AND $3', [account.uuid, start, end])
    for (const k of kept) {
      await db.query(`INSERT INTO crm_domain_googleadscampaignday (account_id, campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [k.account_id, k.campaign_id, k.name, k.status, k.date, k.cost_micros, k.currency, k.source_revision, k.fetched_at])
    }
    return await finish({ state: 'ok', error_code: '', operations: Math.max(0, operations), rows: kept.length, finished_at: fetched })
  })
}
