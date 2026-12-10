// Shopee Open Platform v2 read-only client for one Team source (ADR-0149, docs/architecture/shopee-reader-contract.md).
//
// The reader holds the app's partner_id/partner_key per Team source and the tokens of every authorized shop.
// It builds every request itself: fixed hosts, a fixed list of seven Shopee paths, nothing else. There is no
// Shopee write path in this file: a path outside PATHS is refused before anything leaves the machine.
import { createHmac } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import { date_in, dget, dumps, is_dict, is_int, loads, py_float, py_slice, py_str, token_hex, truthy, urlencode, urlsplit } from './py.js'

export const SOURCE_PATTERN = 'steam-[a-f0-9]{12}'
export const SHOP_ID = /^[1-9][0-9]{0,15}$/
export const HOSTS = { live: 'https://partner.shopeemobile.com', test: 'https://partner.test-stable.shopeemobile.com' } as const
export type Environment = keyof typeof HOSTS

/** The only Shopee paths this reader knows. Every one is a read, a token exchange or (auth_partner) a link. */
export const PATHS = {
  auth_partner: '/api/v2/shop/auth_partner', // only signed into a link for the browser, never sent from here
  token_get: '/api/v2/auth/token/get',
  token_refresh: '/api/v2/auth/access_token/get',
  shop_info: '/api/v2/shop/get_shop_info',
  ads_daily: '/api/v2/ads/get_all_cpc_ads_daily_performance',
  order_list: '/api/v2/order/get_order_list',
  order_detail: '/api/v2/order/get_order_detail',
} as const
export const ALLOWED_PATHS: ReadonlySet<string> = new Set(Object.values(PATHS))
/** Path -> the one method the reader may send it with. auth_partner is absent: it is never sent. */
export const SENDABLE: Readonly<Record<string, 'GET' | 'POST'>> = {
  [PATHS.token_get]: 'POST', [PATHS.token_refresh]: 'POST',
  [PATHS.shop_info]: 'GET', [PATHS.ads_daily]: 'GET', [PATHS.order_list]: 'GET', [PATHS.order_detail]: 'GET',
}

/** KEY_DIR is read once at start; tests may repoint it. */
export const config = {
  KEY_DIR: process.env.SHOPEE_KEY_DIR ?? '/run/shopee-keys',
  REDIRECT_PREFIX: process.env.SHOPEE_REDIRECT_PREFIX ?? 'https://mrecom.vn/',
  TIME_ZONE: process.env.SHOPEE_TIME_ZONE ?? 'Asia/Ho_Chi_Minh',
}

/** time.monotonic / time.time / sleep / now; replaced in tests only. */
export const clock = {
  monotonic: (): number => Number(process.hrtime.bigint()) / 1e9,
  time: (): number => Date.now() / 1000,
  sleep: (seconds: number): Promise<void> => new Promise(resolve => setTimeout(resolve, Math.max(0, seconds) * 1000)),
  now: (): Date => new Date(),
}

export const REFRESH_MARGIN = 600 // refresh when the access token has less than 10 minutes left
export const REFRESH_LIFETIME = 30 * 86400 // Shopee: a refresh token lives 30 days and is used once
export const MAX_COST_DAYS = 29 // from..to inclusive: at most 30 calendar days
export const MAX_ORDER_DAYS = 14 // from..to inclusive: at most 15 calendar days (Shopee's get_order_list window)
export const DETAIL_BATCH = 50
export const ORDER_PAGE = 100
export const MAX_ORDERS = 20000

// Shop region -> currency and time zone. Shopee's Ads report carries no currency. Re-check with the real app.
export const REGIONS: Record<string, { currency: string; zone: string }> = {
  PH: { currency: 'PHP', zone: 'Asia/Manila' }, VN: { currency: 'VND', zone: 'Asia/Ho_Chi_Minh' },
  MY: { currency: 'MYR', zone: 'Asia/Kuala_Lumpur' }, TH: { currency: 'THB', zone: 'Asia/Bangkok' },
  SG: { currency: 'SGD', zone: 'Asia/Singapore' }, ID: { currency: 'IDR', zone: 'Asia/Jakarta' },
  TW: { currency: 'TWD', zone: 'Asia/Taipei' },
}

export const MESSAGES: Record<string, string> = {
  invalid_data: 'Yêu cầu hoặc dữ liệu không hợp lệ.',
  not_configured: 'Team chưa có khóa app Shopee.',
  revision: 'Khóa vừa thay đổi. Tải lại rồi thử lại.',
  permission: 'App Shopee chưa có quyền với shop này, hoặc khóa app sai.',
  reauthorize: 'Uỷ quyền shop đã hết hoặc bị huỷ. Leader cần uỷ quyền lại.',
  rate_limited: 'Shopee đang giới hạn số lần gọi. Thử lại sau.',
  upstream: 'Shopee trả lỗi.',
  unavailable: 'Không kết nối được Shopee hoặc bộ đọc bận.',
}

export class ShopeeError extends Error {
  code: string
  retry_after: number
  constructor(code: string, retry_after = 0) {
    const known = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? code : 'unavailable'
    super(MESSAGES[known])
    this.name = 'ShopeeError'
    this.code = known
    this.retry_after = Number.isFinite(retry_after) && retry_after >= 0 ? retry_after : 0
  }
}

// ---------------- files ----------------

function unlink_missing_ok(path: string): void {
  try { unlinkSync(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

/** Temporary file (mode 600) then rename: a reader never sees half a secret. */
export function write_secret(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(dirname(path), '.rotation-' + token_hex(12))
  try {
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      fchmodSync(fd, 0o600)
      writeSync(fd, value, null, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, path)
  } finally {
    unlink_missing_ok(temporary)
  }
}

/** threading.Lock: `try_acquire` is acquire(blocking=False), `acquire` waits. */
export class Lock {
  private held = false
  private waiters: (() => void)[] = []
  try_acquire(): boolean {
    if (this.held) return false
    this.held = true
    return true
  }
  async acquire(): Promise<void> {
    if (this.try_acquire()) return
    await new Promise<void>(resolve => this.waiters.push(resolve))
  }
  release(): void {
    const next = this.waiters.shift()
    if (next) next()
    else this.held = false
  }
}

// ---- Stored source: {"partner_id": 123, "partner_key": "...", "environment": "live"|"test"} ----

export interface SourceRecord { partner_id: number; partner_key: string; environment: Environment }

export function check_source(source: unknown): string {
  if (typeof source !== 'string' || !new RegExp(`^(?:${SOURCE_PATTERN})$`).test(source)) throw new ShopeeError('invalid_data')
  return source
}
export function source_path(source: unknown): string { return join(config.KEY_DIR, check_source(source)) }
export function tokens_dir(source: unknown): string { return join(config.KEY_DIR, 'tokens', check_source(source)) }
export function token_path(source: unknown, shop: unknown): string {
  if (typeof shop !== 'string' || !SHOP_ID.test(shop)) throw new ShopeeError('invalid_data')
  return join(tokens_dir(source), shop + '.json')
}

const PARTNER_KEY = /^[A-Za-z0-9_-]{16,256}$/

/** Validate a stored or submitted record; returns the normalized record or raises invalid_data. */
export function parse_record(raw: unknown): SourceRecord {
  try {
    const record = typeof raw === 'string' ? loads(raw) : raw
    if (!is_dict(record)) throw new Error()
    const keys = Object.keys(record)
    if (keys.length !== 3 || !['partner_id', 'partner_key', 'environment'].every(k => keys.includes(k))) throw new Error()
    const { partner_id, partner_key, environment } = record
    if (typeof partner_id !== 'number' || !Number.isSafeInteger(partner_id) || partner_id <= 0) throw new Error()
    if (typeof partner_key !== 'string' || !PARTNER_KEY.test(partner_key)) throw new Error()
    if (environment !== 'live' && environment !== 'test') throw new Error()
    return { partner_id, partner_key, environment }
  } catch {
    throw new ShopeeError('invalid_data')
  }
}

export function canonical(record: unknown): string {
  return dumps(record, { sort_keys: true, separators: [',', ':'] })
}

export function read_record(source: string): SourceRecord | null {
  let raw: string
  try {
    raw = readFileSync(source_path(source), 'utf8')
  } catch (error) {
    if (error instanceof ShopeeError) throw error
    return null
  }
  try {
    return parse_record(raw)
  } catch {
    return null
  }
}

/** HMAC-SHA256 of the stored record with the server's own key (as the Google reader): identifies it, never reveals it. */
export function revision(record: SourceRecord | null): string {
  if (!record) return ''
  const key = readFileSync(process.env.SHOPEE_REVISION_KEY ?? '/run/tls/server.key')
  return createHmac('sha256', key).update(Buffer.from(canonical(record), 'utf8')).digest('hex')
}

// ---- Shop tokens: tokens/<source>/<shop_id>.json ----

export interface ShopToken {
  partner_id: number
  access_token: string
  refresh_token: string
  access_expires_at: number
  refresh_expires_at: number
  main_account_id?: number
  shop_name?: string
  region?: string
  authorized_at: number
  state?: 'reauthorize'
}

export function read_token(source: string, shop: string): ShopToken | null {
  let raw: string
  try {
    raw = readFileSync(token_path(source, shop), 'utf8')
  } catch (error) {
    if (error instanceof ShopeeError) throw error
    return null
  }
  try {
    const t = loads(raw)
    if (!is_dict(t) || typeof t.access_token !== 'string' || typeof t.refresh_token !== 'string') return null
    for (const k of ['partner_id', 'access_expires_at', 'refresh_expires_at', 'authorized_at']) if (typeof t[k] !== 'number') return null
    return t as unknown as ShopToken
  } catch {
    return null
  }
}

export function write_token(source: string, shop: string, token: ShopToken): void {
  write_secret(token_path(source, shop), dumps(token))
}

export function list_shops(source: string): string[] {
  let names: string[]
  try {
    names = readdirSync(tokens_dir(source))
  } catch (error) {
    if (error instanceof ShopeeError) throw error
    return []
  }
  return names.filter(n => /^[1-9][0-9]{0,15}\.json$/.test(n)).map(n => n.slice(0, -5)).sort((a, b) => Number(a) - Number(b))
}

export function shop_state(record: SourceRecord | null, token: ShopToken): 'ok' | 'reauthorize' {
  if (token.state === 'reauthorize' || !token.refresh_token) return 'reauthorize'
  if (token.refresh_expires_at <= clock.time()) return 'reauthorize'
  if (record && token.partner_id !== record.partner_id) return 'reauthorize' // tokens of another app
  return 'ok'
}

export function shop_view(record: SourceRecord | null, shop: string, token: ShopToken) {
  return {
    shop_id: shop, shop_name: token.shop_name ?? '', region: token.region ?? '', state: shop_state(record, token),
    refresh_expires_at: token.refresh_expires_at, authorized_at: token.authorized_at,
  }
}

/** Every shop of the source with a readable token file, as `status` lists it. */
export function shop_views(record: SourceRecord | null, source: string) {
  const out: ReturnType<typeof shop_view>[] = []
  for (const shop of list_shops(source)) {
    const token = read_token(source, shop)
    if (token) out.push(shop_view(record, shop, token))
  }
  return out
}

/** One lock per (source, shop): a single-use refresh token is never sent twice. */
export const SHOP_LOCKS = new Map<string, Lock>()
export function shop_lock(source: string, shop: string): Lock {
  const name = source + '/' + shop
  let lock = SHOP_LOCKS.get(name)
  if (!lock) { lock = new Lock(); SHOP_LOCKS.set(name, lock) }
  return lock
}

// ---- Signing ----

export function hmac_hex(partner_key: string, base: string): string {
  return createHmac('sha256', Buffer.from(partner_key, 'utf8')).update(Buffer.from(base, 'utf8')).digest('hex')
}
/** Partner level: HMAC_SHA256(partner_key, partner_id + path + timestamp). */
export function partner_base(partner_id: number, path: string, timestamp: number): string {
  return `${partner_id}${path}${timestamp}`
}
/** Shop level: HMAC_SHA256(partner_key, partner_id + path + timestamp + access_token + shop_id). */
export function shop_base(partner_id: number, path: string, timestamp: number, access_token: string, shop_id: string): string {
  return `${partner_id}${path}${timestamp}${access_token}${shop_id}`
}

function check_path(path: string): void {
  if (!ALLOWED_PATHS.has(path)) throw new ShopeeError('invalid_data')
}

/** The signed URL of one allowed path. Query values are validated by the callers. */
export function signed_url(record: SourceRecord, path: string, timestamp: number, shop: { access_token: string; shop_id: string } | null, params: Record<string, unknown> = {}): string {
  check_path(path)
  const base = shop ? shop_base(record.partner_id, path, timestamp, shop.access_token, shop.shop_id) : partner_base(record.partner_id, path, timestamp)
  const common: Record<string, unknown> = { partner_id: record.partner_id, timestamp, sign: hmac_hex(record.partner_key, base) }
  if (shop) { common.access_token = shop.access_token; common.shop_id = shop.shop_id }
  return HOSTS[record.environment] + path + '?' + urlencode({ ...common, ...params })
}

// ---- Redirect for auth-link ----

/** The redirect must start with the configured prefix (https, ends with '/'), no user info, no control characters. */
export function check_redirect(redirect: unknown, prefix = config.REDIRECT_PREFIX): string {
  if (!/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/$/.test(prefix) && !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/[\x21-\x7e]*\/$/.test(prefix)) throw new ShopeeError('invalid_data')
  if (typeof redirect !== 'string' || redirect.length > 1024 || /[^\x21-\x7e]|\\/.test(redirect)) throw new ShopeeError('invalid_data')
  if (!redirect.startsWith(prefix)) throw new ShopeeError('invalid_data')
  let url
  try { url = urlsplit(redirect) } catch { throw new ShopeeError('invalid_data') }
  if (url.scheme !== 'https' || url.netloc.includes('@') || url.fragment || url.path.split('/').includes('..')) throw new ShopeeError('invalid_data')
  return redirect
}

// ---- HTTP transport (no proxy, no redirect, verified TLS, fixed hosts and paths) ----

export type Headers = Record<string, string>
export type TransportResult = [number, Headers, Buffer]
export type Transport = (method: string, url: string, headers: Headers, body: Buffer | null, timeout: number) => Promise<TransportResult>

/** Refuses anything but one of SENDABLE with its own method on one of the two Shopee hosts. */
export function check_request(method: string, url: string): void {
  if (/[^\x21-\x7e]/.test(url)) throw new ShopeeError('invalid_data')
  const host = Object.values(HOSTS).find(h => url.startsWith(h + '/'))
  if (!host) throw new ShopeeError('invalid_data')
  const rest = url.slice(host.length)
  const q = rest.indexOf('?')
  if (q < 0 || rest.includes('#')) throw new ShopeeError('invalid_data')
  const path = rest.slice(0, q)
  if (!Object.prototype.hasOwnProperty.call(SENDABLE, path) || SENDABLE[path] !== method) throw new ShopeeError('invalid_data')
}

export async function https_transport(method: string, url: string, headers: Headers, body: Buffer | null, timeout: number): Promise<TransportResult> {
  check_request(method, url)
  return new Promise<TransportResult>((resolve, reject) => {
    let settled = false
    const fail = () => { if (!settled) { settled = true; reject(new ShopeeError('unavailable')) } }
    let req
    try {
      req = httpsRequest(url, {
        method, agent: false, timeout: timeout * 1000,
        headers: { ...headers, ...(body !== null ? { 'Content-Length': String(body.length) } : {}) },
      }, response => {
        const status = response.statusCode ?? 0
        const limit = status >= 200 && status < 300 ? 8_000_001 : 65536
        const chunks: Buffer[] = []
        let size = 0
        const done = () => {
          if (settled) return
          settled = true
          const out: Headers = {}
          for (let i = 0; i < response.rawHeaders.length; i += 2) if (!(response.rawHeaders[i] in out)) out[response.rawHeaders[i]] = response.rawHeaders[i + 1]
          resolve([status, out, Buffer.concat(chunks).subarray(0, limit)])
          response.destroy()
        }
        response.on('data', (chunk: Buffer) => { chunks.push(chunk); size += chunk.length; if (size >= limit) done() })
        response.on('end', done)
        response.on('error', fail)
        response.on('aborted', fail)
      })
    } catch (error) {
      reject(error)
      return
    }
    req.on('timeout', () => req.destroy(new Error('timed out')))
    req.on('error', fail)
    req.end(body ?? undefined)
  })
}

// ---- Errors from Shopee ----

/** 'ok', 'token_expired' (refresh then retry once) or a public error code. */
export function classify(status: number, data: unknown): string {
  const error = is_dict(data) ? py_str(dget(data, 'error', '') ?? '') : ''
  const message = is_dict(data) ? py_str(dget(data, 'message', '') ?? '') : ''
  if (status === 200 && !error) return 'ok'
  const blob = (error + ' ' + message).toLowerCase()
  if (status === 429 || blob.includes('too_many') || blob.includes('too many') || blob.includes('rate limit')) return 'rate_limited'
  if (status >= 500) return 'unavailable'
  // Shopee spells it "invalid_acceess_token" in places; match both and the expiry wording.
  if (blob.includes('access_token') || blob.includes('acceess_token') || (blob.includes('token') && blob.includes('expire'))) return 'token_expired'
  if (blob.includes('error_sign') || blob.includes('error_permission') || blob.includes('error_auth') || status === 401 || status === 403) return 'permission'
  return 'upstream'
}

/** Refresh failures that will not heal by waiting: the shop must be authorized again. */
export function refresh_is_permanent(status: number, data: unknown): boolean {
  const code = classify(status, data)
  if (code === 'rate_limited' || code === 'unavailable') return false
  const error = is_dict(data) ? py_str(dget(data, 'error', '') ?? '').toLowerCase() : ''
  if (error.includes('error_sign')) return false // our partner_key is wrong: fix the key, not the shop
  return status !== 200 || truthy(error)
}

function retry_after(headers: Headers): number {
  const raw = Object.entries(headers).find(([k]) => k.toLowerCase() === 'retry-after')?.[1]
  try {
    const v = py_float(raw ?? '')
    if (Number.isFinite(v) && v >= 0 && v <= 60) return v
  } catch { /* not a number */ }
  return 1
}

// ---- Dates ----

/** ISO 'YYYY-MM-DD' -> Shopee Ads 'DD-MM-YYYY'. */
export function ads_date(iso: string): string { return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` }
/** Shopee Ads 'DD-MM-YYYY' -> ISO, or null. */
export function iso_from_ads(value: unknown): string | null {
  const m = typeof value === 'string' ? /^([0-9]{2})-([0-9]{2})-([0-9]{4})$/.exec(value) : null
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}
function zone_offset(zone: string, epoch: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(epoch * 1000))
  const g = (t: string) => Number(parts.find(p => p.type === t)!.value)
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) / 1000 - epoch
}
/** Unix seconds of 00:00 of an ISO date in a time zone. */
export function midnight(iso: string, zone: string): number {
  const naive = Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 1000
  return naive - zone_offset(zone, naive - zone_offset(zone, naive))
}
export function zone_of(region: string | undefined): string { return (region && REGIONS[region]?.zone) || config.TIME_ZONE }
export function today_in(zone: string): string { return date_in(zone, clock.now()) }

function count(value: unknown): number {
  if (is_int(value) && typeof value === 'number' && value >= 0) return value
  if (typeof value === 'string' && /^[0-9]{1,15}$/.test(value)) return Number(value)
  throw new ShopeeError('upstream')
}
function amount(value: unknown): number {
  let v: number
  try { v = py_float(value) } catch { throw new ShopeeError('upstream') }
  if (!Number.isFinite(v) || v < 0 || typeof value === 'boolean') throw new ShopeeError('upstream')
  return v
}
function text(value: unknown, limit = 255): string { return typeof value === 'string' ? py_slice(value, 0, limit) : '' }

// ---- Client ----

export class ShopeeClient {
  operations = 0
  constructor(readonly record: SourceRecord, readonly source: string, readonly deadline: number, readonly transport: Transport = https_transport) {}

  _remaining(): number {
    const left = this.deadline - clock.monotonic()
    if (left <= 1) throw new ShopeeError('unavailable')
    return Math.min(left, 30)
  }

  /** Send one allowed path. Returns [status, json, headers]. */
  async send(method: 'GET' | 'POST', path: string, shop: { access_token: string; shop_id: string } | null, params: Record<string, unknown>, body: Record<string, unknown> | null = null): Promise<[number, any, Headers]> {
    check_path(path)
    if (SENDABLE[path] !== method) throw new ShopeeError('invalid_data')
    const url = signed_url(this.record, path, Math.trunc(clock.time()), shop, params)
    check_request(method, url)
    this.operations += 1
    const headers: Headers = body !== null ? { 'Content-Type': 'application/json' } : { Accept: 'application/json' }
    const [status, response_headers, raw] = await this.transport(method, url, headers, body !== null ? Buffer.from(dumps(body)) : null, this._remaining())
    let data: any
    try { data = raw.length ? loads(raw) : {} } catch { data = {} }
    return [status, data, response_headers]
  }

  // ---- authorization ----

  auth_link(redirect: unknown): string {
    return signed_url(this.record, PATHS.auth_partner, Math.trunc(clock.time()), null, { redirect: check_redirect(redirect) })
  }

  /** Exchange the one-time code; store tokens for the shop, or for every shop of the main account. */
  async authorize(code: string, target: { shop_id?: string; main_account_id?: string }) {
    const body: Record<string, unknown> = { code, partner_id: this.record.partner_id }
    if (target.shop_id) body.shop_id = Number(target.shop_id)
    else body.main_account_id = Number(target.main_account_id)
    const [status, data, headers] = await this.send('POST', PATHS.token_get, null, {}, body)
    const kind = classify(status, data)
    if (kind === 'rate_limited') throw new ShopeeError(kind, retry_after(headers))
    if (kind !== 'ok') throw new ShopeeError(kind === 'token_expired' ? 'permission' : kind)
    const access = dget(data, 'access_token'), refresh = dget(data, 'refresh_token'), expires = dget(data, 'expire_in')
    if (typeof access !== 'string' || !access || typeof refresh !== 'string' || !refresh || !is_int(expires)) throw new ShopeeError('upstream')
    let shops: string[]
    if (target.shop_id) shops = [target.shop_id]
    else {
      const list = dget(data, 'shop_id_list', [])
      if (!Array.isArray(list) || list.length > 500) throw new ShopeeError('upstream')
      shops = list.map(s => py_str(s))
      if (shops.some(s => !SHOP_ID.test(s))) throw new ShopeeError('upstream')
      shops = [...new Set(shops)]
    }
    const now = Math.trunc(clock.time())
    for (const shop of shops) {
      await this.with_shop_lock(shop, async () => {
        const previous = read_token(this.source, shop)
        write_token(this.source, shop, {
          partner_id: this.record.partner_id, access_token: access, refresh_token: refresh,
          access_expires_at: now + Number(expires), refresh_expires_at: now + REFRESH_LIFETIME,
          ...(target.main_account_id ? { main_account_id: Number(target.main_account_id) } : {}),
          ...(previous?.shop_name ? { shop_name: previous.shop_name } : {}), ...(previous?.region ? { region: previous.region } : {}),
          authorized_at: now,
        })
      })
    }
    for (const shop of shops) {
      try {
        await this.shop_info(shop)
      } catch (error) {
        if (!(error instanceof ShopeeError)) throw error // tokens are kept; the name is read again later
      }
    }
    return shop_views(this.record, this.source).filter(v => shops.includes(v.shop_id))
  }

  async with_shop_lock<T>(shop: string, run: () => Promise<T>): Promise<T> {
    const lock = shop_lock(this.source, shop)
    await lock.acquire()
    try { return await run() } finally { lock.release() }
  }

  /**
   * A usable access token for the shop. Under the shop lock: re-read the file, refresh only if less than
   * 10 minutes are left (or `stale` is the token Shopee just refused and nobody refreshed it since).
   */
  async access_token(shop: string, stale: string | null = null): Promise<string> {
    return this.with_shop_lock(shop, async () => {
      const token = read_token(this.source, shop)
      if (!token) throw new ShopeeError('permission') // not an authorized shop of this Team
      if (shop_state(this.record, token) === 'reauthorize') throw new ShopeeError('reauthorize')
      if (stale === null && token.access_expires_at - clock.time() >= REFRESH_MARGIN) return token.access_token
      if (stale !== null && token.access_token !== stale) return token.access_token // another turn refreshed it already
      const [status, data, headers] = await this.send('POST', PATHS.token_refresh, null, {},
        { refresh_token: token.refresh_token, partner_id: this.record.partner_id, shop_id: Number(shop) })
      const kind = classify(status, data)
      const access = dget(data, 'access_token'), refresh = dget(data, 'refresh_token'), expires = dget(data, 'expire_in')
      if (kind === 'ok' && typeof access === 'string' && access && typeof refresh === 'string' && refresh && is_int(expires)) {
        const now = Math.trunc(clock.time())
        write_token(this.source, shop, { ...token, access_token: access, refresh_token: refresh, access_expires_at: now + Number(expires), refresh_expires_at: now + REFRESH_LIFETIME })
        return access
      }
      if (kind === 'ok') throw new ShopeeError('upstream')
      if (refresh_is_permanent(status, data)) {
        write_token(this.source, shop, { ...token, access_token: '', refresh_token: '', access_expires_at: 0, state: 'reauthorize' })
        throw new ShopeeError('reauthorize')
      }
      throw new ShopeeError(kind === 'token_expired' ? 'permission' : kind, kind === 'rate_limited' ? retry_after(headers) : 0)
    })
  }

  /** One shop-level GET; on a refused token, refresh once and retry once. Returns `response`. */
  async shop_get(shop: string, path: string, params: Record<string, unknown>): Promise<any> {
    let token = await this.access_token(shop)
    for (let attempt = 0; attempt < 2; attempt++) {
      const [status, data, headers] = await this.send('GET', path, { access_token: token, shop_id: shop }, params)
      const kind = classify(status, data)
      if (kind === 'ok') return dget(data, 'response', null)
      if (kind === 'token_expired' && attempt === 0) {
        token = await this.access_token(shop, token)
        continue
      }
      if (kind === 'token_expired') throw new ShopeeError('reauthorize')
      throw new ShopeeError(kind, kind === 'rate_limited' ? retry_after(headers) : 0)
    }
    throw new ShopeeError('unavailable')
  }

  /** get_shop_info: name and region only, saved beside the tokens. */
  async shop_info(shop: string): Promise<{ shop_name: string; region: string }> {
    const [status, data, headers] = await this.send('GET', PATHS.shop_info, { access_token: await this.access_token(shop), shop_id: shop }, {})
    const kind = classify(status, data)
    if (kind !== 'ok') throw new ShopeeError(kind === 'token_expired' ? 'reauthorize' : kind, kind === 'rate_limited' ? retry_after(headers) : 0)
    // get_shop_info answers at the top level (not under `response`).
    const info = is_dict(dget(data, 'response', null)) ? data.response : data
    const shop_name = text(dget(info, 'shop_name', ''), 200), region = text(dget(info, 'region', ''), 8).toUpperCase()
    await this.with_shop_lock(shop, async () => {
      const token = read_token(this.source, shop)
      if (token) write_token(this.source, shop, { ...token, shop_name, region })
    })
    return { shop_name, region }
  }

  // ---- reads ----

  /** Daily CPC Ads performance of the whole shop. start/end are ISO dates. */
  async costs(shop: string, start: string, end: string) {
    const token = read_token(this.source, shop)
    if (!token) throw new ShopeeError('permission')
    const response = await this.shop_get(shop, PATHS.ads_daily, { start_date: ads_date(start), end_date: ads_date(end) })
    const rows = Array.isArray(response) ? response : []
    if (rows.length > 400) throw new ShopeeError('upstream')
    const data = rows.map(row => {
      if (!is_dict(row)) throw new ShopeeError('upstream')
      const date = iso_from_ads(dget(row, 'date'))
      if (!date || date < start || date > end) throw new ShopeeError('upstream')
      return {
        date, expense: amount(dget(row, 'expense', 0)), impression: count(dget(row, 'impression', 0)),
        clicks: count(dget(row, 'clicks', 0)), direct_order: count(dget(row, 'direct_order', 0)), direct_gmv: amount(dget(row, 'direct_gmv', 0)),
      }
    })
    const region = read_token(this.source, shop)?.region ?? token.region ?? ''
    return { shop_id: shop, currency: REGIONS[region]?.currency ?? '', data }
  }

  /** Every order created in [start 00:00, end+1 00:00) shop time: list pages, then details in batches of 50. */
  async orders(shop: string, start: string, end: string) {
    const token = read_token(this.source, shop)
    if (!token) throw new ShopeeError('permission')
    const zone = zone_of(token.region)
    const time_from = midnight(start, zone)
    const next = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1, Number(end.slice(8, 10)) + 1)).toISOString().slice(0, 10)
    const time_to = midnight(next, zone) - 1
    const numbers: string[] = []
    const seen = new Set<string>()
    let cursor = ''
    for (let page = 0; ; page++) {
      if (page >= 400) throw new ShopeeError('upstream')
      const response = await this.shop_get(shop, PATHS.order_list, {
        time_range_field: 'create_time', time_from, time_to, page_size: ORDER_PAGE, cursor,
      })
      if (!is_dict(response)) throw new ShopeeError('upstream')
      const list = dget(response, 'order_list', [])
      if (!Array.isArray(list)) throw new ShopeeError('upstream')
      for (const item of list) {
        const sn = is_dict(item) ? dget(item, 'order_sn') : null
        if (typeof sn !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(sn)) throw new ShopeeError('upstream')
        if (!seen.has(sn)) { seen.add(sn); numbers.push(sn) }
      }
      if (numbers.length > MAX_ORDERS) throw new ShopeeError('upstream')
      if (dget(response, 'more', false) !== true) break
      const following = dget(response, 'next_cursor', '')
      if (typeof following !== 'string' || !following || following === cursor || following.length > 256) throw new ShopeeError('upstream')
      cursor = following
    }
    const data: { order_sn: string; create_time: number; update_time: number; order_status: string; total_amount: number; currency: string }[] = []
    for (let i = 0; i < numbers.length; i += DETAIL_BATCH) {
      const batch = numbers.slice(i, i + DETAIL_BATCH)
      // Only total_amount is asked for beyond the base fields: no buyer, recipient or address fields.
      const response = await this.shop_get(shop, PATHS.order_detail, { order_sn_list: batch.join(','), response_optional_fields: 'total_amount' })
      const list = is_dict(response) ? dget(response, 'order_list', []) : null
      if (!Array.isArray(list)) throw new ShopeeError('upstream')
      for (const order of list) {
        if (!is_dict(order)) throw new ShopeeError('upstream')
        const sn = dget(order, 'order_sn')
        if (typeof sn !== 'string' || !batch.includes(sn)) throw new ShopeeError('upstream')
        const create_time = count(dget(order, 'create_time')), update_time = count(dget(order, 'update_time', 0))
        const status = dget(order, 'order_status')
        if (typeof status !== 'string' || !/^[A-Z_]{1,40}$/.test(status)) throw new ShopeeError('upstream')
        // Field by field: whatever else Shopee sends (buyer name, phone, address) is never copied.
        data.push({ order_sn: sn, create_time, update_time, order_status: status, total_amount: amount(dget(order, 'total_amount', 0)), currency: text(dget(order, 'currency', ''), 8) })
      }
    }
    return { shop_id: shop, data }
  }
}
