// Port of reader/configurator.py: local credential rotation. Separate mTLS listener; never exposes Meta mutations.
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt, type KeyObject } from 'node:crypto'
import { closeSync, existsSync, fchmodSync, fsyncSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import type { Server } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { MetaError, RequestPacer, SOURCE_PATTERN, clock, token_path, token_value, type MetaClient, type MetaClientOptions } from './meta.js'
import {
  b64decode_strict, has_space, is_dict, loads, py_len, py_strip, token_hex, token_urlsafe, uuid_str,
} from './py.js'

const SOURCE = new RegExp(`^(?:${SOURCE_PATTERN})$`)
const ACT = /^act_\p{Nd}{1,40}$/u

export function unpack(value: unknown, maximum: number): Buffer {
  if (typeof value !== 'string' || py_len(value) > maximum * 2) throw new MetaError('invalid_data')
  try {
    const raw = b64decode_strict(value)
    if (raw.length > maximum) throw new Error('ValueError')
    return raw
  } catch {
    throw new MetaError('invalid_data')
  }
}

function with_name(path: string, name: string): string { return join(dirname(path), name) }

export function previous_path(source: unknown = 'legacy'): string {
  const path = token_path(source)
  return with_name(path, basename(path) + '.previous')
}

/** The one kept previous token (ADR-0088), with the same checks as the current token. */
export function previous_value(source: unknown = 'legacy'): string {
  let value: string
  try {
    value = py_strip(readFileSync(previous_path(source), 'utf8'))
  } catch (error) {
    if (error instanceof MetaError) throw error
    return ''
  }
  return value && py_len(value) < 8192 && !has_space(value) ? value : ''
}

function unlink_missing_ok(path: string): void {
  try { unlinkSync(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

/** Atomic 0600 write in the secret directory. */
export function write_secret(path: string, value: string): void {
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

export async function account_listing(client: MetaClient, token: string): Promise<[Set<string>, Record<string, string>[]]> {
  const available = new Set<string>()
  const listing: Record<string, string>[] = []
  const fields = ['id', 'name', 'currency', 'timezone_name']
  for await (const row of client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' })) {
    if (!is_dict(row) || !ACT.test(String(row.id ?? '')) || available.has(row.id)) throw new MetaError('invalid_data')
    available.add(row.id)
    if (available.size > 1000) throw new MetaError('invalid_data')
    // ADR-0080: metadata for CRM to mirror a Team source's accounts.
    if (fields.every(k => typeof row[k] === 'string' && py_len(row[k]) <= 300 && !row[k].includes(token))) {
      listing.push(Object.fromEntries(fields.map(k => [k, row[k]])))
    }
  }
  return [available, listing]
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

type ClientFactory = (options: MetaClientOptions) => MetaClient
interface Pending { actor: string; accounts: string[]; revision: string; source: string; expires: number }

export class Configuration {
  revision: (token: string) => string
  client: ClientFactory
  key: KeyObject
  public_key: KeyObject
  pending: Record<string, Pending> = {}
  issued: Record<string, number[]> = {}
  rotated: Record<string, number> = {}
  lock = new Lock()

  constructor(revision: (token: string) => string, client: ClientFactory) {
    this.revision = revision
    this.client = client
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072, publicExponent: 65537 })
    this.key = pair.privateKey
    this.public_key = pair.publicKey
  }

  state(source = 'legacy') {
    const token = token_value(source)
    const previous = previous_value(source)
    let saved: number | null = null
    if (previous) {
      try {
        saved = Math.trunc(statSync(previous_path(source)).mtimeMs / 1000)
      } catch {
        saved = null
      }
    }
    // ADR-0088: only the fingerprint and time of the previous token, never the token.
    return {
      configured: Boolean(token), revision: this.revision(token), source,
      previous: { configured: Boolean(previous), revision: previous ? this.revision(previous) : null, saved_at: saved },
    }
  }

  private filter_pending(keep: (item: Pending) => boolean): void {
    this.pending = Object.fromEntries(Object.entries(this.pending).filter(([, v]) => keep(v)))
  }

  /** ADR-0088: swap the current token with the kept previous one, after the same checks as rotate. */
  async restore(actor: string, accounts: string[], source = 'legacy') {
    if (!this.lock.try_acquire()) throw new MetaError('rate_limit', 60)
    try {
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new MetaError('rate_limit', 60)
      const previous = previous_value(source), current = token_value(source)
      if (!previous) throw new MetaError('not_configured')
      this.rotated[actor] = clock.monotonic()
      const client = this.client({ token: previous, deadline: clock.monotonic() + 25, pacer: new RequestPacer() })
      await client.verify_read_only()
      const [available, listing] = await account_listing(client, previous)
      if (!available.size || !accounts.every(a => available.has(a))) throw new MetaError('permission')
      // Keep the token being replaced first, then switch: no step loses a token.
      const following = with_name(previous_path(source), basename(previous_path(source)) + '.next')
      if (current) write_secret(following, current)
      try {
        write_secret(token_path(source), previous)
        if (current) renameSync(following, previous_path(source))
      } finally {
        unlink_missing_ok(following)
      }
      // Challenges issued for the replaced token would fail their revision check anyway.
      this.filter_pending(v => v.source !== source)
      return { ...this.state(source), accounts: listing }
    } finally {
      this.lock.release()
    }
  }

  async challenge(actor: string, accounts: string[], source = 'legacy') {
    const now = clock.monotonic()
    await this.lock.acquire()
    try {
      this.filter_pending(v => v.expires > now)
      const recent = (this.issued[actor] ?? []).filter(t => now - t < 60)
      if (recent.length >= 4 || Object.keys(this.pending).length >= 16) throw new MetaError('rate_limit', 60)
      this.issued[actor] = [...recent, now]
      const nonce = token_urlsafe(32)
      const revision = this.state(source).revision
      this.pending[nonce] = { actor, accounts, revision, source, expires: now + 300 }
      const der = this.public_key.export({ type: 'spki', format: 'der' })
      return { nonce, revision, public_key: der.toString('base64'), expires_in: 300 }
    } finally {
      this.lock.release()
    }
  }

  async rotate(actor: string, envelope: unknown, accounts: unknown, source = 'legacy') {
    if (!is_dict(envelope) || !same_set(Object.keys(envelope), ['nonce', 'key', 'iv', 'ciphertext'])) throw new MetaError('invalid_data')
    const nonce = envelope.nonce
    if (typeof nonce !== 'string' || py_len(nonce) > 64) throw new MetaError('invalid_data')
    // Serializes verification and commit; reads can continue against old token.
    if (!this.lock.try_acquire()) throw new MetaError('rate_limit', 60)
    try {
      const item = Object.prototype.hasOwnProperty.call(this.pending, nonce) ? this.pending[nonce] : null
      delete this.pending[nonce]
      if (!item || item.actor !== actor || item.expires <= clock.monotonic()) throw new MetaError('revision')
      if (!list_eq(accounts, item.accounts) || source !== item.source) throw new MetaError('revision')
      if ((this.rotated[actor] ?? -Infinity) > clock.monotonic() - 60) throw new MetaError('rate_limit', 60)
      if (item.revision !== this.state(source).revision) throw new MetaError('revision')
      let token: string
      try {
        const aes = privateDecrypt({ key: this.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, unpack(envelope.key, 384))
        const iv = unpack(envelope.iv, 12)
        if (aes.length !== 32 || iv.length !== 12) throw new Error('ValueError')
        const sealed = unpack(envelope.ciphertext, 12000)
        if (sealed.length < 16) throw new Error('InvalidTag')
        const decipher = createDecipheriv('aes-256-gcm', aes, iv)
        decipher.setAAD(Buffer.from(nonce, 'utf8'))
        decipher.setAuthTag(sealed.subarray(sealed.length - 16))
        const payload = loads(Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]))
        if (!is_dict(payload) || !same_set(Object.keys(payload), ['token', 'revision', 'source', 'actor'])) throw new Error('ValueError')
        token = payload.token
        if (payload.revision !== item.revision || payload.source !== source || payload.actor !== actor) throw new Error('ValueError')
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,8191}$/.test(token)) throw new Error('ValueError')
      } catch {
        throw new MetaError('invalid_data')
      }
      this.rotated[actor] = clock.monotonic()
      // A token being checked is not the token the cost reads use: its two or three
      // requests must not wait behind a running CPQC slot (they timed out on 18/11).
      const client = this.client({ token, deadline: clock.monotonic() + 25, pacer: new RequestPacer() })
      await client.verify_read_only()
      const [available, listing] = await account_listing(client, token)
      // A new Team source has no prior grant to keep, but must read at least one account.
      if (!available.size || !item.accounts.every(a => available.has(a))) throw new MetaError('permission')
      if (item.revision !== this.state(source).revision) throw new MetaError('revision')
      const path = token_path(source)
      // ADR-0088: keep the token being replaced so the screen can switch back to it.
      const current = token_value(source)
      // Pasting the token already in use changes nothing: the real previous token stays kept.
      if (current && current !== token) {
        write_secret(previous_path(source), current)
        write_secret(path, token)
      } else if (!current) {
        write_secret(path, token)
      }
      return { ...this.state(source), accounts: listing }
    } finally {
      this.lock.release()
    }
  }

  /** ADR-0080: delete a Team source's token file. Idempotent; `legacy` is never removable. */
  remove(_actor: string, source: string) {
    if (source === 'legacy') throw new MetaError('invalid_data')
    if (!this.lock.try_acquire()) throw new MetaError('rate_limit', 60)
    try {
      // No per-person limit here: removal makes no Meta request, and CRM removes the oldest Team token
      // right after the same person saved a new one (ADR-0088); the limit silently kept it forever.
      this.filter_pending(v => v.source !== source)
      unlink_missing_ok(token_path(source))
      unlink_missing_ok(previous_path(source)) // ADR-0088: no orphan secret for a removed source
      return this.state(source)
    } finally {
      this.lock.release()
    }
  }

  async dispatch(target: string, body: unknown) {
    if (!is_dict(body)) throw new MetaError('invalid_data')
    let actor: string
    try {
      actor = uuid_str(Object.prototype.hasOwnProperty.call(body, 'actor') ? body.actor : '')
    } catch {
      throw new MetaError('invalid_data')
    }
    // ADR-0080: `source` is optional; an older CRM keeps addressing `legacy`.
    const source = Object.prototype.hasOwnProperty.call(body, 'source') ? body.source : 'legacy'
    if (typeof source !== 'string' || !SOURCE.test(source)) throw new MetaError('invalid_data')
    const keys = Object.keys(body).filter(k => k !== 'source')
    const valid_accounts = (accounts: unknown): accounts is string[] => {
      // Only a Team source may start without accounts (its first token); legacy keeps its grant.
      const minimum = source === 'legacy' ? 1 : 0
      return Array.isArray(accounts) && accounts.length >= minimum && accounts.length <= 1000 && accounts.every(a => typeof a === 'string' && ACT.test(a))
    }
    if (target === '/configuration/status' && same_set(keys, ['actor'])) return this.state(source)
    if (target === '/configuration/challenge' && same_set(keys, ['actor', 'accounts'])) {
      if (!valid_accounts(body.accounts)) throw new MetaError('invalid_data')
      return this.challenge(actor, body.accounts, source)
    }
    if (target === '/configuration/rotate' && same_set(keys, ['actor', 'envelope', 'accounts'])) return this.rotate(actor, body.envelope, body.accounts, source)
    if (target === '/configuration/restore' && same_set(keys, ['actor', 'accounts'])) {
      if (!valid_accounts(body.accounts)) throw new MetaError('invalid_data')
      return this.restore(actor, body.accounts, source)
    }
    if (target === '/configuration/remove' && same_set(keys, ['actor']) && source !== 'legacy') return this.remove(actor, source)
    throw new MetaError('invalid_data')
  }
}

function same_set(keys: string[], expected: string[]): boolean {
  const s = new Set(keys)
  return s.size === expected.length && expected.every(k => s.has(k))
}
function list_eq(a: unknown, b: string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i])
}

/** The parts of server.ts the configuration listener reuses (Python passes Handler and TLSHTTPServer). */
export interface BaseHandler {
  do_GET(request: any, reply: (status: number, data: unknown) => void): unknown
  do_POST(request: any, reply: (status: number, data: unknown) => void): unknown
  denied(request: any, reply: (status: number, data: unknown) => void): void
}
export type ServeFn = (port: number, handler: any, directory: string, seconds?: number) => Server

const OVERRIDES = ['transfer-encoding', 'x-http-method-override', 'x-method-override', 'x-http-method']

export function config_handler(base_handler: BaseHandler, config: Configuration): BaseHandler {
  return {
    ...base_handler,
    do_GET(request, reply) { base_handler.denied(request, reply) },
    async do_POST(request, reply) {
      if ((request.names as string[]).some(k => OVERRIDES.includes(k.toLowerCase()))) return reply(400, { code: 'invalid_data' })
      try {
        if (request.count('Content-Length') !== 1) throw new Error('ValueError')
        const header = String(request.header('Content-Length'))
        if (!/^[+]?\d+$/.test(header.trim())) throw new Error('ValueError')
        const length = Number(header.trim())
        if (!(length > 0 && length <= 32768) || request.header('Content-Type') !== 'application/json') throw new Error('ValueError')
        const body = loads(await request.body(length))
        reply(200, await config.dispatch(request.path, body))
      } catch (error) {
        if (error instanceof MetaError) reply(409, { code: error.code, retry_after: error.retry_after_json })
        else reply(400, { code: 'invalid_data' })
      }
    },
  }
}

export function start_configuration(
  base_handler: BaseHandler, server_type: ServeFn, revision: (token: string) => string,
  client: ClientFactory, directory = '/run/config-tls', port = 8444,
): Server | null {
  if (!existsSync(join(directory, 'server.key'))) return null // Explicitly disabled on existing read-only QA/deployments.
  const config = new Configuration(revision, client)
  return server_type(port, config_handler(base_handler, config), directory, 5)
}
