// Shopee reader (ADR-0149, docs/architecture/shopee-reader-contract.md): mTLS, no database, fixed read-only
// operations per Team source. Same shape as services/google-ads-reader (ADR-0091).
//
// Port 8443 (GET): /v1/<source>/status | /auth-link?redirect= | /authorize?code=&shop_id=|main_account_id=
//                  | /costs?shop=&from=&to= | /orders?shop=&from=&to=          (all take ?revision=)
// Port 8444 (POST, separate certificate dir): /configuration/status | challenge | rotate | restore | remove
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt, timingSafeEqual, type KeyObject } from 'node:crypto'
import { readFileSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { type IncomingMessage, type Server, type ServerResponse, createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { basename, dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { pathToFileURL } from 'node:url'
import {
  Lock, MAX_COST_DAYS, MAX_ORDER_DAYS, PATHS, SHOP_ID, SOURCE_PATTERN, ShopeeClient, ShopeeError, canonical, classify, clock,
  https_transport, list_shops, parse_record, read_record, read_token, revision, shop_view, shop_views, source_path, today_in, tokens_dir,
  write_secret, zone_of, type SourceRecord, type Transport,
} from './shopee.js'
import { b64decode_strict, days_between, dumps, fromisoformat, is_dict, loads, parse_qsl, py_len, same_keys, token_urlsafe, truthy, urlsplit, uuid_str } from './py.js'

export { Lock, write_secret }

/** threading.BoundedSemaphore(2), acquired without blocking. */
export const SLOTS = { size: 2, used: 0 }
export const TRANSPORT: { send: Transport } = { send: https_transport } // replaced by fakes in tests only

/** print(..., flush=True) */
export const log = { print: (line: string): void => { process.stdout.write(line + '\n') } }

export function client_for(record: SourceRecord, source: string, seconds: number): ShopeeClient {
  return new ShopeeClient(record, source, clock.monotonic() + seconds, TRANSPORT.send)
}

// ---------------- Data API ----------------

export type Query = Record<string, string>
const KINDS = 'status|auth-link|authorize|costs|orders'

export function parse_target(target: string): [string, string, Query] {
  if (target.length > 2048 || target.split('?', 1)[0].includes('%')) throw new ShopeeError('invalid_data')
  let url
  try { url = urlsplit(target) } catch { throw new ShopeeError('invalid_data') }
  if (url.scheme || url.netloc || url.fragment) throw new ShopeeError('invalid_data')
  const match = new RegExp(`^/v1/(${SOURCE_PATTERN})/(${KINDS})$`).exec(url.path)
  if (!match) throw new ShopeeError('invalid_data')
  let pairs: [string, string][]
  try { pairs = parse_qsl(url.query, Boolean(url.query)) } catch { throw new ShopeeError('invalid_data') }
  const query: Query = Object.create(null)
  for (const [k, v] of pairs) query[k] = v
  if (Object.keys(query).length !== pairs.length) throw new ShopeeError('invalid_data')
  const has = (k: string) => Object.prototype.hasOwnProperty.call(query, k)
  const [, source, kind] = match
  const extra: Record<string, string[]> = {
    status: [], 'auth-link': ['redirect'], authorize: ['code', 'shop_id', 'main_account_id'], costs: ['shop', 'from', 'to'], orders: ['shop', 'from', 'to'],
  }
  const allowed = new Set(['revision', ...extra[kind]])
  if (Object.keys(query).some(k => !allowed.has(k)) || (has('revision') && !/^[a-f0-9]{64}$/.test(query.revision))) throw new ShopeeError('invalid_data')
  const rest = Object.keys(query).filter(k => k !== 'revision')
  if (kind === 'auth-link' && !same_keys(rest, ['redirect'])) throw new ShopeeError('invalid_data')
  if (kind === 'authorize') {
    if (!(same_keys(rest, ['code', 'shop_id']) || same_keys(rest, ['code', 'main_account_id']))) throw new ShopeeError('invalid_data')
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(query.code)) throw new ShopeeError('invalid_data')
    if (!SHOP_ID.test(has('shop_id') ? query.shop_id : query.main_account_id)) throw new ShopeeError('invalid_data')
  }
  if (kind === 'costs' || kind === 'orders') {
    if (!same_keys(rest, ['shop', 'from', 'to']) || !SHOP_ID.test(query.shop)) throw new ShopeeError('invalid_data')
    let start: string, end: string
    try {
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(query.from) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(query.to)) throw new Error()
      start = fromisoformat(query.from); end = fromisoformat(query.to)
    } catch {
      throw new ShopeeError('invalid_data')
    }
    const days = days_between(start, end)
    if (!(days >= 0 && days <= (kind === 'costs' ? MAX_COST_DAYS : MAX_ORDER_DAYS))) throw new ShopeeError('invalid_data')
    query.start = start
    query.end = end
  }
  return [source, kind, query]
}

function compare_digest(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Everything secret the reader holds for one source: the partner_key and every shop token. */
export function secrets_of(source: string, record: SourceRecord): string[] {
  const out = [record.partner_key]
  for (const shop of list_shops(source)) {
    const token = read_token(source, shop)
    if (token) out.push(token.access_token, token.refresh_token)
  }
  return out.filter(s => typeof s === 'string' && s.length >= 8)
}

/** Never reflect key material: refuse any answer that carries the partner_key or a token. */
export function assert_no_secret(result: unknown, secrets: string[]): void {
  const text = dumps(result)
  if (secrets.some(s => text.includes(s))) throw new ShopeeError('invalid_data')
}

export async function dispatch(target: string): Promise<Record<string, unknown>> {
  const [source, kind, query] = parse_target(target)
  const record = read_record(source)
  if (!record) throw new ShopeeError('not_configured')
  const current = revision(record)
  if (truthy(query.revision) && !compare_digest(query.revision, current)) throw new ShopeeError('revision')
  const client = client_for(record, source, 120)
  let result: Record<string, unknown>
  if (kind === 'status') {
    result = { configured: true, partner_id: record.partner_id, environment: record.environment, shops: shop_views(record, source) }
  } else if (kind === 'auth-link') {
    result = { url: client.auth_link(query.redirect) }
  } else if (kind === 'authorize') {
    result = { shops: await client.authorize(query.code, query.shop_id ? { shop_id: query.shop_id } : { main_account_id: query.main_account_id }) }
  } else {
    if (!list_shops(source).includes(query.shop)) throw new ShopeeError('permission') // only shops this Team authorized
    const token = read_token(source, query.shop)
    if (!token) throw new ShopeeError('permission')
    if (query.end > today_in(zone_of(token.region))) throw new ShopeeError('invalid_data')
    result = kind === 'costs' ? await client.costs(query.shop, query.start, query.end) : await client.orders(query.shop, query.start, query.end)
  }
  // Never splice pages from two keys; never reflect key material.
  if (revision(read_record(source)) !== current) throw new ShopeeError('revision')
  assert_no_secret(result, secrets_of(source, record))
  return { ...result, revision: current, operations: client.operations }
}

// ---------------- Configuration API ----------------

function with_name(path: string, name: string): string { return join(dirname(path), name) }
function unlink_missing_ok(path: string): void {
  try { unlinkSync(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

export function previous_path(source: string): string {
  const path = source_path(source)
  return with_name(path, basename(path) + '.previous')
}

export function read_previous(source: string): SourceRecord | null {
  let raw: string
  try { raw = readFileSync(previous_path(source), 'utf8') } catch { return null }
  try { return parse_record(raw) } catch { return null }
}

export function unpack(value: unknown, maximum: number): Buffer {
  if (typeof value !== 'string' || py_len(value) > maximum * 2) throw new ShopeeError('invalid_data')
  let raw: Buffer
  try {
    raw = b64decode_strict(value)
  } catch {
    throw new ShopeeError('invalid_data')
  }
  if (raw.length > maximum) throw new ShopeeError('invalid_data')
  return raw
}

interface Pending { actor: string; revision: string; source: string; expires: number }

export class Configuration {
  key: KeyObject
  public_key: KeyObject
  pending: Record<string, Pending> = {}
  issued: Record<string, number[]> = {}
  rotated: Record<string, number> = {}
  lock = new Lock()

  constructor() {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072, publicExponent: 65537 })
    this.key = pair.privateKey
    this.public_key = pair.publicKey
  }

  state(source: string) {
    const record = read_record(source), previous = read_previous(source)
    let saved: number | null = null
    if (previous) {
      try { saved = Math.trunc(statSync(previous_path(source)).mtimeMs / 1000) } catch { saved = null }
    }
    return {
      configured: Boolean(record), revision: revision(record), source,
      partner_id: record ? record.partner_id : null, environment: record ? record.environment : null,
      previous: { configured: Boolean(previous), revision: previous ? revision(previous) : null, partner_id: previous ? previous.partner_id : null, saved_at: saved },
    }
  }

  private filter_pending(keep: (item: Pending) => boolean): void {
    this.pending = Object.fromEntries(Object.entries(this.pending).filter(([, v]) => keep(v)))
  }

  /**
   * A new key is checked against Shopee when a shop of the same app holds a live access token: one
   * get_shop_info signed with the new key (a read; no refresh token is spent). With no such shop the key
   * is checked at the next authorization. Returns the shops as `status` lists them.
   */
  async verified(record: SourceRecord, source: string) {
    const client = client_for(record, source, 25)
    for (const shop of list_shops(source)) {
      const token = read_token(source, shop)
      if (!token || token.partner_id !== record.partner_id || shop_view(record, shop, token).state !== 'ok') continue
      if (token.access_expires_at - clock.time() < 60) continue
      const [status, data] = await client.send('GET', PATHS.shop_info, { access_token: token.access_token, shop_id: shop }, {})
      const kind = classify(status, data)
      if (kind === 'ok' || kind === 'token_expired') break
      throw new ShopeeError(kind)
    }
    return shop_views(record, source)
  }

  async challenge(actor: string, source: string) {
    const now = clock.monotonic()
    await this.lock.acquire()
    try {
      this.filter_pending(v => v.expires > now)
      const recent = (this.issued[actor] ?? []).filter(t => now - t < 60)
      if (recent.length >= 4 || Object.keys(this.pending).length >= 16) throw new ShopeeError('rate_limited', 60)
      this.issued[actor] = [...recent, now]
      const nonce = token_urlsafe(32)
      const current = this.state(source).revision
      this.pending[nonce] = { actor, revision: current, source, expires: now + 300 }
      const der = this.public_key.export({ type: 'spki', format: 'der' })
      return { nonce, revision: current, public_key: der.toString('base64'), expires_in: 300 }
    } finally {
      this.lock.release()
    }
  }

  /** Save a new app key. Shop tokens are kept: changing the partner_key does not lose authorizations. */
  async rotate(actor: string, envelope: unknown, source: string) {
    if (!is_dict(envelope) || !same_keys(Object.keys(envelope), ['nonce', 'key', 'iv', 'ciphertext'])) throw new ShopeeError('invalid_data')
    const nonce = envelope.nonce
    if (typeof nonce !== 'string' || py_len(nonce) > 64) throw new ShopeeError('invalid_data')
    if (!this.lock.try_acquire()) throw new ShopeeError('rate_limited', 60)
    try {
      const item = Object.prototype.hasOwnProperty.call(this.pending, nonce) ? this.pending[nonce] : null
      delete this.pending[nonce]
      if (!item || item.actor !== actor || item.source !== source || item.expires <= clock.monotonic()) throw new ShopeeError('revision')
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new ShopeeError('rate_limited', 60)
      if (item.revision !== this.state(source).revision) throw new ShopeeError('revision')
      let record: SourceRecord
      try {
        const aes = privateDecrypt({ key: this.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, unpack(envelope.key, 384))
        const iv = unpack(envelope.iv, 12)
        if (aes.length !== 32 || iv.length !== 12) throw new Error('ValueError')
        const sealed = unpack(envelope.ciphertext, 16000)
        if (sealed.length < 16) throw new Error('InvalidTag')
        const decipher = createDecipheriv('aes-256-gcm', aes, iv)
        decipher.setAAD(Buffer.from(nonce, 'utf8'))
        decipher.setAuthTag(sealed.subarray(sealed.length - 16))
        const payload = loads(Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]))
        if (!is_dict(payload) || !same_keys(Object.keys(payload), ['partner_id', 'partner_key', 'environment', 'revision', 'source', 'actor'])) throw new Error('ValueError')
        if (payload.revision !== item.revision || payload.source !== source || payload.actor !== actor) throw new Error('ValueError')
        // The form may send the partner_id as typed (a string of digits).
        const partner_id = typeof payload.partner_id === 'string' && /^\s*[1-9][0-9]{0,15}\s*$/.test(payload.partner_id) ? Number(payload.partner_id.trim()) : payload.partner_id
        const partner_key = typeof payload.partner_key === 'string' ? payload.partner_key.trim() : payload.partner_key
        record = parse_record({ partner_id, partner_key, environment: payload.environment })
      } catch {
        throw new ShopeeError('invalid_data')
      }
      this.rotated[actor] = clock.monotonic()
      const shops = await this.verified(record, source)
      if (item.revision !== this.state(source).revision) throw new ShopeeError('revision')
      const current = read_record(source)
      if (current && canonical(current) !== canonical(record)) write_secret(previous_path(source), canonical(current)) // keep one previous key
      if (!current || canonical(current) !== canonical(record)) write_secret(source_path(source), canonical(record))
      return { ...this.state(source), shops }
    } finally {
      this.lock.release()
    }
  }

  async restore(actor: string, source: string) {
    if (!this.lock.try_acquire()) throw new ShopeeError('rate_limited', 60)
    try {
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new ShopeeError('rate_limited', 60)
      const previous = read_previous(source), current = read_record(source)
      if (!previous) throw new ShopeeError('not_configured')
      this.rotated[actor] = clock.monotonic()
      const shops = await this.verified(previous, source)
      const following = with_name(previous_path(source), basename(previous_path(source)) + '.next')
      if (current) write_secret(following, canonical(current))
      try {
        write_secret(source_path(source), canonical(previous))
        if (current) renameSync(following, previous_path(source))
      } finally {
        unlink_missing_ok(following)
      }
      this.filter_pending(v => v.source !== source)
      return { ...this.state(source), shops }
    } finally {
      this.lock.release()
    }
  }

  /** Remove the app key, the previous key and every shop token of this source. */
  async remove(_actor: string, source: string) {
    await this.lock.acquire()
    try {
      this.filter_pending(v => v.source !== source)
      unlink_missing_ok(source_path(source))
      unlink_missing_ok(previous_path(source))
      rmSync(tokens_dir(source), { recursive: true, force: true })
      return this.state(source)
    } finally {
      this.lock.release()
    }
  }

  async dispatch(target: string, body: unknown) {
    if (!is_dict(body)) throw new ShopeeError('invalid_data')
    let actor: string
    try {
      actor = uuid_str(Object.prototype.hasOwnProperty.call(body, 'actor') ? body.actor : '')
    } catch {
      throw new ShopeeError('invalid_data')
    }
    const source = Object.prototype.hasOwnProperty.call(body, 'source') ? body.source : null
    if (typeof source !== 'string' || !new RegExp(`^(?:${SOURCE_PATTERN})$`).test(source)) throw new ShopeeError('invalid_data')
    const keys = Object.keys(body)
    if (target === '/configuration/status' && same_keys(keys, ['actor', 'source'])) return this.state(source)
    if (target === '/configuration/challenge' && same_keys(keys, ['actor', 'source'])) return this.challenge(actor, source)
    if (target === '/configuration/rotate' && same_keys(keys, ['actor', 'source', 'envelope'])) return this.rotate(actor, body.envelope, source)
    if (target === '/configuration/restore' && same_keys(keys, ['actor', 'source'])) return this.restore(actor, source)
    if (target === '/configuration/remove' && same_keys(keys, ['actor', 'source'])) return this.remove(actor, source)
    throw new ShopeeError('invalid_data')
  }
}

// ---------------- HTTP ----------------

export const server_version = 'ShopeeReader'
const OVERRIDES = ['transfer-encoding', 'x-http-method-override', 'x-method-override', 'x-http-method']

export type Reply = (status: number, data: unknown) => void

/** `{error}` per the contract; `code` carries the same value for the reader client shared with Google. */
export function error_body(code: string, retry_after?: number): Record<string, unknown> {
  return retry_after === undefined ? { error: code, code } : { error: code, code, retry_after }
}

export interface Request {
  method: string
  path: string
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

function overridden(request: Request): boolean {
  return request.names.some(k => OVERRIDES.includes(k.toLowerCase()))
}

export const Handler: Handler = {
  async do_GET(request, reply) {
    if (overridden(request) || request.count('Content-Length') > 0) return reply(400, error_body('invalid_data'))
    if (SLOTS.used >= SLOTS.size) return reply(429, error_body('rate_limited'))
    SLOTS.used++
    try {
      reply(200, await dispatch(request.path))
    } catch (error) {
      if (error instanceof ShopeeError) reply(error.code === 'revision' ? 409 : 502, error_body(error.code, error.retry_after))
      else reply(502, error_body('unavailable'))
    } finally {
      SLOTS.used--
    }
  },
  do_POST(request, reply) { this.denied(request, reply) },
  denied(_request, reply) { reply(405, error_body('invalid_data')) },
}

export function config_handler(config: Configuration): Handler {
  return {
    ...Handler,
    do_GET(request, reply) { Handler.denied(request, reply) },
    async do_POST(request, reply) {
      if (overridden(request)) return reply(400, error_body('invalid_data'))
      try {
        if (request.count('Content-Length') !== 1) throw new Error('ValueError')
        const header = String(request.header('Content-Length')).trim()
        if (!/^[+]?\d+$/.test(header)) throw new Error('ValueError')
        const length = Number(header)
        if (!(length > 0 && length <= 32768) || request.header('Content-Type') !== 'application/json') throw new Error('ValueError')
        reply(200, await config.dispatch(request.path, loads(await request.body(length))))
      } catch (error) {
        if (error instanceof ShopeeError) reply(409, error_body(error.code, error.retry_after))
        else reply(400, error_body('invalid_data'))
      }
    },
  }
}

const DENIED = new Set(['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'TRACE', 'CONNECT'])

function response_bytes(data: unknown): { body: Buffer; headers: [string, string][] } {
  const body = Buffer.from(dumps(data))
  return {
    body,
    headers: [['Server', server_version], ['Content-Type', 'application/json'], ['Content-Length', String(body.length)], ['Cache-Control', 'no-store'], ['Connection', 'close']],
  }
}

function raw_reply(socket: Duplex, status: number, data: unknown): void {
  const { body, headers } = response_bytes(data)
  const reason = status === 405 ? 'Method Not Allowed' : status === 400 ? 'Bad Request' : 'Error'
  socket.end(`HTTP/1.1 ${status} ${reason}\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}Date: ${new Date().toUTCString()}\r\n\r\n` + body.toString('latin1'), 'latin1')
}

function to_request(req: IncomingMessage): Request {
  let path = req.url ?? ''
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
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => resolve(Buffer.concat(chunks).subarray(0, length)))
      req.on('error', reject)
    }),
  }
}

export function request_listener(handler: Handler) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const reply: Reply = (status, data) => {
      if (res.headersSent) return
      const { body, headers } = response_bytes(data)
      res.statusCode = status
      for (const [k, v] of headers) res.setHeader(k, v)
      res.end(body)
    }
    const request = to_request(req)
    const run = async () => {
      if (request.method === 'GET') await handler.do_GET(request, reply)
      else if (request.method === 'POST') await handler.do_POST(request, reply)
      else if (DENIED.has(request.method)) handler.denied(request, reply)
      else reply(501, error_body('invalid_data'))
    }
    run().catch(() => {
      log.print('shopee_reader_request_failed') // never bodies, headers or locals
      res.destroy()
    })
  }
}

export function attach(server: Server, handler: Handler): Server {
  server.on('request', request_listener(handler))
  server.on('connect', (_req: IncomingMessage, socket: Duplex) => raw_reply(socket, 405, error_body('invalid_data')))
  server.on('clientError', (_error: Error, socket: Duplex) => {
    if ((socket as any).writable) raw_reply(socket, 400, error_body('invalid_data'))
    else socket.destroy()
  })
  return server
}

/** mTLS (client certificate required), TLS >= 1.2, socket timeout 10 s. */
export function tls_context(directory: string) {
  return {
    cert: readFileSync(join(directory, 'server.crt')), key: readFileSync(join(directory, 'server.key')), ca: readFileSync(join(directory, 'ca.crt')),
    requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2' as const, handshakeTimeout: 10_000,
  }
}

export function TLSHTTPServer(directory: string, handler: Handler): Server {
  const server = createHttpsServer(tls_context(directory))
  server.headersTimeout = 10_000
  server.requestTimeout = 10_000
  server.on('tlsClientError', () => { /* handshake refused: nothing logged */ })
  return attach(server, handler)
}

/** Plain HTTP with the same handler (tests only). */
export function plain_server(handler: Handler): Server {
  return attach(createHttpServer(), handler)
}

export function serve(port: number, handler: Handler, directory: string): Server {
  const server = TLSHTTPServer(directory, handler)
  server.listen(port, '0.0.0.0')
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve(8444, config_handler(new Configuration()), '/run/config-tls')
  serve(8443, Handler, '/run/tls')
}
