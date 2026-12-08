// Port of reader/meta.py: read-only Meta client. Never include remote bodies/URLs in exceptions.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  PyFloat, date_in, dumps, fromisoformat, has_space, is_dict, loads, mark_float, parsedate_epoch_ms, pmax, py_float,
  py_len, py_strip, same_keys, truthy, urlencode, dict_eq, dget, ditem,
} from './py.js'

export const settings = {
  FACEBOOK_TOKEN_FILE: '/run/meta/facebook-token',
  FACEBOOK_API_VERSION: process.env.FACEBOOK_API_VERSION ?? 'v26.0',
}

/** time.monotonic / time.time / time.sleep / datetime.now(timezone.utc): replaced in tests only. */
export const clock = {
  monotonic: (): number => Number(process.hrtime.bigint()) / 1e9,
  time: (): number => Date.now() / 1000,
  sleep: (seconds: number): Promise<void> => new Promise(resolve => setTimeout(resolve, Math.max(0, seconds) * 1000)),
  now: (): Date => new Date(),
}

/** Outbound HTTP (GET only); replaced by fakes in tests only. */
export const transport = {
  fetch: (url: string, init: RequestInit): Promise<Response> => globalThis.fetch(url, init),
}

/** print(..., flush=True): numeric diagnostics only. */
export const log = { print: (line: string): void => { process.stdout.write(line + '\n') } }

export const MESSAGES: Record<string, string> = {
  period_closed: 'Chỉ cập nhật tháng hiện tại',
  not_configured: 'Chưa cấu hình token Facebook trên máy chủ.',
  token: 'Token hết hạn hoặc không hợp lệ. Nhờ người quản lý cấu hình lại.',
  permission: 'Token chưa có quyền đọc tài khoản quảng cáo này.',
  unsafe_permissions: 'Đã chặn token có quyền ngoài phạm vi chỉ đọc. Cần token riêng chỉ có ads_read và public_profile (nếu có); không dùng token quản lý của Leader.',
  rate_limit: 'Facebook đang giới hạn tốc độ. Vui lòng thử lại sau.',
  timeout: 'Chưa lấy đủ dữ liệu trong 10 phút. Thử lại với khoảng ngày nhỏ hơn.',
  network: 'Không kết nối được Facebook. Vui lòng thử lại.',
  invalid_data: 'Facebook trả dữ liệu chưa đầy đủ hoặc không hợp lệ; chưa công bố tổng.',
  queue: 'Chưa đưa được yêu cầu vào hàng đợi. Vui lòng thử lại.',
  internal: 'Không hoàn tất lấy dữ liệu. Vui lòng thử lại.',
}

export class MetaError extends Error {
  code: string
  retry_after: number
  /** Whether retry_after is a Python float (serialized as 60.0). */
  retry_after_float: boolean
  constructor(code: string, retry_after: number = 0, retry_after_float = false) {
    super(MESSAGES[code] ?? MESSAGES.internal)
    this.name = 'MetaError'
    this.code = code
    const ok = typeof retry_after === 'number' && Number.isFinite(retry_after) && retry_after >= 0
    this.retry_after = ok ? retry_after : 0
    this.retry_after_float = ok ? retry_after_float : false
  }
  /** The value json.dumps writes for retry_after. */
  get retry_after_json(): number | PyFloat { return this.retry_after_float ? new PyFloat(this.retry_after) : this.retry_after }
}

export type Params = Record<string, string | number>

export function check_period(params: Params, account_timezone: string | null = null): void {
  if (!('time_range' in params)) return
  const period = loads(String(params.time_range))
  const start = fromisoformat(ditem(period, 'since')), end = fromisoformat(ditem(period, 'until'))
  const now = clock.now()
  const today = date_in('Asia/Ho_Chi_Minh', now)
  if (!(today.slice(0, 8) + '01' <= start && start <= end && end.slice(0, 7) === today.slice(0, 7))) throw new MetaError('period_closed')
  if (truthy(account_timezone) && end > date_in(account_timezone as string, now)) throw new MetaError('period_closed')
}

export const SOURCE_PATTERN = 'legacy|team-[a-f0-9]{12}'
const SOURCE = new RegExp(`^(?:${SOURCE_PATTERN})$`)

export function token_path(source: unknown = 'legacy'): string {
  // ADR-0080 phase 2: `legacy` keeps the original file; a Team source is a
  // sibling file in the same secret directory (atomic replace stays possible).
  if (typeof source !== 'string' || !SOURCE.test(source)) throw new MetaError('invalid_data')
  const base = settings.FACEBOOK_TOKEN_FILE
  return source === 'legacy' ? base : join(dirname(base), basename(base) + '.' + source)
}

export function token_value(source: unknown = 'legacy'): string {
  let value: string
  try {
    value = py_strip(readFileSync(token_path(source), 'utf8'))
  } catch (error) {
    if (error instanceof MetaError) throw error
    return ''
  }
  return value && py_len(value) < 8192 && !has_space(value) ? value : ''
}

export class NoRedirect {
  redirect_request(..._args: unknown[]): null { return null }
}

/** Header lookup for a fetch Headers object or a plain dict (tests). */
function header(headers: unknown, name: string, fallback: string): unknown {
  if (headers instanceof Headers) return headers.get(name) ?? fallback
  if (headers && typeof headers === 'object') return Object.prototype.hasOwnProperty.call(headers, name) ? (headers as any)[name] : fallback
  return fallback
}

/** Path.with_suffix('.tmp') */
function with_suffix(path: string, suffix: string): string {
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  return join(dirname(path), stem + suffix)
}

export interface Pacer {
  interval: unknown
  interval_float?: boolean
  wait(deadline: number): Promise<number>
  observe(headers: unknown, path?: string): void
  defer(seconds: number, seconds_float?: boolean): void
  snapshot?(): UsageSnapshot
}

/** ADR-0144: numbers only (percentages, seconds, times) plus the act_ id a percentage belongs to; never token or URL. */
export interface UsageSnapshot {
  measured_at: string | null
  app: number | null
  business: number | null
  ad_account: number | null
  interval: number
  wait_until: string | null
  accounts: { account: string; usage: number; at: string }[]
}
const USAGE_ACCOUNTS = 2000
const USAGE_KEEP_MS = 24 * 3600_000
const ACCOUNT_PATH = /^(act_\p{Nd}{1,40})(?:\/|$)/u
const pct = (v: number) => Math.round(v * 10) / 10

/** One budget for all reader requests, including permission and paging calls. */
export class RequestPacer implements Pacer {
  state_path: string | null
  next_at = 0
  interval = 5
  interval_float = false
  observed_at = 0
  last_started: number | null = null
  // ADR-0144 usage snapshot (wall clock ms); kept in memory only.
  usage: { app: number | null; business: number | null; ad_account: number | null; at: number | null } = { app: null, business: null, ad_account: null, at: null }
  account_usage = new Map<string, { usage: number; at: number }>()
  wait_until_ms: number | null = null

  constructor(state_path: string | null = null) {
    this.state_path = state_path || null
    if (this.state_path) {
      try {
        const saved = loads(readFileSync(this.state_path, 'utf8'))
        if (!is_dict(saved) || !('interval' in saved) || !('until' in saved)) throw new Error('KeyError')
        const interval = py_float(saved.interval), until = py_float(saved.until)
        if (!Number.isFinite(interval) || !Number.isFinite(until) || interval < 5) throw new Error('ValueError')
        this.interval = Math.max(5, interval)
        this.interval_float = interval > 5
        this.next_at = clock.monotonic() + Math.max(0, until - clock.time())
      } catch {
        // First deployment must not reset the old reader's request budget.
        this.interval = 60
        this.interval_float = false
        this.next_at = clock.monotonic() + 60
      }
    }
  }

  persist(): void {
    if (this.state_path) {
      const data: Record<string, unknown> = { interval: this.interval, until: new PyFloat(clock.time() + Math.max(0, this.next_at - clock.monotonic())) }
      mark_float(data, 'interval', this.interval_float)
      const tmp = with_suffix(this.state_path, '.tmp')
      writeFileSync(tmp, dumps(data))
      renameSync(tmp, this.state_path)
    }
  }

  async wait(deadline: number): Promise<number> {
    const started = clock.monotonic()
    for (;;) {
      const now = clock.monotonic()
      const delay = Math.max(0, this.next_at - now)
      if (now + delay + 1 >= deadline) throw new MetaError('rate_limit', Math.max(60, delay), delay > 60)
      if (!delay) {
        this.last_started = now
        this.next_at = now + this.interval
        this.persist()
        return now - started
      }
      // Recheck after sleeping: a concurrent response may extend cooldown.
      await clock.sleep(delay)
    }
  }

  observe(headers: unknown, path?: string): void {
    const values: number[] = []
    const regain: number[] = []
    const visit = (value: unknown): void => {
      if (is_dict(value)) {
        for (const [key, item] of Object.entries(value)) {
          if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
            if (['call_count', 'total_cputime', 'total_time', 'acc_id_util_pct'].includes(key)) values.push(item)
            else if (key === 'estimated_time_to_regain_access') regain.push(item * 60)
          } else if (item !== null && typeof item === 'object') visit(item)
        }
      } else if (Array.isArray(value)) for (const item of value) visit(item)
    }
    const by_header: Record<string, number> = {}
    for (const [label, name] of [['app', 'X-App-Usage'], ['ad_account', 'X-Ad-Account-Usage'], ['business', 'X-Business-Use-Case-Usage']]) {
      const before = values.length
      try {
        const raw = header(headers, name, '{}')
        if (typeof raw !== 'string') throw new TypeError()
        visit(loads(raw))
      } catch { /* ValueError, TypeError */ }
      if (values.length > before) by_header[label] = Math.max(...values.slice(before))
    }
    const now = clock.monotonic()
    if (values.length) {
      const wall = clock.time() * 1000
      this.usage = { app: by_header.app ?? this.usage.app, business: by_header.business ?? this.usage.business, ad_account: by_header.ad_account ?? this.usage.ad_account, at: wall }
      const account = path ? ACCOUNT_PATH.exec(path)?.[1] : undefined
      // act_ calls mostly answer with X-Business-Use-Case-Usage (keyed by that ad account), not X-Ad-Account-Usage.
      const own = [by_header.ad_account, by_header.business].filter((v): v is number => v !== undefined)
      if (account && own.length) {
        this.account_usage.delete(account)
        this.account_usage.set(account, { usage: Math.max(...own), at: wall })
        if (this.account_usage.size > USAGE_ACCOUNTS) this.account_usage.delete(this.account_usage.keys().next().value!)
      }
      const usage = Math.max(...values)
      const previous = this.interval
      this.interval = usage >= 90 ? 60 : usage >= 80 ? 30 : usage >= 60 ? 15 : 5
      const previous_float = this.interval_float
      this.interval_float = false
      if (this.interval !== previous) {
        // ADR-0078 telemetry: numeric percentages only; no account, URL or token.
        const line: Record<string, unknown> = { event: 'meta_usage', interval: this.interval, previous: previous_float ? new PyFloat(previous) : previous }
        for (const [k, v] of Object.entries(by_header)) line[k] = Number.isInteger(v) ? v : new PyFloat(Math.round(v * 10) / 10)
        log.print(dumps(line))
      }
      this.observed_at = now
      // Interval is start-to-start; network time already consumes it.
      const anchor = this.last_started === null ? now : this.last_started
      this.next_at = Math.max(this.next_at, anchor + this.interval)
    }
    if (regain.length) {
      this.next_at = Math.max(this.next_at, now + Math.max(...regain))
      this.wait_until_ms = Math.max(this.wait_until_ms ?? 0, clock.time() * 1000 + Math.max(...regain) * 1000)
    }
    this.persist()
  }

  defer(seconds: number): void {
    if (30 > this.interval) { this.interval = 30; this.interval_float = false }
    this.next_at = Math.max(this.next_at, clock.monotonic() + seconds)
    this.wait_until_ms = Math.max(this.wait_until_ms ?? 0, clock.time() * 1000 + seconds * 1000)
    this.persist()
  }

  snapshot(): UsageSnapshot {
    const wall = clock.time() * 1000
    const iso = (ms: number) => new Date(ms).toISOString()
    const accounts: UsageSnapshot['accounts'] = []
    for (const [account, item] of this.account_usage) if (wall - item.at <= USAGE_KEEP_MS) accounts.push({ account, usage: pct(item.usage), at: iso(item.at) })
    const n = (v: number | null) => v === null ? null : pct(v)
    return {
      measured_at: this.usage.at === null ? null : iso(this.usage.at),
      app: n(this.usage.app), business: n(this.usage.business), ad_account: n(this.usage.ad_account),
      interval: this.interval,
      wait_until: this.wait_until_ms !== null && this.wait_until_ms > wall ? iso(this.wait_until_ms) : null,
      accounts,
    }
  }
}

/** The shared budget (meta.PACER); replaced in tests only. */
export const shared: { PACER: Pacer } = {
  PACER: new RequestPacer(process.env.FACEBOOK_PACER_STATE ?? '/run/meta/reader-pacing.json'),
}
export const PACER = shared.PACER

const MAX_BODY = 8 * 1024 * 1024

/** Reads at most `limit` bytes; each read waits at most `seconds` (socket timeout semantics). */
async function read_body(response: Response, limit: number, seconds: number, abort: () => void): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < limit) {
      let timer: NodeJS.Timeout | undefined
      const step = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { abort(); reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })) }, seconds * 1000) }),
      ]).finally(() => clearTimeout(timer))
      if (step.done) break
      chunks.push(step.value)
      size += step.value.length
    }
  } finally {
    reader.cancel().catch(() => undefined)
  }
  const out = Buffer.concat(chunks)
  return out.subarray(0, Math.min(out.length, limit))
}

export type Metrics = {
  pacing_seconds: number; http_seconds: number; retry_seconds: number
  requests: number; permission_requests: number; max_interval_seconds: number
}

const FIXED_IDENTITY = [{ fields: 'id,account_id,campaign_id' }, { fields: 'id,account_id,name' }, { fields: 'id,account_id,campaign_id,campaign{id,account_id,name}' }]

export interface MetaClientOptions { deadline?: number | null; version?: string | null; token?: string | null; pacer?: Pacer | null }

export class MetaClient {
  token: string
  version: string
  deadline: number
  _pacer: Pacer | null
  _read_verified = false
  metrics: Metrics
  granted?: string[]
  period_params?: Params
  account_timezone?: string | null
  private max_interval_float = false

  constructor({ deadline = null, version = null, token = null, pacer = null }: MetaClientOptions = {}) {
    this.token = token === null || token === undefined ? token_value() : token
    // The shared budget by default; a token check before saving a new token brings its own (ADR-0088).
    this._pacer = pacer
    if (!this.token) throw new MetaError('not_configured')
    this.version = version || settings.FACEBOOK_API_VERSION
    if (!/^v\p{Nd}+\.\p{Nd}+$/u.test(this.version)) throw new MetaError('invalid_data')
    this.deadline = deadline || clock.monotonic() + 600
    this.metrics = { pacing_seconds: 0, http_seconds: 0, retry_seconds: 0, requests: 0, permission_requests: 0, max_interval_seconds: 0 }
    for (const key of ['pacing_seconds', 'http_seconds', 'retry_seconds']) mark_float(this.metrics, key, true)
  }

  get pacer(): Pacer {
    // Looked up at call time, so the shared budget stays one object for every client.
    return this._pacer || shared.PACER
  }

  async verify_read_only(): Promise<void> {
    const granted = new Set<string>()
    const seen = new Set<string>()
    for await (const item of this.pages('me/permissions', {})) {
      if (!is_dict(item) || typeof item.permission !== 'string' || !['granted', 'declined', 'expired'].includes(item.status) || seen.has(item.permission)) {
        throw new MetaError('invalid_data')
      }
      seen.add(item.permission)
      if (item.status === 'granted') granted.add(item.permission)
    }
    if (!granted.has('ads_read')) throw new MetaError('permission')
    this.granted = [...granted].sort()
    this._read_verified = true
  }

  private period(params: Params): void {
    check_period(this.period_params !== undefined ? this.period_params : params, this.account_timezone ?? null)
  }

  async get(path: string, params: Params): Promise<Record<string, any>> {
    const fixed_identity = /^\p{Nd}{1,40}$/u.test(path) && FIXED_IDENTITY.some(p => dict_eq(params, p))
    // Token identity for the connection screen: only id and name, never other fields.
    const source_identity = (path === 'me' || path === 'app') && dict_eq(params, { fields: 'id,name' })
    // Whether the token identity is a System User of a Business Manager: ids only.
    const system_users = /^\p{Nd}{1,40}\/system_users$/u.test(path) && Object.keys(params).every(k => ['fields', 'limit', 'after'].includes(k)) && params.fields === 'id'
    if (!fixed_identity && !source_identity && !system_users && !/^(?:me\/(?:permissions|adaccounts)|act_\p{Nd}+(?:\/insights|\/campaigns)?)$/u.test(path)) {
      throw new MetaError('invalid_data')
    }
    const allowed = new Set(['fields', 'limit', 'after'])
    if (path.endsWith('/insights')) for (const k of ['level', 'time_increment', 'time_range', 'action_report_time', 'use_unified_attribution_setting']) allowed.add(k)
    if (!is_dict(params) || Object.keys(params).some(k => !allowed.has(k))) throw new MetaError('invalid_data')
    this.period(params)
    if (path !== 'me/permissions' && !this._read_verified) await this.verify_read_only()
    const url = `https://graph.facebook.com/${this.version}/${path}?${urlencode(params)}`
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait_started = clock.monotonic()
      await this.pacer.wait(this.deadline)
      this.metrics.pacing_seconds += clock.monotonic() - wait_started
      const interval = this.pacer.interval
      if (typeof interval === 'number') {
        ;[this.metrics.max_interval_seconds, this.max_interval_float] = pmax([this.metrics.max_interval_seconds, this.max_interval_float], [interval, this.pacer.interval_float ?? false])
      } else {
        this.metrics.max_interval_seconds = 0
        this.max_interval_float = false
      }
      mark_float(this.metrics, 'max_interval_seconds', this.max_interval_float)
      this.period(params)
      this.metrics.requests += 1
      this.metrics.permission_requests += path === 'me/permissions' ? 1 : 0
      const remaining = this.deadline - clock.monotonic()
      if (remaining <= 0) throw new MetaError('timeout')
      let delay: [number, boolean] = [2 ** attempt, false]
      let reason = 'network'
      const http_started = clock.monotonic()
      try {
        // http.client refuses a non-ASCII request line or a non-latin-1 header (ValueError -> invalid_data).
        if (/[^\x00-\x7f]/.test(url) || /[^\x00-\xff]/.test(this.token)) throw new MetaError('invalid_data')
        const timeout = Math.min(30, remaining)
        const controller = new AbortController()
        let failure: unknown = null
        let response: Response | null = null
        const timer = setTimeout(() => controller.abort(), timeout * 1000)
        try {
          response = await transport.fetch(url, {
            method: 'GET', redirect: 'manual', signal: controller.signal,
            headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
          })
        } catch (error) {
          failure = error
        } finally {
          clearTimeout(timer)
        }
        if (response && (response.status < 200 || response.status >= 300)) {
          // HTTPError
          const status = response.status
          const headers = response.headers
          this.pacer.observe(headers, path)
          const body = await read_body(response, 65536, timeout, () => controller.abort())
          let data: any
          try {
            data = dget(loads(body), 'error', {})
          } catch {
            data = {}
          }
          if (!is_dict(data)) data = {}
          const code = dget(data, 'code', null)
          const int_code = typeof code === 'number' && Number.isInteger(code) ? code : null
          log.print(dumps({ event: 'meta_http_error', status, upstream_code: int_code, attempt: attempt + 1 }))
          if (code === 190 || status === 401) throw new MetaError('token')
          // Meta sometimes reports an invalid metadata field/ID as HTTP500.
          // Retrying that unchanged metadata query cannot resolve code100.
          if (fixed_identity && code === 100) throw new MetaError('invalid_data')
          const limited = status === 429 || [4, 17, 32, 613, 80004].includes(code)
          const transient = limited || status >= 500 || dget(data, 'is_transient', null) === true
          if (!transient) throw new MetaError(status === 403 || code === 10 || code === 200 ? 'permission' : 'invalid_data')
          reason = limited ? 'rate_limit' : 'network'
          const retry = header(headers, 'Retry-After', '')
          try {
            delay = pmax(delay, [py_float(retry), true])
          } catch {
            try {
              delay = pmax(delay, [(parsedate_epoch_ms(String(retry)) - clock.now().getTime()) / 1000, true])
            } catch { /* TypeError, ValueError, OverflowError */ }
          }
          if (reason === 'rate_limit') {
            // Do not spend the short request deadline hammering an exhausted quota.
            try {
              const usage = loads(String(header(headers, 'X-Business-Use-Case-Usage', '{}')))
              const estimates: unknown[] = []
              if (is_dict(usage)) {
                for (const items of Object.values(usage)) {
                  if (!Array.isArray(items)) continue
                  for (const item of items) if (is_dict(item)) estimates.push(dget(item, 'estimated_time_to_regain_access', 0))
                }
              }
              const candidates: [number, boolean][] = [delay]
              for (const minutes of estimates) {
                const m = typeof minutes === 'boolean' ? Number(minutes) : minutes
                if (typeof m === 'number' && Number.isFinite(m) && m >= 0) candidates.push([m * 60, !Number.isInteger(m)])
              }
              delay = pmax(...candidates)
            } catch { /* ValueError, TypeError */ }
            const wait = pmax([60, false], delay)
            // Numeric diagnostics only: never log URL, response body, token or account.
            log.print(dumps({ event: 'meta_rate_limit', upstream_code: int_code, retry_seconds: Number.isFinite(delay[0]) ? (wait[1] ? new PyFloat(wait[0]) : wait[0]) : 120 }))
            this.pacer.defer(wait[0])
            throw new MetaError(reason, wait[0], wait[1])
          }
        } else {
          let raw: Uint8Array | null = null
          if (response && !failure) {
            try {
              this.pacer.observe(response.headers, path)
              raw = await read_body(response, MAX_BODY + 1, timeout, () => controller.abort())
            } catch (error) {
              if (error instanceof MetaError) throw error
              failure = error
            }
          }
          if (failure || !raw) {
            // Fixed diagnostic categories only; never stringify upstream errors.
            const cause = ((failure as any)?.cause ?? failure) as any
            const errno = typeof cause?.errno === 'number' ? Math.abs(cause.errno) : null
            log.print(dumps({ event: 'meta_transport_error', type: cause?.name ?? 'OSError', errno, attempt: attempt + 1, seconds: new PyFloat(Math.round((clock.monotonic() - http_started) * 100) / 100) }))
            reason = 'network'
          } else {
            if (raw.length > MAX_BODY) throw new MetaError('invalid_data')
            let result: any
            try { result = loads(raw) } catch { throw new MetaError('invalid_data') }
            if (!is_dict(result) || 'error' in result) throw new MetaError('invalid_data')
            this.period(params)
            return result
          }
        }
      } finally {
        this.metrics.http_seconds += clock.monotonic() - http_started
      }
      if (attempt === 2) throw new MetaError(reason)
      if (clock.monotonic() + delay[0] >= this.deadline) throw new MetaError('timeout')
      this.metrics.retry_seconds += delay[0]
      await clock.sleep(delay[0])
    }
    throw new MetaError('network')
  }

  async *pages(path: string, params: Params): AsyncGenerator<any> {
    const seen = new Set<string>()
    params = { ...params, limit: 100 }
    for (let i = 0; i < 10000; i++) {
      const result = await this.get(path, params)
      if (!Array.isArray(result.data)) throw new MetaError('invalid_data')
      yield* result.data
      const paging = truthy(result.paging) ? result.paging : {}
      if (!is_dict(paging)) throw new MetaError('invalid_data')
      if (!truthy(paging.next)) return
      const cursors = truthy(paging.cursors) ? paging.cursors : {}
      if (!is_dict(cursors)) throw new MetaError('invalid_data')
      const cursor = cursors.after
      if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) throw new MetaError('invalid_data')
      seen.add(cursor)
      params.after = cursor
    }
    throw new MetaError('timeout')
  }
}

export { same_keys }
