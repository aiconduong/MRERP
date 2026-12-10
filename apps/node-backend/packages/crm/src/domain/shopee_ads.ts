// ADR-0149: Shopee Ads costs and Shopee orders through each Team's own Shopee source (shopee-reader).
//
// Same shape as Google (ADR-0091, google_ads.ts): the browser encrypts {partner_id, partner_key, environment} for
// shopee-reader and CRM only forwards the envelope; CRM never holds partner_key, access or refresh tokens. Only the
// Leader of the Team or the CEO configures, authorizes shops and sets shop holders; every change is audited.
// Read-only toward Shopee: the reader only knows fixed read paths (docs/architecture/shopee-reader-contract.md).
import { randomBytes, randomUUID } from 'node:crypto'
import { ApiError, type Ctx, atomic, currentDb, defineView, localDate, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, fromIsoDate, pyDumps, pyIsoUtc, urlencode, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyHead } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyStr, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { type ReaderResponse, reader_request, setting } from './reader_client.js'

export const SOURCE = /^steam-[a-f0-9]{12}$/
export const CLIENT_DIR = '/run/shopee-reader-client'
export const HOST = 'shopee-reader'
/** ADR-0149: Shopee is read from 01/12/2026; nothing earlier is ever asked for. */
export const READ_FROM = '2026-12-01'
export const MESSAGES: Record<string, string> = {
  not_configured: 'Team chưa có khóa Shopee.',
  invalid_data: 'Dữ liệu Shopee không hợp lệ.',
  revision: 'Khóa Shopee vừa thay đổi. Tải lại trang rồi thử lại.',
  permission: 'Shopee từ chối quyền đọc. Kiểm tra app Shopee và quyền của shop.',
  reauthorize: 'Uỷ quyền shop Shopee đã hết hạn. Leader bấm Uỷ quyền lại bằng tài khoản chính.',
  rate_limited: 'Shopee đang giới hạn số lần gọi. Thử lại sau ít phút.',
  upstream: 'Shopee đang lỗi. Thử lại sau ít phút.',
  unavailable: 'Bộ đọc Shopee tạm thời không hoạt động.',
  network: 'Chưa kết nối được bộ đọc Shopee.',
}

/** 409 with {"detail": message, "code": code}, like Google's ReaderError. */
export class ShopeeReaderError extends ApiError {
  declare code: string
  constructor(code: unknown) {
    const c = typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? code : 'network'
    super(409, { detail: MESSAGES[c], code: c }, c)
    this.name = 'ShopeeReaderError'
    this.code = c
  }
}

const MAX = 8 * 1024 * 1024
const REVISION = /^[a-f0-9]{64}$/

/** One request to shopee-reader over mutual TLS (no proxy, no redirects, 60 s). Tests stub t.rt.fetch. */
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
    throw new ShopeeReaderError('network')
  }
  if (response.status < 200 || response.status >= 300) {
    let body: any
    try { body = JSON.parse(response.body.subarray(0, 2048).toString('utf8')) } catch { body = {} }
    // The contract answers {error: code}; accept {code} too (the Google reader's shape).
    throw new ShopeeReaderError(isDict(body) ? (body.error ?? body.code ?? 'network') : 'network')
  }
  if (response.body.length > MAX) throw new ShopeeReaderError('invalid_data')
  let result: any
  try { result = JSON.parse(response.body.toString('utf8')) } catch { throw new ShopeeReaderError('network') }
  if (!isDict(result)) throw new ShopeeReaderError('invalid_data')
  return result
}

/** POST to the reader configuration API (port 8444; never logs the body). */
export async function configure(operation: string, body: Record<string, unknown>): Promise<Record<string, any>> {
  if (!['status', 'challenge', 'rotate', 'restore', 'remove'].includes(operation)) throw new ShopeeReaderError('invalid_data')
  return await _open(`https://${HOST}:8444/configuration/` + operation, pyDumps(body))
}

export const READS = ['status', 'auth-link', 'authorize', 'costs', 'orders']

/** GET a read command on port 8443. */
export async function read(source: string, operation: string, query: Record<string, unknown> = {}): Promise<Record<string, any>> {
  if (typeof source !== 'string' || !SOURCE.test(source) || !READS.includes(operation)) throw new ShopeeReaderError('invalid_data')
  const qs = Object.keys(query).length ? '?' + urlencode(query) : ''
  return await _open(`https://${HOST}:8443/v1/${source}/${operation}` + qs)
}

// ---------------------------------------------------------------- rows

export interface ShopeeConnection {
  uuid: string; team_uuid: string; source_id: string; source_revision: string; partner_id: string; environment: string; version: number; updated_at: string
}
export interface ShopeeShop {
  uuid: string; connection_id: string; shop_id: number; shop_name: string; region: string; state: string
  refresh_expires_at: string | null; authorized_at: string | null; available: boolean
}
export interface ShopeeSync {
  id: number; kind: string; slot: string | null; shop_id: string; date_from: string; date_to: string; state: string; error_code: string
  rows: number; started_at: string; finished_at: string
}

export async function connectionOfTeam(team: string, { configured = false, forUpdate = false } = {}): Promise<ShopeeConnection | null> {
  return (await currentDb().query<ShopeeConnection>(`SELECT * FROM crm_domain_shopeeconnection WHERE team_uuid = $1${configured ? " AND NOT (source_revision = '')" : ''}
    LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [team])).rows[0] ?? null
}

export async function getConnection(uuid: string): Promise<ShopeeConnection> {
  return (await currentDb().query<ShopeeConnection>('SELECT * FROM crm_domain_shopeeconnection WHERE uuid = $1', [uuid])).rows[0]
}

/** A reader time: unix seconds, or an ISO string; anything else is unknown (null). */
export function readerTime(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return new Date(Math.round(value) * 1000)
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const ms = Date.parse(value)
    return Number.isNaN(ms) ? null : new Date(ms)
  }
  return null
}

const SHOP_ID = /^\d{1,15}$/

/**
 * Mirror the reader's shop list into crm_domain_shopeeshop. `full`: the list is every shop of the source (status),
 * so shops missing from it become unavailable; an authorize answer only lists the shops just authorized.
 * Rows are never deleted (costs and orders keep their shop).
 */
export async function mirror_shops(connection: ShopeeConnection, rows: unknown, full: boolean): Promise<string[]> {
  if (!Array.isArray(rows)) return []
  const db = currentDb()
  const seen: string[] = []
  for (const row of rows) {
    if (!isDict(row) || !SHOP_ID.test(pyStr(row.shop_id ?? ''))) continue
    const shopId = pyStr(row.shop_id)
    if (seen.includes(shopId)) continue
    seen.push(shopId)
    const state = row.state === 'reauthorize' ? 'reauthorize' : 'ok'
    const name = pyHead(typeof row.shop_name === 'string' ? row.shop_name : '', 255)
    const region = pyHead(typeof row.region === 'string' ? row.region : '', 8)
    await db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, refresh_expires_at, authorized_at, available)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
      ON CONFLICT (connection_id, shop_id) DO UPDATE SET shop_name = CASE WHEN EXCLUDED.shop_name = '' THEN crm_domain_shopeeshop.shop_name ELSE EXCLUDED.shop_name END,
        region = CASE WHEN EXCLUDED.region = '' THEN crm_domain_shopeeshop.region ELSE EXCLUDED.region END, state = EXCLUDED.state,
        refresh_expires_at = COALESCE(EXCLUDED.refresh_expires_at, crm_domain_shopeeshop.refresh_expires_at),
        authorized_at = COALESCE(EXCLUDED.authorized_at, crm_domain_shopeeshop.authorized_at), available = true`,
    [randomUUID(), connection.uuid, shopId, name, region, state, readerTime(row.refresh_expires_at), readerTime(row.authorized_at)])
  }
  if (full) {
    await db.query('UPDATE crm_domain_shopeeshop SET available = false WHERE connection_id = $1 AND NOT (shop_id::text = ANY($2::text[]))', [connection.uuid, seen])
  }
  return seen
}

// ---------------------------------------------------------------- permissions and payloads

/** Leader of that Team or CEO may write; reading needs the Connections screen and the Team in scope. Fails closed. */
export async function scope(request: Ctx, team_value: unknown, write = false): Promise<string> {
  const { require_connections } = await import('./webcake_manage.js' as string)
  await require_connections(request.auth)
  const { allowed_team } = await import('./campaigns.js')
  const team: string = await allowed_team(request.auth, team_value)
  if (write && !(await can_configure(request.auth, team))) throw permissionDenied('Chỉ CEO hoặc Leader của Team được cấu hình Shopee.')
  return team
}

export async function can_configure(ctx: any, team: string): Promise<boolean> {
  const { _manager } = await import('./campaign_source.js')
  return Boolean(_manager(ctx, team))
}

/** Employees working in the Team now (ERP context: probation or official), as uuid -> reference. */
export async function team_people(ctx: any, team: string): Promise<Map<string, any>> {
  const { team_people: people } = await import('./manual_ad_cost.js')
  return people(ctx, team)
}

/** Names for holders, former employees of the Team included (a holder who left keeps a readable name). */
async function names(ctx: any, team: string): Promise<Map<string, any>> {
  const out = new Map<string, any>()
  for (const e of [...(ctx.former_employees ?? []), ...(ctx.employees ?? []), ...(ctx.performance_employees ?? [])]) {
    if (isDict(e) && pyStr(e.team_uuid ?? null) === team) out.set(String(e.uuid), e)
  }
  return out
}

const iso = (v: string | Date | null | undefined) => (v ? pyIsoUtc(v) : null)

/** Holder row valid on `day` (latest valid_from <= day); employee_uuid null = nobody. */
export async function owner_on(shop: string, day: string): Promise<{ uuid: string; employee_uuid: string | null; valid_from: string } | null> {
  return (await currentDb().query<{ uuid: string; employee_uuid: string | null; valid_from: string }>(`SELECT uuid, employee_uuid, valid_from FROM crm_domain_shopeeshopowner
    WHERE shop_id = $1 AND valid_from <= $2 ORDER BY valid_from DESC LIMIT 1`, [shop, day])).rows[0] ?? null
}

export async function shops_payload(ctx: any, team: string, connection: ShopeeConnection | null): Promise<any[]> {
  if (!connection) return []
  const db = currentDb()
  const people = await names(ctx, team)
  const today = localDate(now())
  const shops = (await db.query<ShopeeShop>('SELECT * FROM crm_domain_shopeeshop WHERE connection_id = $1 AND available ORDER BY shop_name, shop_id', [connection.uuid])).rows
  const out: any[] = []
  for (const s of shops) {
    const holder = await owner_on(s.uuid, today)
    let owner: any = null
    if (holder && holder.employee_uuid) {
      const p = people.get(String(holder.employee_uuid))
      owner = { uuid: String(holder.employee_uuid), name: p ? pyStr(p.name ?? '') : '', code: p ? pyStr(p.ads_code || p.code || '') : '', valid_from: String(holder.valid_from) }
    }
    const last = (await db.query<ShopeeSync>('SELECT * FROM crm_domain_shopeesync WHERE shop_id = $1 AND NOT (state = \'running\') ORDER BY finished_at DESC, id DESC LIMIT 1', [s.uuid])).rows[0]
    out.push({
      uuid: String(s.uuid), shop_id: Number(s.shop_id), shop_name: s.shop_name, region: s.region, state: s.state,
      refresh_expires_at: iso(s.refresh_expires_at), owner,
      last_sync: last ? { state: last.state, error_code: last.error_code || null, finished_at: iso(last.finished_at) } : null,
    })
  }
  return out
}

/** Last scheduled read of the Team's shops: when CRM last got Shopee data, and the last error. */
export async function sync_payload(connection: ShopeeConnection | null): Promise<any> {
  if (!connection) return null
  const base = `SELECT s.* FROM crm_domain_shopeesync s JOIN crm_domain_shopeeshop p ON p.uuid = s.shop_id
    WHERE p.connection_id = $1 AND s.kind = 'schedule' AND NOT (s.state = 'running')`
  const ok = (await currentDb().query<ShopeeSync>(`${base} AND s.state = 'ok' ORDER BY s.finished_at DESC LIMIT 1`, [connection.uuid])).rows[0]
  const last = (await currentDb().query<ShopeeSync>(`${base} ORDER BY s.finished_at DESC LIMIT 1`, [connection.uuid])).rows[0]
  const failed = last !== undefined && last.state === 'error'
  return { last_ok_at: ok ? iso(ok.finished_at) : null, last_error: failed ? last.error_code : null, last_error_at: failed ? iso(last.finished_at) : null }
}

async function employees_payload(ctx: any, team: string): Promise<any[]> {
  const people = await team_people(ctx, team)
  return [...people].map(([uuid, p]) => ({ uuid, name: pyStr(p.name ?? ''), code: pyStr(p.ads_code || p.code || '') }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const dataOf = (request: Ctx): Record<string, any> => (isDict(request.data) ? request.data : {})
const sameKeys = (data: Record<string, any>, keys: string[]) => {
  const have = Object.keys(data)
  return have.length === keys.length && keys.every(k => have.includes(k))
}
const isPyInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

async function saveConnection(connection: ShopeeConnection, isNew: boolean): Promise<void> {
  connection.updated_at = now() as any
  const values = [connection.uuid, connection.team_uuid, connection.source_id, connection.source_revision, connection.partner_id, connection.environment, connection.version, connection.updated_at]
  if (isNew) {
    await currentDb().query(`INSERT INTO crm_domain_shopeeconnection (uuid, team_uuid, source_id, source_revision, partner_id, environment, version, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, values)
  } else {
    await currentDb().query(`UPDATE crm_domain_shopeeconnection SET team_uuid = $2, source_id = $3, source_revision = $4, partner_id = $5, environment = $6,
      version = $7, updated_at = $8 WHERE uuid = $1`, values)
  }
}

/** Ask the reader which shops the source holds and mirror them; a refusal keeps the rows as they are. */
export async function refresh_shops(connection: ShopeeConnection): Promise<string> {
  try {
    const status = await read(connection.source_id, 'status', { revision: connection.source_revision })
    await atomic(() => mirror_shops(connection, status.shops, true))
    return ''
  } catch (e) {
    if (!(e instanceof ShopeeReaderError)) throw e
    return e.code
  }
}

const SHAPES: Record<string, string[]> = {
  challenge: ['team', 'action'], rotate: ['team', 'action', 'envelope', 'source'], restore: ['team', 'action'], remove: ['team', 'action'],
}
const LIMITS: Record<string, number> = { nonce: 64, key: 1024, iv: 24, ciphertext: 32000 }
const PARTNER = /^\d{1,20}$/

async function configuration_payload(request: Ctx, team: string, connection: ShopeeConnection | null, extra: Record<string, unknown> = {}) {
  const manager = await can_configure(request.auth, team)
  const configured = Boolean(connection && connection.source_revision)
  return {
    configured, can_configure: manager, ...extra,
    fingerprint: configured ? connection!.source_revision.slice(0, 8) : null,
    partner_id: configured ? connection!.partner_id || null : null,
    environment: configured ? connection!.environment || null : null,
    shops: configured ? await shops_payload(request.auth, team, connection) : [],
    sync: configured ? await sync_payload(connection) : null,
    employees: manager ? await employees_payload(request.auth, team) : [],
  }
}

export const ShopeeConfigurationView = defineView({
  async get(request: Ctx) {
    const team = await scope(request, request.query.team ?? null)
    const connection = await connectionOfTeam(team)
    const manager = await can_configure(request.auth, team)
    let previous: any = null
    if (connection && connection.source_revision && manager) {
      try {
        const state = await configure('status', { actor: request.auth['employee_uuid'], source: connection.source_id })
        const kept: any = isDict(state.previous) ? state.previous : {}
        if (pyTruthy(kept.configured) && REVISION.test(pyStr(kept.revision ?? ''))) {
          previous = {
            fingerprint: String(kept.revision).slice(0, 8), partner_id: PARTNER.test(pyStr(kept.partner_id ?? '')) ? pyStr(kept.partner_id) : null,
            saved_at: isPyInt(kept.saved_at) ? pyIsoUtc(new Date(kept.saved_at * 1000)) : null,
          }
        }
      } catch (e) {
        if (!(e instanceof ShopeeReaderError)) throw e
      }
    }
    return respond(200, await configuration_payload(request, team, connection, { can_restore: Boolean(previous), previous }), NO_STORE)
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
    let connection: ShopeeConnection | null = null
    let configured = false
    const early = await atomic(async () => {
      await writeLock()
      connection = await connectionOfTeam(team, { forUpdate: true })
      const current = connection ? connection.source_id : null
      let source: string, result: Record<string, any>, event: string
      if (action === 'challenge') {
        source = current || 'steam-' + randomBytes(6).toString('hex')
        return respond(200, { ...(await configure('challenge', { actor, source })), actor, source })
      }
      if (action === 'rotate') {
        source = data.source
        if (typeof source !== 'string' || !SOURCE.test(source) || (current && source !== current)
          || (!current && (await currentDb().query('SELECT 1 FROM crm_domain_shopeeconnection WHERE source_id = $1 LIMIT 1', [source])).rows.length > 0)) {
          throw validationError('Nguồn không hợp lệ.')
        }
        result = await configure('rotate', { actor, source, envelope: data.envelope })
        event = 'shopee_source_saved'
      } else {
        if (!connection || (!connection.source_revision && action !== 'remove')) throw validationError('Team chưa có khóa Shopee.')
        source = current!
        result = await configure(action, { actor, source })
        event = 'shopee_source_' + (action === 'restore' ? 'restored' : 'removed')
      }
      const before = connection ? { revision: connection.source_revision.slice(0, 8), partner_id: connection.partner_id, environment: connection.environment } : {}
      const isNew = connection === null
      const conn: ShopeeConnection = connection ?? {
        uuid: randomUUID(), team_uuid: team, source_id: source, source_revision: '', partner_id: '', environment: '', version: 1, updated_at: now() as any,
      }
      connection = conn
      configured = result.configured === true && REVISION.test(pyStr(result.revision ?? ''))
      conn.source_revision = configured ? result.revision : ''
      conn.partner_id = configured && PARTNER.test(pyStr(result.partner_id ?? '')) ? pyStr(result.partner_id) : ''
      conn.environment = configured && ['live', 'test'].includes(result.environment) ? result.environment : ''
      conn.version += 1
      await saveConnection(conn, isNew)
      if (!configured) await currentDb().query('UPDATE crm_domain_shopeeshop SET available = false WHERE connection_id = $1', [conn.uuid])
      await createAudit({ actor_uuid: actor, action: event, kind: 'shopee', object_uuid: conn.uuid, before,
        after: { revision: conn.source_revision.slice(0, 8), partner_id: conn.partner_id, environment: conn.environment } })
      return null
    })
    if (early) return early
    const conn = connection as unknown as ShopeeConnection
    // rotate keeps the shops' authorization (contract): list them again with the new key.
    if (configured) await refresh_shops(conn)
    return await configuration_payload(request, team, conn)
  },
})

/** Base of the address Shopee sends the Leader back to (the Connections page reads code and shop there). */
export function redirect_for(team: string): string {
  const base = setting('SHOPEE_REDIRECT_BASE', 'https://mrecom.vn').replace(/\/+$/, '')
  return `${base}/crm/webcake?tab=cpqc&source=shopee_ads&team=${team}`
}

export const ShopeeAuthLinkView = defineView({
  async get(request: Ctx) {
    const team = await scope(request, request.query.team ?? null, true)
    const connection = await connectionOfTeam(team, { configured: true })
    if (!connection) throw validationError('Team chưa có khóa Shopee.')
    const result = await read(connection.source_id, 'auth-link', { revision: connection.source_revision, redirect: redirect_for(team) })
    const url = pyStr(result.url ?? '')
    if (!/^https:\/\/[A-Za-z0-9.-]+\.shopeemobile\.com\//.test(url)) throw new ShopeeReaderError('invalid_data')
    return respond(200, { url }, NO_STORE)
  },
})

const CODE = /^[A-Za-z0-9_-]{1,256}$/

export const ShopeeAuthorizeView = defineView({
  async post(request: Ctx) {
    const data = dataOf(request)
    const by = sameKeys(data, ['team', 'code', 'shop_id']) ? 'shop_id' : sameKeys(data, ['team', 'code', 'main_account_id']) ? 'main_account_id' : null
    if (by === null) throw validationError('Dữ liệu không hợp lệ.')
    const team = await scope(request, data.team, true)
    const code = data.code, id = pyStr(data[by])
    if (typeof code !== 'string' || !CODE.test(code) || !(typeof data[by] === 'string' || isPyInt(data[by])) || !SHOP_ID.test(id)) {
      throw validationError('Mã uỷ quyền Shopee không hợp lệ.')
    }
    const connection = await connectionOfTeam(team, { configured: true })
    if (!connection) throw validationError('Team chưa có khóa Shopee.')
    const result = await read(connection.source_id, 'authorize', { revision: connection.source_revision, code, [by]: id })
    await atomic(async () => {
      const shops = await mirror_shops(connection, result.shops, false)
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'shopee_shops_authorized', kind: 'shopee', object_uuid: connection.uuid,
        before: {}, after: { [by]: id, shops } })
    })
    return { shops: await shops_payload(request.auth, team, connection) }
  },
})

async function shopOf(request: Ctx, uuid: string): Promise<{ shop: ShopeeShop; connection: ShopeeConnection; team: string }> {
  const shop = (await currentDb().query<ShopeeShop>('SELECT * FROM crm_domain_shopeeshop WHERE uuid = $1', [uuid])).rows[0]
  if (!shop) throw notFound('Không tìm thấy shop.')
  const connection = await getConnection(shop.connection_id)
  const team = await scope(request, String(connection.team_uuid), true)
  return { shop, connection, team }
}

async function setOwner(shop: string, employee: string | null, day: string, actor: string): Promise<void> {
  await currentDb().query(`INSERT INTO crm_domain_shopeeshopowner (uuid, shop_id, employee_uuid, valid_from, created_by, created_at)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (shop_id, valid_from) DO UPDATE SET employee_uuid = EXCLUDED.employee_uuid,
    created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`, [randomUUID(), shop, employee, day, actor, now()])
}

/**
 * Holder of a shop (ADR-0149 "Cách A"). A new holder applies from valid_from (default today); days before keep the
 * earlier holder. valid_from may go back to READ_FROM so a shop's first holder also takes the days already read.
 */
export const ShopeeShopOwnerView = defineView({
  async post(request: Ctx) {
    const data = dataOf(request)
    const keys = Object.keys(data)
    if (!keys.includes('employee') || !keys.every(k => ['employee', 'valid_from'].includes(k))) throw validationError('Dữ liệu không hợp lệ.')
    const { shop, connection, team } = await shopOf(request, request.params.uuid)
    const employee = pyStr(data.employee)
    const people = await team_people(request.auth, team)
    if (typeof data.employee !== 'string' || !people.has(employee)) throw validationError({ employee: 'Chọn nhân sự đang làm việc trong Team.' })
    const today = localDate(now())
    const day = data.valid_from === undefined || data.valid_from === null ? today : fromIsoDate(data.valid_from)
    if (day === null || day > today || day < READ_FROM) throw validationError({ valid_from: `Chọn ngày từ ${READ_FROM} đến hôm nay.` })
    await atomic(async () => {
      const before = await owner_on(shop.uuid, day)
      await setOwner(shop.uuid, employee, day, request.auth['employee_uuid'])
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'shopee_shop_owner.set', kind: 'shopee', object_uuid: shop.uuid,
        before: before ? { employee: before.employee_uuid, valid_from: String(before.valid_from) } : {}, after: { employee, valid_from: day, shop_id: Number(shop.shop_id) } })
    })
    return { shops: await shops_payload(request.auth, team, connection) }
  },

  async delete(request: Ctx) {
    const { shop, connection, team } = await shopOf(request, request.params.uuid)
    const today = localDate(now())
    await atomic(async () => {
      const before = await owner_on(shop.uuid, today)
      if (!before || !before.employee_uuid) throw validationError('Shop chưa có người giữ.')
      await setOwner(shop.uuid, null, today, request.auth['employee_uuid'])
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'shopee_shop_owner.removed', kind: 'shopee', object_uuid: shop.uuid,
        before: { employee: before.employee_uuid, valid_from: String(before.valid_from) }, after: { employee: null, valid_from: today, shop_id: Number(shop.shop_id) } })
    })
    return { shops: await shops_payload(request.auth, team, connection) }
  },
})

/** Which visible Teams have a Shopee source (for the Team list icons). */
export const ShopeeSourcesView = defineView({
  async get(request: Ctx) {
    const { require_connections } = await import('./webcake_manage.js' as string)
    await require_connections(request.auth)
    const teams = [...new Set(((request.auth.teams ?? []) as any[]).map(t => String(t.uuid)))]
    const rows = (await currentDb().query<ShopeeConnection & { n: number; stale: number }>(`SELECT c.*,
      (SELECT count(*)::int FROM crm_domain_shopeeshop s WHERE s.connection_id = c.uuid AND s.available) AS n,
      (SELECT count(*)::int FROM crm_domain_shopeeshop s WHERE s.connection_id = c.uuid AND s.available AND s.state = 'reauthorize') AS stale
      FROM crm_domain_shopeeconnection c WHERE c.team_uuid::text = ANY($1::text[]) AND NOT (c.source_revision = '') ORDER BY c.team_uuid`, [teams])).rows
    return respond(200, { teams: rows.map(c => ({ team: String(c.team_uuid), configured: true, shops: c.n, reauthorize: c.stale })) }, NO_STORE)
  },
})

export function register_shopee_urls(app: { mount(path: string, def: any): void }): void {
  app.mount('/api/v1/crm/shopee/configuration/', ShopeeConfigurationView)
  app.mount('/api/v1/crm/shopee/auth-link/', ShopeeAuthLinkView)
  app.mount('/api/v1/crm/shopee/authorize/', ShopeeAuthorizeView)
  app.mount('/api/v1/crm/shopee/shops/<uuid:uuid>/owner/', ShopeeShopOwnerView)
  app.mount('/api/v1/crm/shopee/sources/', ShopeeSourcesView)
}
