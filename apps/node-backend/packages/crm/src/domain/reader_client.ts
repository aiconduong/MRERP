// crm_domain/reader_client.py: mTLS client for fixed Facebook reader operations; never handles Meta credentials.
// Facebook/BM is read-only: only the fixed GET operations below exist.
import { readFileSync } from 'node:fs'
import https from 'node:https'
import { currentConfig, httpFetch, runtime } from '@mrerp/core'
import { monotonic, urlencode } from '../../../core/src/extra/crm-facebook-helpers.js'

export const MESSAGES: Record<string, string> = {
  period_closed: 'Chỉ cập nhật tháng hiện tại',
  not_configured: 'Dịch vụ đọc Facebook chưa được cấu hình.',
  token: 'Token nguồn hết hạn hoặc không hợp lệ. Người quản lý cần cập nhật tại dịch vụ đọc.',
  permission: 'Nguồn không có quyền đọc tài khoản này.',
  // ADR-0080: one account's grant was removed while the token itself still reads.
  account_permission: 'Tài khoản nguồn chưa được cấp quyền đọc tài khoản quảng cáo này trên Business Manager.',
  revision: 'Nguồn đã thay đổi. Kiểm tra lại kết nối rồi lấy dữ liệu mới.',
  rate_limit: 'Nguồn đang bận hoặc Meta giới hạn tốc độ. Thử lại sau.',
  timeout: 'Chưa lấy đủ dữ liệu trong thời hạn. Thử kỳ nhỏ hơn.',
  network: 'Không kết nối được dịch vụ đọc Facebook. Bản dữ liệu cũ được giữ.',
  invalid_data: 'Dữ liệu nguồn chưa đầy đủ hoặc không hợp lệ.',
  queue: 'Chưa đưa được tác vụ vào hàng đợi.',
  unsafe_permissions: 'Đã chặn token có quyền ngoài phạm vi chỉ đọc. Cần token riêng chỉ có ads_read và public_profile (nếu có); không dùng token quản lý của Leader.',
  internal: 'Không hoàn tất lấy dữ liệu. Vui lòng thử lại.',
}

export const SOURCE_PATTERN = 'legacy|team-[a-f0-9]{12}'

export class MetaError extends Error {
  code: string
  retry_after: number
  constructor(code: unknown, retry_after: unknown = 0) {
    const c = typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? code : 'internal'
    super(MESSAGES[c])
    this.name = 'MetaError'
    this.code = c
    let r = 0
    // float(): numbers and numeric strings; bools count as 0/1.
    if (typeof retry_after === 'number') r = retry_after
    else if (typeof retry_after === 'boolean') r = retry_after ? 1 : 0
    else if (typeof retry_after === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$|^\s*[+-]?(inf|infinity|nan)\s*$/i.test(retry_after.replace(/(?<=\d)_(?=\d)/g, ''))) {
      const s = retry_after.trim().toLowerCase().replace(/_/g, '')
      r = /inf/.test(s) ? (s.startsWith('-') ? -Infinity : Infinity) : /nan/.test(s) ? NaN : Number(s)
    }
    r = Number.isNaN(r) ? r : Math.max(0, r)
    this.retry_after = Number.isFinite(r) ? r : 0
  }
}

/** urllib NoRedirect handler: a redirect is answered as an HTTP error (fetch redirect: 'manual'). */
export class NoRedirect {
  static readonly redirect = 'manual' as const
}

/** settings.<name> (crm_config/settings.py), from the CRM config `extra`, then the environment. */
export function setting(name: string, fallback: string): string {
  let cfg: any
  try { cfg = currentConfig() } catch { cfg = undefined }
  return cfg?.extra?.[name] ?? process.env[name] ?? fallback
}

export const FACEBOOK_API_VERSION = () => setting('FACEBOOK_API_VERSION', 'v26.0')

export interface ReaderTls { ca: string; cert: string; key: string }
export interface ReaderResponse { status: number; body: Buffer }

/**
 * One request to the Facebook reader over mutual TLS, no proxy, no redirects (urllib build_opener with
 * ProxyHandler({}), HTTPSHandler(context=tls), NoRedirect()). Reads at most maxBytes + 1 bytes.
 * Tests replace the transport with t.rt.fetch. Throws on network/TLS/timeout failures.
 */
export async function reader_request(url: string, init: { method: string; headers: Record<string, string>; body?: string; timeoutSeconds: number; maxBytes: number; tls: ReaderTls }): Promise<ReaderResponse> {
  let stub: typeof fetch | undefined
  try { stub = runtime().fetch } catch { stub = undefined }
  if (stub) {
    const r = await httpFetch(url, { method: init.method, headers: init.headers, body: init.body, redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, init.timeoutSeconds * 1000)) })
    const body = Buffer.from(await r.arrayBuffer())
    return { status: r.status, body: body.subarray(0, init.maxBytes + 1) }
  }
  const ca = readFileSync(init.tls.ca), cert = readFileSync(init.tls.cert), key = readFileSync(init.tls.key)
  // urllib always sent Content-Length; without it Node sends Transfer-Encoding: chunked, which the readers'
  // configuration port rejects as invalid_data (every Shopee/Google "Lưu khóa" failed after the Node cutover).
  const headers = init.body !== undefined ? { ...init.headers, 'Content-Length': String(Buffer.byteLength(init.body, 'utf8')) } : init.headers
  return await new Promise<ReaderResponse>((resolve, reject) => {
    const req = https.request(url, { method: init.method, headers, ca, cert, key, agent: false, timeout: Math.max(1, init.timeoutSeconds * 1000) }, res => {
      const chunks: Buffer[] = []
      let size = 0, done = false
      const finish = () => { if (!done) { done = true; resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).subarray(0, init.maxBytes + 1) }) } }
      res.on('data', (c: Buffer) => {
        chunks.push(c); size += c.length
        if (size > init.maxBytes) { finish(); res.destroy() }
      })
      res.on('end', finish)
      res.on('error', e => { if (!done) { done = true; reject(e) } })
    })
    req.on('timeout', () => req.destroy(new Error('timed out')))
    req.on('error', reject)
    if (init.body !== undefined) req.write(init.body)
    req.end()
  })
}

const OPERATIONS = new Set(['status', 'accounts', 'account', 'campaigns', 'insights', 'account-insights', 'source-info', 'ads-identity', 'ads-identities'])
const MAX = 8 * 1024 * 1024
const REVISION = /^[a-f0-9]{64}$/
const TIMING_KEYS = ['pacing_seconds', 'http_seconds', 'retry_seconds', 'requests', 'permission_requests', 'max_interval_seconds']

async function allowedPeriod(start: unknown, end: unknown): Promise<boolean> {
  const { allowed } = await import('./current_month.js')
  return await allowed(start as any, end as any)
}

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

function sameDict(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b)
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && a[k] === b[k])
}

export interface MetaClientOptions { deadline?: number | null; version?: string | null; source?: string; expected_revision?: string | null }

export class MetaClient {
  source!: string
  deadline!: number
  revision!: string | null
  request_count = 0
  page_count = 0
  operation_seconds: Record<string, number> = {}
  source_metrics: Record<string, number> = {}
  prepared: [Record<string, any>, any] | null = null
  fetch_period: [string, string] | null = null

  /** MetaClient(deadline=None, version=None, source='legacy', expected_revision=None); also accepts one options object. */
  constructor(deadline?: number | null | MetaClientOptions, version?: string | null, source: string = 'legacy', expected_revision: string | null = null) {
    if (isDict(deadline)) {
      const o = deadline as MetaClientOptions
      return new MetaClient(o.deadline ?? null, o.version ?? null, o.source ?? 'legacy', o.expected_revision ?? null)
    }
    // ADR-0080: `legacy` is the shared source; a Team source is `team-` + 12 hex.
    if (typeof source !== 'string' || !new RegExp(`^(?:${SOURCE_PATTERN})$`).test(source) || (version && version !== FACEBOOK_API_VERSION())) {
      throw new MetaError('invalid_data')
    }
    this.source = source
    this.deadline = (deadline as number | null | undefined) || monotonic() + 600
    this.revision = expected_revision
  }

  async call(operation: string, params: Record<string, any> | null = null): Promise<any> {
    if (this.fetch_period) {
      if (!(await allowedPeriod(...this.fetch_period))) throw new MetaError('period_closed')
    }
    if (!OPERATIONS.has(operation)) throw new MetaError('invalid_data')
    if (operation === 'insights' || operation === 'account-insights') {
      if (!(await allowedPeriod(params!['from'], params!['to']))) throw new MetaError('period_closed')
    }
    this.request_count += 1
    const started = monotonic()
    const query: Record<string, any> = { ...(params ?? {}) }
    if (this.revision) query['revision'] = this.revision
    let result: any
    try {
      const remaining = this.deadline - monotonic()
      if (remaining <= 0) throw new MetaError('timeout')
      const url = 'https://facebook-reader:8443/v1/' + this.source + '/' + operation + '?' + urlencode(query)
      const timeout = Math.min(operation === 'source-info' ? 302 : operation === 'ads-identities' ? 592 : operation === 'account-insights' ? 192 : 130, remaining)
      let response: ReaderResponse
      try {
        response = await reader_request(url, {
          method: 'GET', headers: { Accept: 'application/json' }, timeoutSeconds: timeout, maxBytes: MAX,
          tls: { ca: setting('FACEBOOK_READER_CA', '/run/reader-client/ca.crt'), cert: setting('FACEBOOK_READER_CERT', '/run/reader-client/client.crt'), key: setting('FACEBOOK_READER_KEY', '/run/reader-client/client.key') },
        })
      } catch {
        throw new MetaError('network')
      }
      if (response.status < 200 || response.status >= 300) {
        let body: any
        try { body = JSON.parse(response.body.subarray(0, 2048).toString('utf8')) } catch { body = {} }
        if (!isDict(body)) body = {}
        throw new MetaError(Object.hasOwn(body, 'code') ? body.code : 'network', Object.hasOwn(body, 'retry_after') ? body.retry_after : 0)
      }
      if (response.body.length > MAX) throw new MetaError('invalid_data')
      try { result = JSON.parse(response.body.toString('utf8')) } catch { throw new MetaError('network') }
    } catch (e) {
      if (e instanceof MetaError) throw e
      throw new MetaError('network')
    }
    if (!isDict(result) || !REVISION.test(result.revision === undefined ? '' : typeof result.revision === 'string' ? result.revision : String(result.revision))) {
      throw new MetaError('invalid_data')
    }
    if (this.revision && this.revision !== result.revision) throw new MetaError('revision')
    this.revision = result.revision
    this.operation_seconds[operation] = (this.operation_seconds[operation] ?? 0) + monotonic() - started
    const timing = result.timing ?? {}
    if (isDict(timing)) {
      for (const key of TIMING_KEYS) {
        const value = timing[key]
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          this.source_metrics[key] = key === 'max_interval_seconds' ? Math.max(this.source_metrics[key] ?? 0, value) : (this.source_metrics[key] ?? 0) + value
        }
      }
    }
    return result
  }

  async prepare_account_insights(account: string, start: unknown, end: unknown, { cost_only = false }: { cost_only?: boolean } = {}): Promise<void> {
    const query: Record<string, any> = { account, from: String(start), to: String(end) }
    if (!cost_only) query['metric'] = 'website_registration'
    const result = await this.call('account-insights', query)
    if (!isDict(result.account) || !Array.isArray(result.data)) throw new MetaError('invalid_data')
    this.prepared = [query, result]
  }

  /** Policy enforced by reader operation boundary, not by shrinking Meta token grants. */
  async verify_read_only(): Promise<any> {
    return this.call('status')
  }

  async get(path: string, params: Record<string, any>): Promise<any> {
    if (typeof path !== 'string' || !/^act_\p{Nd}{1,40}$/u.test(path) || !isDict(params) || Object.keys(params).length !== 1 || !('fields' in params)
      || !['id,currency,timezone_name', 'id,name,currency,timezone_name'].includes(params.fields)) {
      throw new MetaError('invalid_data')
    }
    if (this.prepared && this.prepared[0]['account'] === path) return this.prepared[1]['account']
    return (await this.call('account', { account: path }))['data']
  }

  async *pages(path: string, params: Record<string, any>): AsyncGenerator<any> {
    let operation: string, query: Record<string, any>
    if (path === 'me/adaccounts' && isDict(params) && sameDict(params, { fields: 'id,name,currency,timezone_name' })) {
      operation = 'accounts'; query = {}
    } else {
      const match = typeof path === 'string' ? /^(act_\p{Nd}{1,40})\/(campaigns|insights)$/u.exec(path) : null
      if (!match) throw new MetaError('invalid_data')
      operation = match[2]; query = { account: match[1] }
      if (operation === 'campaigns') {
        if (!isDict(params) || !sameDict(params, { fields: 'id,name,status' })) throw new MetaError('invalid_data')
      } else {
        const base = 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
        const keys = Object.keys(params ?? {})
        if (keys.length !== 4 || !['fields', 'level', 'time_increment', 'time_range'].every(k => keys.includes(k))
          || ![base, base + ',actions'].includes(params.fields) || params.level !== 'campaign' || !(params.time_increment === 1 || params.time_increment === true)) {
          throw new MetaError('invalid_data')
        }
        if (params.fields.endsWith(',actions')) query['metric'] = 'website_registration'
        let period: any
        try { period = JSON.parse(params.time_range) } catch { throw new Error('json.decoder.JSONDecodeError') }
        query['from'] = period['since']; query['to'] = period['until']
        if (!('since' in period) || !('until' in period)) throw new Error("KeyError")
      }
    }
    const seen = new Set<string>()
    for (let i = 0; i < 10000; i++) {
      let result: any
      if (operation === 'insights' && this.prepared) {
        const [expected, prepared] = this.prepared
        this.prepared = null
        result = prepared
        if (!sameDict(query, expected)) throw new MetaError('invalid_data')
      } else {
        result = await this.call(operation, query)
      }
      if (!Array.isArray(result.data)) throw new MetaError('invalid_data')
      this.page_count += 1
      if (operation === 'insights') {
        if (!(await allowedPeriod(query['from'], query['to']))) throw new MetaError('period_closed')
      }
      yield* result.data
      const cursor = result.cursor
      if (cursor === null || cursor === undefined) return
      if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) throw new MetaError('invalid_data')
      seen.add(cursor); query['cursor'] = cursor
    }
    throw new MetaError('timeout')
  }
}

/** list(generator) for the async pages() iterator (or a plain list a test returns). */
export async function list<T = any>(items: AsyncIterable<T> | Iterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of items as any) out.push(x)
  return out
}
