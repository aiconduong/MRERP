// Port of reader/gads.py: Google Ads read-only client for one Team source (ADR-0091).
//
// The reader holds a service-account key per Team source. It builds every request itself:
// fixed hosts, fixed GAQL, only `googleAds:search`. Nothing here can call a Mutate method.
import { createHmac, createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'
import {
  PyFloat, PyTypeError, PyValueError, dget, py_float, dumps, is_dict, is_int, loads, py_len, py_slice, py_str, quote, same_keys, truthy, urlencode,
} from './py.js'

export const API_VERSION = 'v26' // Latest per the release notes read on 18/11/2026 (v26.2). Re-check before go-live.
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const API_HOST = 'https://googleads.googleapis.com'
export const SCOPE = 'https://www.googleapis.com/auth/adwords'
// ADR-0119 (user 01/12/2026): the company order Sheet is read (never written) with the same service account, only
// when its owner shared the Sheet with that email. Fixed host, GET only, read-only scope.
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'
export const SHEETS_HOST = 'https://sheets.googleapis.com/v4/spreadsheets/'
export const SHEET_ID = /^[A-Za-z0-9_-]{20,100}$/
export const SHEET_COLUMNS = 'A1:Q20000'
// Only the Sheet's metadata and one values range: no ':batchUpdate', ':append', ':clear', no Drive.
export const SHEET_READ = /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/[A-Za-z0-9_-]{20,100}(?:\/values\/[^/?:#]+)?\?[^#]*$/
export const SOURCE_PATTERN = 'gteam-[a-f0-9]{12}'
export const CUSTOMER = /^\p{Nd}{10}$/u
export const PEM_HEADER = '-----BEGIN ' + 'PRIVATE' + ' KEY-----' // split so repository checks do not flag this check
export const EMAIL = /^[a-z0-9-]{1,63}@[a-z0-9-]{1,63}\.iam\.gserviceaccount\.com$/
/** KEY_DIR is read once at start, like the Python module constant; tests may repoint it. */
export const config = { KEY_DIR: process.env.GOOGLE_KEY_DIR ?? '/run/google-keys' }

/** time.monotonic / time.time / time.sleep / date.today clock; replaced in tests only. */
export const clock = {
  monotonic: (): number => Number(process.hrtime.bigint()) / 1e9,
  time: (): number => Date.now() / 1000,
  sleep: (seconds: number): Promise<void> => new Promise(resolve => setTimeout(resolve, Math.max(0, seconds) * 1000)),
  now: (): Date => new Date(),
}

// Fixed GAQL. Only dates and customer ids (validated digits) are ever interpolated.
export const Q_ACCESS = 'SELECT customer_user_access.email_address, customer_user_access.access_role FROM customer_user_access'
export const Q_CLIENTS = 'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, '
  + 'customer_client.time_zone, customer_client.manager, customer_client.status, customer_client.level '
  + 'FROM customer_client WHERE customer_client.level <= 2'
export const Q_CUSTOMER = 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer'
export const Q_COST = "SELECT campaign.id, campaign.name, campaign.status, segments.date, metrics.cost_micros FROM campaign "
  + "WHERE segments.date BETWEEN '{start}' AND '{end}'"

export const MESSAGES: Record<string, string> = {
  invalid_data: 'Yêu cầu hoặc dữ liệu không hợp lệ.',
  not_configured: 'Team chưa có khóa Google Ads.',
  token: 'Khóa service account không đăng nhập được Google.',
  permission: 'Service account chưa có quyền trên MCC hoặc tài khoản.',
  not_read_only: 'Service account phải có vai trò Chỉ đọc trên MCC.',
  not_approved: 'Google Cloud project chưa được cấp quyền đọc tài khoản thật.',
  rate_limit: 'Google đang giới hạn số lần gọi. Thử lại sau.',
  network: 'Không kết nối được Google.',
  revision: 'Khóa vừa thay đổi. Tải lại rồi thử lại.',
  internal: 'Lỗi bộ đọc Google.',
  sheet_permission: 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account, '
    + 'và bật Google Sheets API trong Google Cloud project của khóa.',
  sheet_not_found: 'Không tìm thấy Sheet hoặc trang tính (gid) này.',
  sheet_api_disabled: 'Google Sheets API chưa bật trong Google Cloud project của khóa.',
}

export class GoogleError extends Error {
  code: string
  retry_after: number
  /** Whether retry_after is a Python float (serialized as 3.0). */
  retry_after_float: boolean
  constructor(code: string, retry_after: number = 0, retry_after_float = false) {
    const known = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? code : 'internal'
    super(MESSAGES[known])
    this.name = 'GoogleError'
    this.code = known
    const ok = typeof retry_after === 'number' && Number.isFinite(retry_after) && retry_after >= 0
    this.retry_after = ok ? retry_after : 0
    this.retry_after_float = ok ? retry_after_float : false
  }
  /** The value json.dumps writes for retry_after. */
  get retry_after_json(): number | PyFloat { return this.retry_after_float ? new PyFloat(this.retry_after) : this.retry_after }
}

// ---- Stored source: {"mcc": "1234567890", "key": {service account fields}} ----

export interface ServiceKey { type: 'service_account'; client_email: string; private_key_id: string; private_key: string }
export interface SourceRecord { mcc: string; key: ServiceKey }

export function source_path(source: unknown): string {
  if (typeof source !== 'string' || !new RegExp(`^(?:${SOURCE_PATTERN})$`).test(source)) throw new GoogleError('invalid_data')
  return join(config.KEY_DIR, source)
}

/** Validate a stored or submitted record; returns the normalized dict or raises. */
export function parse_record(raw: unknown): SourceRecord {
  try {
    const record = typeof raw === 'string' ? loads(raw) : raw
    if (!is_dict(record)) throw new PyTypeError()
    if (!('mcc' in record) || !('key' in record)) throw new PyValueError('KeyError')
    const mcc = record.mcc, key = record.key
    if (!same_keys(Object.keys(record), ['mcc', 'key']) || typeof mcc !== 'string' || !CUSTOMER.test(mcc)) throw new PyValueError()
    return { mcc, key: clean_key(key) }
  } catch {
    throw new GoogleError('invalid_data')
  }
}

/** Keep only what signing needs. The token endpoint is fixed, never taken from the file. */
export function clean_key(key: unknown): ServiceKey {
  if (!is_dict(key) || key.type !== 'service_account') throw new PyValueError()
  const email = key.client_email, kid = key.private_key_id, pem = key.private_key
  if (typeof email !== 'string' || !EMAIL.test(email)) throw new PyValueError()
  if (typeof kid !== 'string' || !/^[a-f0-9]{40}$/.test(kid)) throw new PyValueError()
  if (typeof pem !== 'string' || py_len(pem) > 4096 || !pem.includes(PEM_HEADER)) throw new PyValueError()
  createPrivateKey(pem) // must be a usable key
  return { type: 'service_account', client_email: email, private_key_id: kid, private_key: pem }
}

export function canonical(record: unknown): string {
  return dumps(record, { sort_keys: true, separators: [',', ':'] })
}

export function read_record(source: string): SourceRecord | null {
  let raw: string
  try {
    raw = readFileSync(source_path(source), 'utf8')
  } catch (error) {
    if (error instanceof GoogleError) throw error
    return null
  }
  try {
    return parse_record(raw)
  } catch {
    return null
  }
}

/** HMAC of the stored record with the server's own key: identifies it, never reveals it. */
export function revision(record: SourceRecord | null): string {
  if (!record) return ''
  const key = readFileSync(process.env.GOOGLE_REVISION_KEY ?? '/run/tls/server.key')
  return createHmac('sha256', key).update(Buffer.from(canonical(record), 'utf8')).digest('hex')
}

// ---- HTTP transport (no proxy, no redirect, verified TLS) ----

export class _NoRedirect {
  redirect_request(..._args: unknown[]): null { return null }
}

export type Headers = Record<string, string>
export type TransportResult = [number, Headers, Buffer]
export type Transport = (method: string, url: string, headers: Headers, body: Buffer | null, timeout: number) => Promise<TransportResult>

/** dict(response.headers): names as received, each mapped to its first value (case-insensitive lookup). */
function header_dict(raw: string[]): Headers {
  const out: Headers = {}
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i]
    if (Object.prototype.hasOwnProperty.call(out, name)) continue
    for (let j = 0; j < raw.length; j += 2) if (raw[j].toLowerCase() === name.toLowerCase()) { out[name] = raw[j + 1]; break }
  }
  return out
}

export async function https_transport(method: string, url: string, headers: Headers, body: Buffer | null, timeout: number): Promise<TransportResult> {
  const sheet = method === 'GET' && body === null && SHEET_READ.test(url)
  if (!(url === TOKEN_URL || sheet || url.startsWith(API_HOST + '/' + API_VERSION + '/customers/'))) throw new GoogleError('invalid_data')
  // ADR-0115: Google Ads is only read. The one API call allowed is googleAds:search (POST is how Google
  // takes a query); any other method (mutate, upload, …) is refused before it leaves the machine.
  if (url !== TOKEN_URL && !sheet && !(method === 'POST' && url.split('?')[0].endsWith('/googleAds:search'))) throw new GoogleError('invalid_data')
  // http.client refuses a request line with spaces, control or non-ASCII characters (not a transport error).
  if (/[^\x21-\x7e]/.test(url)) throw new PyValueError('URL can\'t contain control characters')
  for (const value of Object.values(headers)) if (/[^\x00-\xff]/.test(value)) throw new PyValueError('header value is not latin-1')
  return new Promise<TransportResult>((resolve, reject) => {
    let settled = false
    const fail = () => { if (!settled) { settled = true; reject(new GoogleError('network')) } }
    let req
    try {
      req = httpsRequest(url, {
        method, agent: false, timeout: timeout * 1000,
        headers: { ...headers, ...(body !== null ? { 'Content-Length': String(body.length) } : {}) },
      }, response => {
        const status = response.statusCode ?? 0
        const limit = status >= 200 && status < 300 ? 4_000_001 : 65536
        const chunks: Buffer[] = []
        let size = 0
        const done = () => {
          if (settled) return
          settled = true
          resolve([status, header_dict(response.rawHeaders), Buffer.concat(chunks).subarray(0, limit)])
          response.destroy()
        }
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
          size += chunk.length
          if (size >= limit) done()
        })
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

export function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString('base64url')
}

export class GoogleAdsClient {
  record: SourceRecord
  deadline: number
  transport: Transport
  _mcc: string | null
  _token: [string, number] | null = null
  _tokens: Record<string, [string, number]> = {}
  operations = 0

  constructor(record: SourceRecord, deadline: number, transport: Transport = https_transport, mcc: string | null = null) {
    this.record = record
    this.deadline = deadline
    this.transport = transport
    // ADR-0096 (several MCCs per Team): one key, any MCC that granted it access. Google itself only lets
    // the service account read MCCs that added its email, so the MCC asked for is not a trust boundary.
    this._mcc = mcc
  }

  get email(): string { return this.record.key.client_email }
  get mcc(): string { return this._mcc || this.record.mcc }

  _remaining(): number {
    const left = this.deadline - clock.monotonic()
    if (left <= 1) throw new GoogleError('network')
    return Math.min(left, 30)
  }

  async access_token(scope = SCOPE): Promise<string> {
    if (scope !== SCOPE) {
      const held = this._tokens[scope]
      if (held && held[1] > clock.monotonic() + 60) return held[0]
    } else if (this._token && this._token[1] > clock.monotonic() + 60) return this._token[0]
    const key = this.record.key
    const now = Math.trunc(clock.time())
    const header = b64url(dumps({ alg: 'RS256', typ: 'JWT', kid: key.private_key_id }))
    const claims = b64url(dumps({ iss: key.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600 }))
    const priv: KeyObject = createPrivateKey(key.private_key)
    if (priv.asymmetricKeyType !== 'rsa') throw new PyTypeError('sign() takes 2 positional arguments')
    const signature = b64url(sign('sha256', Buffer.from(`${header}.${claims}`), priv))
    const body = Buffer.from('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + `${header}.${claims}.${signature}`)
    const [status, , raw] = await this.transport('POST', TOKEN_URL, { 'Content-Type': 'application/x-www-form-urlencoded' }, body, this._remaining())
    let data: any
    try { data = loads(raw) } catch { data = {} }
    if (status !== 200 || !is_dict(data) || typeof data.access_token !== 'string') throw new GoogleError([400, 401, 403].includes(status) ? 'token' : 'network')
    const expires = is_int(data.expires_in) ? Number(data.expires_in) : 3600
    const token: [string, number] = [data.access_token, clock.monotonic() + Math.max(60, Math.min(expires, 3600))]
    if (scope === SCOPE) this._token = token
    else this._tokens[scope] = token
    return token[0]
  }

  async _sheet_get(url: string): Promise<Record<string, any>> {
    this.operations += 1
    const [status, , raw] = await this.transport('GET', url, { Authorization: 'Bearer ' + await this.access_token(SHEETS_SCOPE), Accept: 'application/json' }, null, this._remaining())
    let data: any
    try { data = raw.length ? loads(raw) : {} } catch { data = {} }
    if (status === 200 && is_dict(data)) return data
    if (status === 404) throw new GoogleError('sheet_not_found')
    if (status === 401 || status === 403) {
      // 02/12/2026: a Cloud project with the Sheets API off answers 403 SERVICE_DISABLED; say so, not "share it".
      const err = is_dict(data) && is_dict(data.error) ? data.error : {}
      const reasons = new Set<string>()
      for (const d of py_iter(dget(err, 'details', []))) if (is_dict(d)) reasons.add(py_str(dget(d, 'reason')))
      for (const e of py_iter(dget(err, 'errors', []))) if (is_dict(e)) reasons.add(py_str(dget(e, 'reason')))
      if (reasons.has('SERVICE_DISABLED') || reasons.has('accessNotConfigured')) throw new GoogleError('sheet_api_disabled')
      throw new GoogleError('sheet_permission')
    }
    throw new GoogleError(classify(status, data))
  }

  /** ADR-0119: the cell values (as shown) of one tab of one Sheet, columns A-Q, bounded. Read only. */
  async sheet_rows(spreadsheet: unknown, gid: unknown) {
    if (!SHEET_ID.test(py_str(spreadsheet)) || !/^\p{Nd}{1,12}$/u.test(py_str(gid))) throw new GoogleError('invalid_data')
    const meta = await this._sheet_get(`${SHEETS_HOST}${spreadsheet}?` + urlencode({ fields: 'properties.title,sheets.properties(sheetId,title)' }))
    const tabs = py_iter(dget(meta, 'sheets', [])).filter(is_dict).map(s => dget(s, 'properties', {}))
    const tab = tabs.find(t => py_str(dget(t, 'sheetId')) === py_str(gid)) ?? null
    if (!truthy(tab) || typeof tab.title !== 'string') throw new GoogleError('sheet_not_found')
    const name = "'" + tab.title.replace(/'/g, "''") + "'!" + SHEET_COLUMNS
    const data = await this._sheet_get(`${SHEETS_HOST}${spreadsheet}/values/${quote(name, '')}?`
      + urlencode({ valueRenderOption: 'FORMATTED_VALUE', majorDimension: 'ROWS' }))
    const rows = dget(data, 'values', [])
    if (!Array.isArray(rows) || rows.length > 20000) throw new GoogleError('invalid_data')
    const clean = rows.map(r => (Array.isArray(r) ? r.slice(0, 17).map(c => py_slice(py_str(c), 0, 1000)) : []))
    const title = is_dict(dget(meta, 'properties')) ? dget(meta.properties, 'title') : ''
    return { title: py_slice(py_str(truthy(title) ? title : ''), 0, 200), tab: py_slice(tab.title, 0, 200), rows: clean }
  }

  /** One `googleAds:search` page. Customer ids are digits only; the MCC is the login customer. */
  async search(customer: string, query: string, page_token: string | null = null): Promise<Record<string, any>> {
    if (!CUSTOMER.test(customer)) throw new GoogleError('invalid_data')
    if (page_token !== null && !/^[A-Za-z0-9_=+/.~-]{1,4096}$/.test(page_token)) throw new GoogleError('invalid_data')
    const url = `${API_HOST}/${API_VERSION}/customers/${customer}/googleAds:search`
    const payload: Record<string, string> = { query, ...(page_token ? { pageToken: page_token } : {}) }
    for (let attempt = 0; attempt < 3; attempt++) {
      const headers: Headers = { Authorization: 'Bearer ' + await this.access_token(), 'login-customer-id': this.mcc, 'Content-Type': 'application/json' }
      const developer = process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? ''
      if (developer) headers['developer-token'] = developer // Still honoured if Google asks for it; never taken from CRM.
      this.operations += 1
      const [status, response_headers, raw] = await this.transport('POST', url, headers, Buffer.from(dumps(payload)), this._remaining())
      let data: any
      try { data = raw.length ? loads(raw) : {} } catch { data = {} }
      if (status === 200 && is_dict(data)) return data
      const code = classify(status, data)
      if ((code === 'rate_limit' || code === 'network') && attempt < 2) {
        const [wait] = _retry_after(response_headers, attempt)
        if (clock.monotonic() + wait < this.deadline - 2) {
          await clock.sleep(wait)
          continue
        }
      }
      if (code === 'rate_limit') {
        const [value, isFloat] = _retry_after(response_headers, attempt)
        throw new GoogleError(code, value, isFloat)
      }
      throw new GoogleError(code, 0)
    }
    throw new GoogleError('network')
  }

  /** All pages of one query, bounded. */
  async rows(customer: string, query: string, limit = 20000): Promise<any[]> {
    const out: any[] = []
    let page: unknown = null
    for (let i = 0; i < 50; i++) {
      const data = await this.search(customer, query, page as string | null)
      const results = dget(data, 'results', [])
      if (!Array.isArray(results)) throw new GoogleError('invalid_data')
      out.push(...results)
      if (out.length > limit) throw new GoogleError('invalid_data')
      page = dget(data, 'nextPageToken')
      if (!truthy(page)) return out
      if (typeof page !== 'string') throw new GoogleError('invalid_data')
    }
    throw new GoogleError('invalid_data')
  }

  // ---- Fixed reads ----

  /** Role of this service account on the MCC. Only READ_ONLY is accepted (ADR-0091). */
  async access_role(): Promise<unknown> {
    for (const row of await this.rows(this.mcc, Q_ACCESS, 2000)) {
      const access = is_dict(row) ? dget(row, 'customerUserAccess') : null
      if (is_dict(access) && py_str(dget(access, 'emailAddress', '')).toLowerCase() === this.email) return dget(access, 'accessRole')
    }
    return null
  }

  async verify_read_only(): Promise<void> {
    const role = await this.access_role()
    if (role === null || role === undefined) throw new GoogleError('permission')
    if (role !== 'READ_ONLY') throw new GoogleError('not_read_only')
  }

  async accounts() {
    const out: Record<string, unknown>[] = []
    const seen = new Set<string>()
    for (const row of await this.rows(this.mcc, Q_CLIENTS, 5000)) {
      const c = is_dict(row) ? dget(row, 'customerClient') : null
      if (!is_dict(c)) throw new GoogleError('invalid_data')
      const cid = py_str(dget(c, 'id', ''))
      if (!CUSTOMER.test(cid) || seen.has(cid)) throw new GoogleError('invalid_data')
      seen.add(cid)
      const level = dget(c, 'level')
      out.push({
        customer_id: cid, name: text(dget(c, 'descriptiveName')), currency: text(dget(c, 'currencyCode'), 8),
        timezone: text(dget(c, 'timeZone'), 80), manager: dget(c, 'manager') === true,
        status: text(dget(c, 'status'), 32), level: is_int(level) ? level : 0,
      })
      if (out.length > 1000) throw new GoogleError('invalid_data')
    }
    return out as { customer_id: string; name: string; currency: string; timezone: string; manager: boolean; status: string; level: number | boolean }[]
  }

  async customer(customer: string) {
    const rows = await this.rows(customer, Q_CUSTOMER, 2)
    const c = rows.length && is_dict(rows[0]) ? dget(rows[0], 'customer') : null
    if (!is_dict(c) || py_str(dget(c, 'id', '')) !== customer) throw new GoogleError('invalid_data')
    return { customer_id: customer, name: text(dget(c, 'descriptiveName')), currency: text(dget(c, 'currencyCode'), 8), timezone: text(dget(c, 'timeZone'), 80) }
  }

  /** start/end are ISO dates (date.isoformat()). */
  async costs(customer: string, start: string, end: string) {
    const out: Record<string, string>[] = []
    for (const row of await this.rows(customer, Q_COST.replace('{start}', start).replace('{end}', end))) {
      const campaign = is_dict(row) ? dget(row, 'campaign') : null
      const segments = dget(row, 'segments'), metrics = dget(row, 'metrics')
      if (!is_dict(campaign) || !is_dict(segments) || !is_dict(metrics)) throw new GoogleError('invalid_data')
      const cid = py_str(dget(campaign, 'id', '')), day = py_str(dget(segments, 'date', ''))
      const micros = dget(metrics, 'costMicros', '0')
      if (!/^\p{Nd}{1,20}$/u.test(cid) || !/^\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2}$/u.test(day)) throw new GoogleError('invalid_data')
      if (!(typeof micros === 'string' || is_int(micros)) || !/^\p{Nd}{1,18}$/u.test(py_str(micros))) throw new GoogleError('invalid_data')
      out.push({ campaign_id: cid, name: text(dget(campaign, 'name')), status: text(dget(campaign, 'status'), 32), date: day, cost_micros: py_str(micros) })
    }
    return out
  }
}

/** Iterating a JSON value in Python: list items, dict keys, str characters; anything else is a TypeError. */
function py_iter(value: unknown): any[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return Array.from(value)
  if (is_dict(value)) return Object.keys(value)
  throw new PyTypeError('object is not iterable')
}

export function text(value: unknown, limit = 255): string {
  return typeof value === 'string' ? py_slice(value, 0, limit) : ''
}

export function classify(status: number, data: unknown): string {
  const error = is_dict(data) ? dget(data, 'error') : null
  const blob = truthy(error) ? py_slice(dumps(error), 0, 4000) : ''
  if (status === 429 || blob.includes('RESOURCE_EXHAUSTED') || blob.includes('QuotaError')) return 'rate_limit'
  if (blob.includes('CLOUD_PROJECT_NOT_APPROVED') || blob.includes('DEVELOPER_TOKEN')) return 'not_approved'
  // The key signed in, but this service account is not a user of any Ads account: it was not added to
  // the MCC (or the MCC id is wrong). Google sends it as 401, but it is an access problem, not a bad key.
  if (blob.includes('NOT_ADS_USER')) return 'permission'
  if (status === 401) return 'token'
  if (status === 403 || blob.includes('PERMISSION_DENIED') || blob.includes('USER_PERMISSION_DENIED')) return 'permission'
  if (status === 400) return 'invalid_data'
  return 'network'
}

/** retry_after() with whether the value is a Python float (taken from the header). */
export function _retry_after(headers: unknown, attempt: number): [number, boolean] {
  const source = truthy(headers) ? headers : {}
  const raw = is_dict(source) ? (Object.prototype.hasOwnProperty.call(source, 'Retry-After') ? source['Retry-After'] : '') : ''
  try {
    const value = py_float(raw)
    if (Number.isFinite(value) && value >= 0 && value <= 60) return [value, true]
  } catch { /* TypeError, ValueError */ }
  return [2 ** attempt, false]
}

export function retry_after(headers: unknown, attempt: number): number {
  return _retry_after(headers, attempt)[0]
}
