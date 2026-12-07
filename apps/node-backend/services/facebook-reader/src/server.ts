// Port of reader/server.py: fixed read operations only. This process is the only Meta credential holder.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, type Server, createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import type { Duplex } from 'node:stream'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MetaClient, MetaError, SOURCE_PATTERN, check_period, clock, log, shared, token_value, type MetaClientOptions, type Params } from './meta.js'
import { begin, lookup, type Run } from './cost_run.js'
import { read_cost_group } from './cost_group.js'
import { describe } from './source_info.js'
import { start_configuration } from './configurator.js'
import {
  PyFloat, days_between, dget, py_strip, ditem, dumps, fromisoformat, is_dict, parse_qsl, truthy, urlencode, urlsplit,
} from './py.js'

export const FIELDS: Record<string, string> = {
  accounts: 'id,name,currency,timezone_name',
  account: 'id,name,currency,timezone_name',
  campaigns: 'id,name,status',
  insights: 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency',
}
/** threading.BoundedSemaphore(4), acquired without blocking. */
export const SLOTS = { size: 4, used: 0 }
// When Meta rejects the expanded Ad->Campaign read (code 100) but the flat read of
// the same Ad succeeds, the expansion itself is unsupported: skip it for a while
// instead of spending one paced request per batch to rediscover it.
export const EXPANSION_RETRY_SECONDS = 6 * 3600
export const ADS_EXPANSION = { unsupported_until: 0.0 }

const D40 = /^\p{Nd}{1,40}$/u
const ACT = /^act_\p{Nd}{1,40}$/u
const HEX64 = /^[a-f0-9]{64}$/
const CURSOR = /^[A-Za-z0-9_=+/.~-]{1,4096}$/

// ---- decimal.Decimal(value) and format(value, 'f') for website_leads ----
interface Dec { sign: number; int: string; exp: number; special?: 'inf' | 'nan' }

function to_decimal(value: unknown): Dec {
  if (typeof value === 'boolean') return { sign: 0, int: value ? '1' : '0', exp: 0 }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { sign: 0, int: '0', exp: 0, special: 'nan' }
    if (!Number.isFinite(value)) return { sign: value < 0 ? 1 : 0, int: '0', exp: 0, special: 'inf' }
    const sign = value < 0 || Object.is(value, -0) ? 1 : 0
    const abs = Math.abs(value)
    if (Number.isInteger(abs)) return { sign, int: BigInt(abs).toString(), exp: 0 }
    let k = 0
    while (!Number.isInteger(abs * 2 ** k)) k++
    if (k > 100) return { sign, int: '1', exp: -k } // exponent alone already fails the check
    return { sign, int: abs.toFixed(k).replace('.', '').replace(/^0+(?=\d)/, ''), exp: -k }
  }
  if (value instanceof PyFloat) return to_decimal(value.v)
  if (typeof value !== 'string') throw new TypeError('conversion from this type to Decimal is not supported')
  const s = py_strip(value.replace(/_/g, ''))
  const m = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s)
  if (m) {
    const whole = m[2] ?? '', frac = m[3] ?? m[4] ?? ''
    const digits = (whole + frac).replace(/^0+(?=\d)/, '') || '0'
    return { sign: m[1] === '-' ? 1 : 0, int: digits, exp: Number(m[5] ?? 0) - frac.length }
  }
  const special = /^([+-])?(?:(inf|infinity)|s?nan\d*)$/i.exec(s)
  if (special) return { sign: special[1] === '-' ? 1 : 0, int: '0', exp: 0, special: special[2] ? 'inf' : 'nan' }
  throw new Error('InvalidOperation')
}

function format_f(d: Dec): string {
  let { int, exp } = d
  if (int === '0' && exp > 0) exp = 0
  const leftdigits = exp + int.length
  const dot = leftdigits
  let intpart: string, fracpart: string
  if (dot < 0) { intpart = '0'; fracpart = '0'.repeat(-dot) + int }
  else if (dot > int.length) { intpart = int + '0'.repeat(dot - int.length); fracpart = '' }
  else { intpart = int.slice(0, dot) || '0'; fracpart = int.slice(dot) }
  return (d.sign ? '-' : '') + intpart + (fracpart ? '.' + fracpart : '')
}

export function website_leads(row: Record<string, any>, action_type = 'offsite_conversion.fb_pixel_lead'): string {
  const actions = dget(row, 'actions', [])
  if (!Array.isArray(actions)) throw new MetaError('invalid_data')
  let found: Dec | null = null
  for (const action of actions) {
    if (!is_dict(action) || typeof action.action_type !== 'string') throw new MetaError('invalid_data')
    if (action.action_type !== action_type) continue
    try {
      const value = to_decimal(ditem(action, 'value'))
      const nonzero = value.int !== '0'
      if (value.special || (value.sign && nonzero) || (nonzero && value.int.length + value.exp > 18) || value.exp < -6 || found !== null) throw new Error('ValueError')
      found = value
    } catch {
      throw new MetaError('invalid_data')
    }
  }
  return format_f(found ?? { sign: 0, int: '0', exp: 0 })
}

export function revision(token: string): string {
  const key = readFileSync('/run/tls/server.key')
  return createHmac('sha256', key).update(Buffer.from(token, 'utf8')).digest('hex')
}

function compare_digest(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export type Query = Record<string, string>

export function operation(target: string): [string, Query, string, Params] {
  if (target.length > 8192 || target.split('?', 1)[0].includes('%')) throw new MetaError('invalid_data')
  const url = urlsplit(target)
  if (url.scheme || url.netloc || url.fragment) throw new MetaError('invalid_data')
  const pairs = parse_qsl(url.query, true)
  const query: Query = Object.create(null)
  for (const [k, v] of pairs) query[k] = v
  const keys = Object.keys(query)
  if (keys.length !== pairs.length) throw new MetaError('invalid_data')
  const has = (k: string) => Object.prototype.hasOwnProperty.call(query, k)
  const match = new RegExp(`^/v1/(?:${SOURCE_PATTERN})/(status|accounts|account|campaigns|insights|account-insights|cost-group|cost-run|source-info|ads-identity|ads-identities)$`).exec(url.path)
  if (!match) throw new MetaError('invalid_data')
  let kind = match[1]
  if (kind === 'cost-run' || kind === 'source-info') {
    if (keys.length !== 1 || !has('revision') || !HEX64.test(query.revision)) throw new MetaError('invalid_data')
    return [kind, query, '', {}]
  }
  if (kind === 'cost-group') {
    const accounts = (has('accounts') ? query.accounts : '').split(',')
    const rest = keys.filter(k => k !== 'run')
    const expected = ['accounts', 'from', 'to', 'revision']
    if (rest.length !== expected.length || !expected.every(k => rest.includes(k)) || !(accounts.length >= 1 && accounts.length <= 3)
        || (has('run') && !/^[a-f0-9]{32}$/.test(query.run))
        || new Set(accounts).size !== accounts.length
        || accounts.some(value => !ACT.test(value))
        || !HEX64.test(has('revision') ? query.revision : '')) {
      throw new MetaError('invalid_data')
    }
    const [, , , params] = operation('/v1/legacy/insights?' + urlencode({ account: accounts[0], from: query.from, to: query.to }))
    return [kind, query, '', params]
  }
  if (kind === 'ads-identities') {
    const ads = (has('ads') ? query.ads : '').split(',')
    if (keys.some(k => k !== 'ads' && k !== 'revision') || !(ads.length >= 1 && ads.length <= 20) || new Set(ads).size !== ads.length
        || ads.some(value => !D40.test(value))
        || (has('revision') && !HEX64.test(query.revision))) {
      throw new MetaError('invalid_data')
    }
    return [kind, query, '', {}]
  }
  if (kind === 'ads-identity') {
    if (keys.some(k => !['ad', 'campaign', 'revision'].includes(k)) || !(truthy(query.ad) || truthy(query.campaign))) throw new MetaError('invalid_data')
    if (['ad', 'campaign'].some(k => has(k) && !D40.test(query[k]))) throw new MetaError('invalid_data')
    if (has('revision') && !HEX64.test(query.revision)) throw new MetaError('invalid_data')
    return [kind, query, '', {}]
  }
  const combined = kind === 'account-insights'
  if (combined) kind = 'insights'
  const permitted = new Set(['revision'])
  if (['accounts', 'campaigns', 'insights'].includes(kind)) permitted.add('cursor')
  if (['account', 'campaigns', 'insights'].includes(kind)) permitted.add('account')
  if (kind === 'insights') for (const k of ['from', 'to', 'metric']) permitted.add(k)
  if (combined && has('cursor')) throw new MetaError('invalid_data')
  if (keys.some(k => !permitted.has(k))) throw new MetaError('invalid_data')
  if (has('metric') && !['website_lead', 'website_registration'].includes(query.metric)) throw new MetaError('invalid_data')
  if (truthy(query.revision) && !HEX64.test(query.revision)) throw new MetaError('invalid_data')
  if (has('cursor') && !CURSOR.test(query.cursor)) throw new MetaError('invalid_data')
  if (['account', 'campaigns', 'insights'].includes(kind) && !ACT.test(has('account') ? query.account : '')) throw new MetaError('invalid_data')
  const params: Params = kind !== 'status' ? { fields: FIELDS[kind] } : {}
  // Fixed, bounded page size: fewer round trips without widening fields or permissions.
  if (['accounts', 'campaigns', 'insights'].includes(kind)) params.limit = 500
  if (has('cursor')) params.after = query.cursor
  if (kind === 'insights') {
    let start: string, end: string
    try {
      start = fromisoformat(ditem(query, 'from')); end = fromisoformat(ditem(query, 'to'))
      const days = days_between(start, end)
      if (!(days >= 0 && days <= 30)) throw new Error('ValueError')
    } catch {
      throw new MetaError('invalid_data')
    }
    params.level = 'campaign'
    params.time_increment = 1
    params.time_range = dumps({ since: start, until: end })
    if (['website_lead', 'website_registration'].includes(query.metric)) {
      params.fields = FIELDS[kind] + ',actions'
      params.action_report_time = 'impression'
      params.use_unified_attribution_setting = 'true'
    }
  }
  let path = kind === 'accounts' ? 'me/adaccounts' : has('account') ? query.account : ''
  if (kind === 'campaigns' || kind === 'insights') path += '/' + kind
  return [combined ? 'account-insights' : kind, query, path, params]
}

export function source_of(target: string): string {
  // ADR-0080 phase 2: the source is the fixed path segment; operation() validated it.
  return urlsplit(target).path.split('/')[2]
}

/** Collaborators server.py looks up at call time (patched in tests only). */
export const deps = {
  token_value: (source?: string): string => token_value(source),
  revision: (token: string): string => revision(token),
  MetaClient: (options: MetaClientOptions): MetaClient => new MetaClient(options),
}

function timing(client: MetaClient): unknown {
  return is_dict(client.metrics) ? client.metrics : {}
}

export async function dispatch(target: string): Promise<Record<string, unknown>> {
  let [kind, query, path, params] = operation(target)
  check_period(params)
  const source = source_of(target)
  const stored = () => deps.token_value(source)
  const token = stored()
  if (!token) throw new MetaError('not_configured')
  const current = deps.revision(token)
  if (truthy(query.revision) && !compare_digest(query.revision, current)) throw new MetaError('revision')
  // Permission + data may each wait 60s under Meta usage headers. Keep the
  // request bounded, but do not force a retry before that legal wait can end.
  const combined = kind === 'account-insights'
  if (combined) kind = 'insights'
  // A batch amortizes the same paced requests over up to 20 identities. Give
  // it time to share the existing budget with CPQC without raising the rate.
  const seconds = kind === 'cost-group' ? 500 : kind === 'cost-run' || kind === 'source-info' ? 300 : kind === 'ads-identities' ? 590 : combined ? 190 : 128
  const client = deps.MetaClient({ token, deadline: clock.monotonic() + seconds })
  client.period_params = params
  let run: Run | null = null
  if (kind === 'cost-group' && 'run' in query) {
    // ADR-0078: ads_read was verified when this run began; CRM verifies again before publication.
    run = lookup(query.run, current)
    client._read_verified = true
  } else {
    await client.verify_read_only()
  }
  if (kind === 'cost-run') return begin(client, token, current)
  if (kind === 'source-info') return describe(client, token, current, deps.revision, stored)
  if (kind === 'cost-group') return read_cost_group(client, query, params, token, current, deps.revision, stored, { run })
  if (kind === 'ads-identities') {
    const requested = query.ads.split(',')
    const data: Record<string, string>[] = [], errors: Record<string, string>[] = []
    const campaigns = new Map<string, any>()
    let expanded = clock.monotonic() >= ADS_EXPANSION.unsupported_until
    for (let index = 0; index < requested.length; index++) {
      const ad_id = requested[index]
      let probed = false
      try {
        // Marketing IDs in this source reject Graph's multi-ID root.
        // Expand the linked campaign on each fixed Ad GET when supported.
        // Fall back to the verified flat path once per batch if unsupported.
        let ad: any
        if (expanded) {
          try {
            ad = await client.get(ad_id, { fields: 'id,account_id,campaign_id,campaign{id,account_id,name}' })
          } catch (error) {
            if (!(error instanceof MetaError) || error.code !== 'invalid_data') throw error
            expanded = false
            probed = true
          }
        }
        if (!expanded) {
          ad = await client.get(ad_id, { fields: 'id,account_id,campaign_id' })
          if (probed) {
            // Same Ad, flat read accepted: the expansion, not the ID, was rejected.
            ADS_EXPANSION.unsupported_until = clock.monotonic() + EXPANSION_RETRY_SECONDS
            log.print(dumps({ event: 'ads_expansion_unsupported', retry_seconds: EXPANSION_RETRY_SECONDS }))
          }
        }
        if (!is_dict(ad) || ad.id !== ad_id
            || typeof ad.account_id !== 'string' || !D40.test(ad.account_id)
            || typeof ad.campaign_id !== 'string' || !D40.test(ad.campaign_id)) {
          throw new MetaError('invalid_data')
        }
        const campaign_id: string = ad.campaign_id
        let campaign: any
        if (expanded) campaign = dget(ad, 'campaign')
        else {
          if (!campaigns.has(campaign_id)) campaigns.set(campaign_id, await client.get(campaign_id, { fields: 'id,account_id,name' }))
          campaign = campaigns.get(campaign_id)
        }
        if (!is_dict(campaign) || campaign.account_id !== ad.account_id
            || campaign.id !== campaign_id || typeof campaign.name !== 'string'
            || campaign.name.includes(token)) throw new MetaError('invalid_data')
        data.push({ ad_id, campaign_id, account_id: 'act_' + ad.account_id, campaign_name: campaign.name })
      } catch (error) {
        if (!(error instanceof MetaError)) throw error
        const code = ['permission', 'invalid_data', 'rate_limit', 'network', 'timeout', 'token'].includes(error.code) ? error.code : 'invalid_data'
        if (code === 'permission' || code === 'invalid_data') {
          errors.push({ ad_id, code })
        } else {
          for (const remaining of requested.slice(index)) errors.push({ ad_id: remaining, code })
          break
        }
      }
    }
    if (deps.revision(stored()) !== current) throw new MetaError('revision')
    return { revision: current, data, errors, timing: client.metrics }
  }
  if (kind === 'ads-identity') {
    const ad = truthy(query.ad) ? await client.get(query.ad, { fields: 'id,account_id,campaign_id' }) : null
    const campaign_id = is_dict(ad) ? dget(ad, 'campaign_id') : (query.campaign ?? null)
    if (typeof campaign_id !== 'string' || !D40.test(campaign_id)) throw new MetaError('invalid_data')
    if (truthy(ad) && (dget(ad, 'id') !== query.ad || ('campaign' in query ? query.campaign : campaign_id) !== campaign_id)) throw new MetaError('invalid_data')
    const campaign = await client.get(campaign_id, { fields: 'id,account_id,name' })
    if (!is_dict(campaign) || campaign.id !== campaign_id || typeof campaign.name !== 'string') throw new MetaError('invalid_data')
    const account_id = dget(campaign, 'account_id')
    if (typeof account_id !== 'string' || !D40.test(account_id) || (truthy(ad) && dget(ad, 'account_id') !== account_id)) throw new MetaError('invalid_data')
    if (campaign.name.includes(token) || deps.revision(stored()) !== current) throw new MetaError('revision')
    return { revision: current, data: { ad_id: query.ad ?? '', campaign_id, account_id: 'act_' + account_id, campaign_name: campaign.name }, timing: client.metrics }
  }
  if (kind === 'status') {
    if (deps.revision(stored()) !== current) throw new MetaError('revision')
    return { configured: true, source_id: source, revision: current, timing: timing(client) }
  }
  let account: any = combined ? await client.get(query.account, { fields: FIELDS.account }) : null
  if (kind === 'insights') {
    if (account === null) account = await client.get(query.account, { fields: FIELDS.account })
    client.account_timezone = ditem(account, 'timezone_name')
    check_period(params, client.account_timezone ?? null)
  }
  const raw = await client.get(path, params)
  const fields = FIELDS[kind].split(',')
  const clean = (row: unknown): Record<string, string> => {
    if (!is_dict(row) || fields.some(k => !(k in row) || typeof row[k] !== 'string')) throw new MetaError('invalid_data')
    // No secret reflection, even in a malformed upstream error/success body.
    if (fields.some(k => row[k].includes(token))) throw new MetaError('invalid_data')
    const cleaned: Record<string, string> = Object.fromEntries(fields.map(k => [k, row[k]]))
    if (kind === 'insights' && ['website_lead', 'website_registration'].includes(query.metric)) {
      const action_type = query.metric === 'website_registration' ? 'offsite_conversion.fb_pixel_complete_registration' : 'offsite_conversion.fb_pixel_lead'
      cleaned.website_leads = website_leads(row, action_type)
    }
    return cleaned
  }
  let result: Record<string, unknown>
  if (kind === 'account') result = { data: clean(raw) }
  else {
    if (!Array.isArray(dget(raw, 'data'))) throw new MetaError('invalid_data')
    const paging = truthy(dget(raw, 'paging')) ? raw.paging : {}
    if (!is_dict(paging)) throw new MetaError('invalid_data')
    let cursor: string | null = null
    if (truthy(dget(paging, 'next'))) {
      cursor = dget(truthy(dget(paging, 'cursors')) ? paging.cursors : {}, 'after')
      if (typeof cursor !== 'string' || !CURSOR.test(cursor) || cursor.includes(token)) throw new MetaError('invalid_data')
    }
    result = { data: raw.data.map(clean), cursor }
  }
  if (deps.revision(stored()) !== current) throw new MetaError('revision')
  if (combined) {
    const keys = FIELDS.account.split(',')
    if (!is_dict(account) || keys.some(k => typeof account[k] !== 'string' || account[k].includes(token))) throw new MetaError('invalid_data')
    result.account = Object.fromEntries(keys.map(k => [k, account[k]]))
  }
  return { ...result, revision: current, timing: timing(client) }
}

// ---------------- HTTP ----------------

export const server_version = 'FacebookReader'
const OVERRIDES = new Set(['x-http-method-override', 'x-method-override', 'x-http-method'])

export type Reply = (status: number, data: unknown) => void

/** The request as BaseHTTPRequestHandler sees it. */
export interface Request {
  method: string
  /** self.path */
  path: string
  /** Header names in arrival order. */
  names: string[]
  header(name: string): string | undefined
  count(name: string): number
  body(length: number): Promise<Buffer>
}

export interface Handler {
  do_GET(request: Request, reply: Reply): Promise<void> | void
  do_POST(request: Request, reply: Reply): Promise<void> | void
  denied(request: Request, reply: Reply): void
}

export const Handler: Handler = {
  async do_GET(request, reply) {
    if (request.names.some(key => ['content-length', 'transfer-encoding', ...OVERRIDES].includes(key.toLowerCase()))) {
      return reply(400, { code: 'invalid_data' })
    }
    // ADR-0144: the last usage Meta reported; answered from memory, no Meta request, no token.
    if (request.path === '/v1/usage') {
      const pacer = shared.PACER
      return reply(200, pacer.snapshot ? pacer.snapshot() : { measured_at: null, app: null, business: null, ad_account: null, interval: pacer.interval, wait_until: null, accounts: [] })
    }
    if (SLOTS.used >= SLOTS.size) return reply(429, { code: 'rate_limit' })
    SLOTS.used++
    try {
      reply(200, await dispatch(request.path))
    } catch (error) {
      if (error instanceof MetaError) reply(error.code === 'revision' ? 409 : 502, { code: error.code, retry_after: error.retry_after_json })
      else reply(502, { code: 'internal' })
    } finally {
      SLOTS.used--
    }
  },
  do_POST(request, reply) { this.denied(request, reply) },
  denied(_request, reply) { reply(405, { code: 'read_only' }) },
}

const DENIED = new Set(['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'TRACE', 'CONNECT'])

function response_bytes(status: number, data: unknown): { body: Buffer; headers: [string, string][] } {
  const body = Buffer.from(dumps(data))
  return {
    body,
    headers: [['Server', server_version], ['Content-Type', 'application/json'], ['Content-Length', String(body.length)], ['Cache-Control', 'no-store'], ['Connection', 'close']],
  }
}

/** Raw response on a socket (CONNECT and malformed requests never reach a ServerResponse). */
function raw_reply(socket: Duplex, status: number, data: unknown): void {
  const { body, headers } = response_bytes(status, data)
  const reason = status === 405 ? 'Method Not Allowed' : status === 400 ? 'Bad Request' : 'Error'
  socket.end(`HTTP/1.1 ${status} ${reason}\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}Date: ${new Date().toUTCString()}\r\n\r\n` + body.toString('latin1'), 'latin1')
}

function to_request(req: IncomingMessage): Request {
  let path = req.url ?? ''
  // http.server: a target starting with '//' is collapsed to one '/'.
  if (path.startsWith('//')) path = '/' + path.replace(/^\/+/, '')
  const raw = req.rawHeaders
  const names = raw.filter((_, i) => i % 2 === 0)
  return {
    method: req.method ?? '',
    path,
    names,
    header: name => {
      for (let i = 0; i < raw.length; i += 2) if (raw[i].toLowerCase() === name.toLowerCase()) return raw[i + 1]
      return undefined
    },
    count: name => names.filter(n => n.toLowerCase() === name.toLowerCase()).length,
    body: length => new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (chunk: Buffer) => { if (size < length) chunks.push(chunk); size += chunk.length })
      req.on('end', () => resolve(Buffer.concat(chunks).subarray(0, length)))
      req.on('error', reject)
    }),
  }
}

export function request_listener(handler: Handler, failed = 'reader_request_failed') {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const reply: Reply = (status, data) => {
      if (res.headersSent) return
      const { body, headers } = response_bytes(status, data)
      res.statusCode = status
      for (const [k, v] of headers) res.setHeader(k, v)
      res.end(body)
    }
    const request = to_request(req)
    const run = async () => {
      if (request.method === 'GET') await handler.do_GET(request, reply)
      else if (request.method === 'POST') await handler.do_POST(request, reply)
      else if (DENIED.has(request.method)) handler.denied(request, reply)
      else reply(501, { code: 'invalid_data' })
    }
    run().catch(() => {
      // Never emit request bodies, headers or exception locals to container logs.
      log.print(failed)
      res.destroy()
    })
  }
}

/** Attaches the listener and the BaseHTTPRequestHandler edge cases (CONNECT, malformed requests). */
export function attach(server: Server, handler: Handler, failed = 'reader_request_failed'): Server {
  server.on('request', request_listener(handler, failed))
  server.on('connect', (_req: IncomingMessage, socket: Duplex) => raw_reply(socket, 405, { code: 'read_only' }))
  server.on('clientError', (_error: Error, socket: Duplex) => {
    if ((socket as any).writable) raw_reply(socket, 400, { code: 'invalid_data' })
    else socket.destroy()
  })
  return server
}

export interface TLSFiles { cert: string; key: string; ca: string }

export function tls_files(directory: string): TLSFiles {
  return { cert: join(directory, 'server.crt'), key: join(directory, 'server.key'), ca: join(directory, 'ca.crt') }
}

/** TLSHTTPServer: mTLS (client certificate required), TLS >= 1.2, socket timeout `seconds`. */
export function TLSHTTPServer(files: TLSFiles, handler: Handler, seconds = 5, failed = 'reader_request_failed'): Server {
  const server = createHttpsServer({
    cert: readFileSync(files.cert), key: readFileSync(files.key), ca: readFileSync(files.ca),
    requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2', handshakeTimeout: seconds * 1000,
  })
  server.headersTimeout = seconds * 1000
  server.requestTimeout = seconds * 1000
  server.on('tlsClientError', () => { /* handshake refused: nothing logged */ })
  return attach(server, handler, failed)
}

/** Plain HTTP with the same handler (tests only). */
export function plain_server(handler: Handler): Server {
  return attach(createHttpServer(), handler)
}

export function serve(port: number, handler: Handler, directory: string, seconds = 5): Server {
  const server = TLSHTTPServer(tls_files(directory), handler, seconds)
  server.listen(port, '0.0.0.0')
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start_configuration(Handler, serve, revision, deps.MetaClient)
  serve(8443, Handler, '/run/tls')
}
