// Port of reader/server.py: Google Ads reader (ADR-0091): mTLS, no database, fixed read-only operations per Team source.
//
// Port 8443 (GET): /v1/<source>/status | /accounts | /costs?account=&from=&to= | /sheet?id=&gid= (ADR-0119)   (all take ?revision=)
// Port 8444 (POST, separate certificate dir): /configuration/status | challenge | rotate | restore | remove
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt, timingSafeEqual, type KeyObject } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { type IncomingMessage, type Server, type ServerResponse, createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { basename, dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { pathToFileURL } from 'node:url'
import {
  CUSTOMER, SHEET_ID, SOURCE_PATTERN, GoogleAdsClient, GoogleError, canonical, clock, https_transport,
  parse_record, read_record, revision, source_path, type SourceRecord, type Transport,
} from './gads.js'
import {
  PY_WS_CLASS, b64decode_strict, days_between, dumps, fromisoformat, is_dict, loads, local_today, parse_qsl, py_len, py_str,
  same_keys, token_hex, token_urlsafe, truthy, urlsplit, uuid_str,
} from './py.js'

/** threading.BoundedSemaphore(2), acquired without blocking. */
export const SLOTS = { size: 2, used: 0 }
export const TRANSPORT: { send: Transport } = { send: https_transport } // replaced by fakes in tests only

/** print(..., flush=True) */
export const log = { print: (line: string): void => { process.stdout.write(line + '\n') } }

export function client_for(record: SourceRecord, seconds: number, mcc: string | null = null): GoogleAdsClient {
  return new GoogleAdsClient(record, clock.monotonic() + seconds, TRANSPORT.send, mcc)
}

// ---------------- Data API ----------------

export type Query = Record<string, string>

export function parse_target(target: string): [string, string, Query] {
  if (target.length > 2048 || target.split('?', 1)[0].includes('%')) throw new GoogleError('invalid_data')
  const url = urlsplit(target)
  if (url.scheme || url.netloc || url.fragment) throw new GoogleError('invalid_data')
  const match = new RegExp(`^/v1/(${SOURCE_PATTERN})/(status|accounts|costs|sheet)$`).exec(url.path)
  if (!match) throw new GoogleError('invalid_data')
  const pairs = parse_qsl(url.query, Boolean(url.query))
  const query: Query = Object.create(null)
  for (const [k, v] of pairs) query[k] = v
  if (Object.keys(query).length !== pairs.length) throw new GoogleError('invalid_data')
  const has = (k: string) => Object.prototype.hasOwnProperty.call(query, k)
  const [, source, kind] = match
  const allowed = new Set(['revision', 'mcc', ...(kind === 'costs' ? ['account', 'from', 'to'] : kind === 'sheet' ? ['id', 'gid'] : [])])
  if (Object.keys(query).some(k => !allowed.has(k)) || (has('revision') && !/^[a-f0-9]{64}$/.test(query.revision))) throw new GoogleError('invalid_data')
  if (has('mcc') && !CUSTOMER.test(query.mcc)) throw new GoogleError('invalid_data')
  if (kind === 'sheet' && !(has('id') && has('gid') && SHEET_ID.test(query.id) && /^\p{Nd}{1,12}$/u.test(query.gid))) throw new GoogleError('invalid_data')
  if (kind === 'costs') {
    const rest = Object.keys(query).filter(k => k !== 'revision' && k !== 'mcc')
    if (!same_keys(rest, ['account', 'from', 'to']) || !CUSTOMER.test(query.account)) throw new GoogleError('invalid_data')
    let start: string, end: string
    try {
      start = fromisoformat(query.from); end = fromisoformat(query.to)
    } catch {
      throw new GoogleError('invalid_data')
    }
    const days = days_between(start, end)
    if (!(days >= 0 && days <= 30) || end > local_today(clock.now())) throw new GoogleError('invalid_data')
    query.start = start
    query.end = end
  }
  return [source, kind, query]
}

function compare_digest(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function dispatch(target: string): Promise<Record<string, unknown>> {
  const [source, kind, query] = parse_target(target)
  const record = read_record(source)
  if (!record) throw new GoogleError('not_configured')
  const current = revision(record)
  if (truthy(query.revision) && !compare_digest(query.revision, current)) throw new GoogleError('revision')
  const client = client_for(record, 120, query.mcc ?? null) // the MCC asked for, else the one saved with the key
  let result: Record<string, unknown>
  if (kind === 'status') {
    await client.verify_read_only()
    result = { configured: true, identity: client.email, mcc: client.mcc }
  } else if (kind === 'sheet') {
    result = await client.sheet_rows(query.id, query.gid) // ADR-0119: no Ads call, no write
  } else if (kind === 'accounts') {
    await client.verify_read_only()
    result = { data: await client.accounts() }
  } else {
    if (!(await client.accounts()).some(a => a.customer_id === query.account)) throw new GoogleError('permission') // only accounts under this Team's MCC
    result = { account: await client.customer(query.account), data: await client.costs(query.account, query.start, query.end) }
  }
  // Never splice pages from two keys; never reflect key material.
  if (revision(read_record(source)) !== current) throw new GoogleError('revision')
  const secret = record.key.private_key
  if (dumps(result).includes(Array.from(secret).slice(40, 80).join(''))) throw new GoogleError('invalid_data')
  return { ...result, revision: current, operations: client.operations }
}

// ---------------- Configuration API ----------------

function with_name(path: string, name: string): string { return join(dirname(path), name) }
function unlink_missing_ok(path: string): void {
  try { unlinkSync(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

export function write_secret(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = with_name(path, '.rotation-' + token_hex(12))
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

export function previous_path(source: string): string {
  const path = source_path(source)
  return with_name(path, basename(path) + '.previous')
}

export function read_previous(source: string): SourceRecord | null {
  let raw: string
  try {
    raw = readFileSync(previous_path(source), 'utf8')
  } catch (error) {
    if (error instanceof GoogleError) return null
    return null
  }
  try {
    return parse_record(raw)
  } catch {
    return null
  }
}

export function unpack(value: unknown, maximum: number): Buffer {
  if (typeof value !== 'string' || py_len(value) > maximum * 2) throw new GoogleError('invalid_data')
  let raw: Buffer
  try {
    raw = b64decode_strict(value)
  } catch {
    throw new GoogleError('invalid_data')
  }
  if (raw.length > maximum) throw new GoogleError('invalid_data')
  return raw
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

interface Pending { actor: string; revision: string; source: string; expires: number }
const MCC_NOISE = new RegExp(`[${PY_WS_CLASS}-]`, 'g')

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
      try {
        saved = Math.trunc(statSync(previous_path(source)).mtimeMs / 1000)
      } catch {
        saved = null
      }
    }
    return {
      configured: Boolean(record), revision: revision(record), source,
      mcc: record ? record.mcc : null, identity: record ? record.key.client_email : null,
      previous: { configured: Boolean(previous), revision: previous ? revision(previous) : null, mcc: previous ? previous.mcc : null, saved_at: saved },
    }
  }

  private filter_pending(keep: (item: Pending) => boolean): void {
    this.pending = Object.fromEntries(Object.entries(this.pending).filter(([, v]) => keep(v)))
  }

  /** A key is kept only if it signs in, is READ_ONLY on its MCC and sees at least one account. */
  async verified(record: SourceRecord) {
    const client = client_for(record, 25)
    await client.verify_read_only()
    const accounts = await client.accounts()
    if (!accounts.some(a => !a.manager)) throw new GoogleError('permission')
    return accounts
  }

  async challenge(actor: string, source: string) {
    const now = clock.monotonic()
    await this.lock.acquire()
    try {
      this.filter_pending(v => v.expires > now)
      const recent = (this.issued[actor] ?? []).filter(t => now - t < 60)
      if (recent.length >= 4 || Object.keys(this.pending).length >= 16) throw new GoogleError('rate_limit', 60)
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

  async rotate(actor: string, envelope: unknown, source: string) {
    if (!is_dict(envelope) || !same_keys(Object.keys(envelope), ['nonce', 'key', 'iv', 'ciphertext'])) throw new GoogleError('invalid_data')
    const nonce = envelope.nonce
    if (typeof nonce !== 'string' || py_len(nonce) > 64) throw new GoogleError('invalid_data')
    if (!this.lock.try_acquire()) throw new GoogleError('rate_limit', 60)
    try {
      const item = Object.prototype.hasOwnProperty.call(this.pending, nonce) ? this.pending[nonce] : null
      delete this.pending[nonce]
      if (!item || item.actor !== actor || item.source !== source || item.expires <= clock.monotonic()) throw new GoogleError('revision')
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new GoogleError('rate_limit', 60)
      if (item.revision !== this.state(source).revision) throw new GoogleError('revision')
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
        if (!is_dict(payload) || !same_keys(Object.keys(payload), ['key', 'mcc', 'revision', 'source', 'actor'])) throw new Error('ValueError')
        if (payload.revision !== item.revision || payload.source !== source || payload.actor !== actor) throw new Error('ValueError')
        if (typeof payload.key !== 'string' || py_len(payload.key) > 8000) throw new Error('ValueError')
        const mcc = py_str(payload.mcc).replace(MCC_NOISE, '')
        record = parse_record({ mcc, key: loads(payload.key) })
      } catch {
        throw new GoogleError('invalid_data')
      }
      this.rotated[actor] = clock.monotonic()
      const accounts = await this.verified(record)
      if (item.revision !== this.state(source).revision) throw new GoogleError('revision')
      const current = read_record(source)
      if (current && canonical(current) !== canonical(record)) write_secret(previous_path(source), canonical(current)) // ADR-0088: keep one previous key
      if (!current || canonical(current) !== canonical(record)) write_secret(source_path(source), canonical(record))
      return { ...this.state(source), accounts }
    } finally {
      this.lock.release()
    }
  }

  async restore(actor: string, source: string) {
    if (!this.lock.try_acquire()) throw new GoogleError('rate_limit', 60)
    try {
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new GoogleError('rate_limit', 60)
      const previous = read_previous(source), current = read_record(source)
      if (!previous) throw new GoogleError('not_configured')
      this.rotated[actor] = clock.monotonic()
      const accounts = await this.verified(previous)
      const following = with_name(previous_path(source), basename(previous_path(source)) + '.next')
      if (current) write_secret(following, canonical(current))
      try {
        write_secret(source_path(source), canonical(previous))
        if (current) renameSync(following, previous_path(source))
      } finally {
        unlink_missing_ok(following)
      }
      this.filter_pending(v => v.source !== source)
      return { ...this.state(source), accounts }
    } finally {
      this.lock.release()
    }
  }

  async remove(_actor: string, source: string) {
    await this.lock.acquire()
    try {
      this.filter_pending(v => v.source !== source)
      unlink_missing_ok(source_path(source))
      unlink_missing_ok(previous_path(source))
      return this.state(source)
    } finally {
      this.lock.release()
    }
  }

  async dispatch(target: string, body: unknown) {
    if (!is_dict(body)) throw new GoogleError('invalid_data')
    let actor: string
    try {
      actor = uuid_str(Object.prototype.hasOwnProperty.call(body, 'actor') ? body.actor : '')
    } catch {
      throw new GoogleError('invalid_data')
    }
    const source = Object.prototype.hasOwnProperty.call(body, 'source') ? body.source : null
    if (typeof source !== 'string' || !new RegExp(`^(?:${SOURCE_PATTERN})$`).test(source)) throw new GoogleError('invalid_data')
    const keys = Object.keys(body)
    if (target === '/configuration/status' && same_keys(keys, ['actor', 'source'])) return this.state(source)
    if (target === '/configuration/challenge' && same_keys(keys, ['actor', 'source'])) return this.challenge(actor, source)
    if (target === '/configuration/rotate' && same_keys(keys, ['actor', 'source', 'envelope'])) return this.rotate(actor, body.envelope, source)
    if (target === '/configuration/restore' && same_keys(keys, ['actor', 'source'])) return this.restore(actor, source)
    if (target === '/configuration/remove' && same_keys(keys, ['actor', 'source'])) return this.remove(actor, source)
    throw new GoogleError('invalid_data')
  }
}

// ---------------- HTTP ----------------

export const server_version = 'GoogleAdsReader'
const OVERRIDES = ['transfer-encoding', 'x-http-method-override', 'x-method-override', 'x-http-method']

export type Reply = (status: number, data: unknown) => void

/** The request as BaseHTTPRequestHandler sees it. */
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
    if (overridden(request) || request.count('Content-Length') > 0) return reply(400, { code: 'invalid_data' })
    if (SLOTS.used >= SLOTS.size) return reply(429, { code: 'rate_limit' })
    SLOTS.used++
    try {
      reply(200, await dispatch(request.path))
    } catch (error) {
      if (error instanceof GoogleError) reply(error.code === 'revision' ? 409 : 502, { code: error.code, retry_after: error.retry_after_json })
      else reply(502, { code: 'internal' })
    } finally {
      SLOTS.used--
    }
  },
  do_POST(request, reply) { this.denied(request, reply) },
  denied(_request, reply) { reply(405, { code: 'read_only' }) },
}

export function config_handler(config: Configuration): Handler {
  return {
    ...Handler,
    do_GET(request, reply) { Handler.denied(request, reply) },
    async do_POST(request, reply) {
      if (overridden(request)) return reply(400, { code: 'invalid_data' })
      try {
        if (request.count('Content-Length') !== 1) throw new Error('ValueError')
        const header = String(request.header('Content-Length')).trim()
        if (!/^[+]?\d+$/.test(header)) throw new Error('ValueError')
        const length = Number(header)
        if (!(length > 0 && length <= 32768) || request.header('Content-Type') !== 'application/json') throw new Error('ValueError')
        reply(200, await config.dispatch(request.path, loads(await request.body(length))))
      } catch (error) {
        if (error instanceof GoogleError) reply(409, { code: error.code, retry_after: error.retry_after_json })
        else reply(400, { code: 'invalid_data' })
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
      else reply(501, { code: 'invalid_data' })
    }
    run().catch(() => {
      log.print('google_reader_request_failed') // never bodies, headers or locals
      res.destroy()
    })
  }
}

export function attach(server: Server, handler: Handler): Server {
  server.on('request', request_listener(handler))
  server.on('connect', (_req: IncomingMessage, socket: Duplex) => raw_reply(socket, 405, { code: 'read_only' }))
  server.on('clientError', (_error: Error, socket: Duplex) => {
    if ((socket as any).writable) raw_reply(socket, 400, { code: 'invalid_data' })
    else socket.destroy()
  })
  return server
}

/** TLSHTTPServer: mTLS (client certificate required), TLS >= 1.2, socket timeout 10 s. */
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
