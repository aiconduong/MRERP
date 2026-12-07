// The Python google-ads-reader image ships no tests; these check the port against the behaviour of gads.py/server.py.
import { constants, createCipheriv, createPublicKey, generateKeyPairSync, publicEncrypt, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { request as httpRequest, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as gads from './gads.js'
import * as server from './server.js'
import { dumps } from './py.js'

const SOURCE = 'gteam-0123456789ab'
const EMAIL = 'reader@qa-project.iam.gserviceaccount.com'
const KID = 'f'.repeat(40)
const PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const OTHER_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const key = (pem = PEM) => ({ type: 'service_account', client_email: EMAIL, private_key_id: KID, private_key: pem, project_id: 'ignored' })

let directory: string
const original = { KEY_DIR: gads.config.KEY_DIR, send: server.TRANSPORT.send, clock: { ...gads.clock }, env: process.env.GOOGLE_REVISION_KEY }

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'google-reader-'))
  writeFileSync(join(directory, 'revision.key'), 'qa-only-revision-key')
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))
beforeEach(() => {
  gads.config.KEY_DIR = join(directory, 'keys-' + randomBytes(4).toString('hex'))
  process.env.GOOGLE_REVISION_KEY = join(directory, 'revision.key')
  gads.clock.now = () => new Date(2026, 11, 5, 12)
})
afterEach(() => {
  gads.config.KEY_DIR = original.KEY_DIR
  server.TRANSPORT.send = original.send
  Object.assign(gads.clock, original.clock)
  if (original.env === undefined) delete process.env.GOOGLE_REVISION_KEY
  else process.env.GOOGLE_REVISION_KEY = original.env
})

function store(record: object, name = SOURCE) {
  server.write_secret(join(gads.config.KEY_DIR, name), JSON.stringify(record))
}

type Call = { method: string; url: string; headers: Record<string, string>; body: string | null }
/** A fake Google: token endpoint plus googleAds:search answers chosen by the GAQL text. */
function fakeGoogle(options: { role?: string; clients?: object[]; costs?: object[]; status?: number; headers?: Record<string, string>; error?: object } = {}) {
  const calls: Call[] = []
  const send: gads.Transport = async (method, url, headers, body) => {
    calls.push({ method, url, headers, body: body ? body.toString() : null })
    const ok = (data: object) => [200, {}, Buffer.from(JSON.stringify(data))] as gads.TransportResult
    if (url === gads.TOKEN_URL) return ok({ access_token: 'qa-access', expires_in: 3599 })
    if (options.status) return [options.status, options.headers ?? {}, Buffer.from(JSON.stringify({ error: options.error ?? {} }))]
    const query = JSON.parse(body!.toString()).query as string
    if (query === gads.Q_ACCESS) return ok({ results: [{ customerUserAccess: { emailAddress: EMAIL.toUpperCase(), accessRole: options.role ?? 'READ_ONLY' } }] })
    if (query === gads.Q_CLIENTS) {
      return ok({ results: options.clients ?? [
        { customerClient: { id: '1111111111', descriptiveName: 'MCC', currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', manager: true, status: 'ENABLED', level: 0 } },
        { customerClient: { id: '2222222222', descriptiveName: 'QA account', currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', manager: false, status: 'ENABLED', level: 1 } },
      ] })
    }
    if (query === gads.Q_CUSTOMER) return ok({ results: [{ customer: { id: '2222222222', descriptiveName: 'QA account', currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh' } }] })
    return ok({ results: options.costs ?? [{ campaign: { id: '77', name: 'QA campaign', status: 'ENABLED' }, segments: { date: '2026-12-01' }, metrics: { costMicros: '1500000' } }] })
  }
  server.TRANSPORT.send = send
  return calls
}

async function rejection(promise: Promise<unknown>): Promise<any> {
  try { await promise } catch (error) { return error }
  throw new Error('expected an error')
}

describe('transport', () => {
  it('refuses every Google Ads call but googleAds:search and every Sheet write before it leaves the machine', async () => {
    for (const [method, url] of [
      ['POST', `${gads.API_HOST}/v26/customers/2222222222/campaigns:mutate`],
      ['POST', `${gads.API_HOST}/v26/customers/2222222222/googleAds:mutate`],
      ['GET', `${gads.API_HOST}/v26/customers/2222222222/googleAds:search`],
      ['POST', `${gads.API_HOST}/v25/customers/2222222222/googleAds:search`],
      ['POST', `${gads.SHEETS_HOST}${'a'.repeat(30)}:batchUpdate`],
      ['GET', `${gads.SHEETS_HOST}${'a'.repeat(30)}/values/A1:append?x=1`],
      ['GET', 'https://www.googleapis.com/drive/v3/files?x=1'],
    ]) {
      const error = await rejection(gads.https_transport(method, url, {}, method === 'POST' ? Buffer.from('{}') : null, 5))
      expect(error, `${method} ${url}`).toBeInstanceOf(gads.GoogleError)
      expect(error.code).toBe('invalid_data')
    }
  })
})

describe('records', () => {
  it('keeps only the signing fields and a revision that changes with the key', () => {
    const record = gads.parse_record({ mcc: '1111111111', key: key() })
    expect(Object.keys(record.key)).toEqual(['type', 'client_email', 'private_key_id', 'private_key'])
    expect(gads.canonical(record).startsWith('{"key":{"client_email":')).toBe(true)
    const other = gads.parse_record({ mcc: '1111111111', key: key(OTHER_PEM) })
    expect(gads.revision(record)).toMatch(/^[a-f0-9]{64}$/)
    expect(gads.revision(record)).not.toBe(gads.revision(other))
    expect(gads.revision(null)).toBe('')
    for (const bad of [{ mcc: '123', key: key() }, { mcc: '1111111111', key: { ...key(), type: 'user' } }, { mcc: '1111111111', key: key(), extra: 1 }, { mcc: '1111111111', key: { ...key(), private_key: 'x' } }]) {
      expect(() => gads.parse_record(bad)).toThrow(gads.GoogleError)
    }
  })
})

describe('data API', () => {
  it('rejects targets outside the fixed operations', () => {
    for (const target of ['/v1/gteam-0123456789ab/costs?account=2222222222&from=2026-12-01&to=2026-12-01&x=1',
      '/v1/gteam-0123456789ab/costs?account=2222222222&from=2026-10-01&to=2026-12-01',
      '/v1/gteam-0123456789ab/costs?account=2222222222&from=2026-12-01&to=2026-12-31',
      '/v1/gteam-0123456789ab/costs?account=22&from=2026-12-01&to=2026-12-01',
      '/v1/gteam-0123456789ab/%73tatus', 'https://evil.test/v1/gteam-0123456789ab/status', '/v1/legacy/status',
      '/v1/gteam-0123456789ab/sheet?id=short&gid=0', '/v1/gteam-0123456789ab/status?mcc=12']) {
      expect(() => server.parse_target(target), target).toThrow(gads.GoogleError)
    }
    expect(() => server.parse_target('/v1/gteam-0123456789ab/status?a')).toThrow(Error)
    const [, kind, query] = server.parse_target('/v1/gteam-0123456789ab/costs?account=2222222222&from=20261201&to=2026-12-02')
    expect(kind).toBe('costs')
    expect([query.start, query.end]).toEqual(['2026-12-01', '2026-12-02'])
  })

  it('reads costs only for accounts under the Team MCC', async () => {
    store({ mcc: '1111111111', key: key() })
    const calls = fakeGoogle()
    const result: any = await server.dispatch(`/v1/${SOURCE}/costs?account=2222222222&from=2026-12-01&to=2026-12-02`)
    expect(result).toEqual({
      account: { customer_id: '2222222222', name: 'QA account', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' },
      data: [{ campaign_id: '77', name: 'QA campaign', status: 'ENABLED', date: '2026-12-01', cost_micros: '1500000' }],
      revision: gads.revision(gads.read_record(SOURCE)), operations: 3,
    })
    expect(Object.keys(result)).toEqual(['account', 'data', 'revision', 'operations'])
    expect(calls.filter(c => c.url === gads.TOKEN_URL)).toHaveLength(1)
    const search = calls.find(c => c.url.endsWith('/googleAds:search'))!
    expect(search.method).toBe('POST')
    expect(search.headers['login-customer-id']).toBe('1111111111')
    expect(search.headers.Authorization).toBe('Bearer qa-access')
    expect(calls.at(-1)!.body).toBe(dumps({ query: "SELECT campaign.id, campaign.name, campaign.status, segments.date, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-02'" }))
    const assertion = calls[0].body!.split('assertion=')[1].split('.')
    expect(JSON.parse(Buffer.from(assertion[0], 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT', kid: KID })
    expect(Buffer.from(assertion[0], 'base64url').toString()).toBe('{"alg": "RS256", "typ": "JWT", "kid": "' + KID + '"}')
    const outside = await rejection(server.dispatch(`/v1/${SOURCE}/costs?account=3333333333&from=2026-12-01&to=2026-12-02`))
    expect(outside.code).toBe('permission')
  })

  it('requires a read-only role on the MCC and a configured key', async () => {
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/status`))).code).toBe('not_configured')
    store({ mcc: '1111111111', key: key() })
    fakeGoogle({ role: 'ADMIN' })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/status`))).code).toBe('not_read_only')
    fakeGoogle()
    const status = await server.dispatch(`/v1/${SOURCE}/status?mcc=9999999999`)
    expect(status).toMatchObject({ configured: true, identity: EMAIL, mcc: '9999999999', operations: 1 })
    const stale = await rejection(server.dispatch(`/v1/${SOURCE}/status?revision=${'b'.repeat(64)}`))
    expect(stale.code).toBe('revision')
  })

  it('reports Google errors with the Python codes and float retry_after', async () => {
    store({ mcc: '1111111111', key: key() })
    gads.clock.sleep = vi.fn(async () => undefined)
    fakeGoogle({ status: 429, headers: { 'Retry-After': '3' } })
    const limited = await rejection(server.dispatch(`/v1/${SOURCE}/status`))
    expect(limited.code).toBe('rate_limit')
    expect(dumps({ code: limited.code, retry_after: limited.retry_after_json })).toBe('{"code": "rate_limit", "retry_after": 3.0}')
    expect(gads.clock.sleep).toHaveBeenCalledTimes(2)
    expect(gads.classify(401, { error: { details: [{ errors: [{ errorCode: { authorizationError: 'NOT_ADS_USER' } }] }] } })).toBe('permission')
    expect(gads.classify(403, { error: { status: 'PERMISSION_DENIED', message: 'DEVELOPER_TOKEN_NOT_APPROVED' } })).toBe('not_approved')
    expect(gads.classify(401, {})).toBe('token')
    expect(gads.classify(400, { error: {} })).toBe('invalid_data')
    expect(gads.classify(500, 'x')).toBe('network')
    expect(gads.retry_after({ 'retry-after': '3' }, 1)).toBe(2)
    expect(gads.retry_after({ 'Retry-After': '61' }, 0)).toBe(1)
  })

  it('reads one Sheet tab, bounded to columns A-Q', async () => {
    store({ mcc: '1111111111', key: key() })
    const id = 'A'.repeat(30)
    const calls: Call[] = []
    server.TRANSPORT.send = async (method, url, headers, body) => {
      calls.push({ method, url, headers, body: body ? body.toString() : null })
      if (url === gads.TOKEN_URL) return [200, {}, Buffer.from('{"access_token":"qa-sheet"}')]
      if (url.includes('/values/')) return [200, {}, Buffer.from(JSON.stringify({ values: [[...Array(20).keys()].map(String), 'x', [1, true, null]] }))]
      return [200, {}, Buffer.from(JSON.stringify({ properties: { title: 'Orders' }, sheets: [{ properties: { sheetId: 7, title: "Tab 'A'" } }] }))]
    }
    const result: any = await server.dispatch(`/v1/${SOURCE}/sheet?id=${id}&gid=7`)
    expect(result.title).toBe('Orders')
    expect(result.tab).toBe("Tab 'A'")
    expect(result.rows[0]).toHaveLength(17)
    expect(result.rows[1]).toEqual([])
    expect(result.rows[2]).toEqual(['1', 'True', 'None'])
    expect(calls[2].url).toBe(`${gads.SHEETS_HOST}${id}/values/%27Tab%20%27%27A%27%27%27%21A1%3AQ20000?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`)
    expect(calls.every(c => c.url === gads.TOKEN_URL || c.method === 'GET')).toBe(true)
    expect(JSON.parse(Buffer.from(calls[0].body!.split('assertion=')[1].split('.')[1], 'base64url').toString()).scope).toBe(gads.SHEETS_SCOPE)
    server.TRANSPORT.send = async (_method, url) => (url === gads.TOKEN_URL ? [200, {}, Buffer.from('{"access_token":"t"}')]
      : [403, {}, Buffer.from(JSON.stringify({ error: { details: [{ reason: 'SERVICE_DISABLED' }] } }))]) as any
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/sheet?id=${id}&gid=7`))).code).toBe('sheet_api_disabled')
  })
})

describe('configuration API', () => {
  async function envelope(config: server.Configuration, actor: string, payload: (nonce: string, revision: string) => object) {
    const challenge: any = await config.dispatch('/configuration/challenge', { actor, source: SOURCE })
    const aes = randomBytes(32), iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', aes, iv)
    cipher.setAAD(Buffer.from(challenge.nonce))
    const sealed = Buffer.concat([cipher.update(JSON.stringify(payload(challenge.nonce, challenge.revision))), cipher.final(), cipher.getAuthTag()])
    const publicKey = createPublicKey({ key: Buffer.from(challenge.public_key, 'base64'), format: 'der', type: 'spki' })
    return {
      nonce: challenge.nonce, iv: iv.toString('base64'), ciphertext: sealed.toString('base64'),
      key: publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aes).toString('base64'),
    }
  }

  it('rotates through an encrypted envelope, keeps one previous key and restores it', async () => {
    const config = new server.Configuration()
    const actor = '12345678-1234-1234-1234-1234567890ab'
    let clock = 1000
    gads.clock.monotonic = () => clock
    fakeGoogle()
    expect(await config.dispatch('/configuration/status', { actor, source: SOURCE })).toEqual({
      configured: false, revision: '', source: SOURCE, mcc: null, identity: null,
      previous: { configured: false, revision: null, mcc: null, saved_at: null },
    })
    let env = await envelope(config, actor, (_n, revision) => ({ key: JSON.stringify(key()), mcc: '111-111-1111', revision, source: SOURCE, actor }))
    const first: any = await config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env })
    expect(first).toMatchObject({ configured: true, mcc: '1111111111', identity: EMAIL, previous: { configured: false } })
    expect(first.accounts.map((a: any) => a.customer_id)).toEqual(['1111111111', '2222222222'])
    expect(JSON.parse(readFileSync(join(gads.config.KEY_DIR, SOURCE), 'utf8'))).toEqual({ mcc: '1111111111', key: { type: 'service_account', client_email: EMAIL, private_key_id: KID, private_key: PEM } })
    // One rotation per person per minute.
    env = await envelope(config, actor, (_n, revision) => ({ key: JSON.stringify(key(OTHER_PEM)), mcc: '1111111111', revision, source: SOURCE, actor }))
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('rate_limit')
    clock += 61
    env = await envelope(config, actor, (_n, revision) => ({ key: JSON.stringify(key(OTHER_PEM)), mcc: '1111111111', revision, source: SOURCE, actor }))
    const second: any = await config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env })
    expect(second.previous.configured).toBe(true)
    expect(second.previous.revision).toBe(first.revision)
    clock += 61
    const restored: any = await config.dispatch('/configuration/restore', { actor, source: SOURCE })
    expect(restored.revision).toBe(first.revision)
    expect(restored.previous.revision).toBe(second.revision)
    const removed = await config.dispatch('/configuration/remove', { actor, source: SOURCE })
    expect(removed).toMatchObject({ configured: false, previous: { configured: false } })
    expect(existsSync(join(gads.config.KEY_DIR, SOURCE))).toBe(false)
  })

  it('refuses a tampered or replayed envelope and unknown bodies', async () => {
    const config = new server.Configuration()
    const actor = '12345678-1234-1234-1234-1234567890ab'
    fakeGoogle()
    const env = await envelope(config, actor, (_n, revision) => ({ key: JSON.stringify(key()), mcc: '1111111111', revision, source: SOURCE, actor: 'someone-else' }))
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('invalid_data')
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('revision')
    for (const body of [[], { actor: 'x', source: SOURCE }, { actor, source: 'legacy' }, { actor, source: SOURCE, extra: 1 }]) {
      expect((await rejection(config.dispatch('/configuration/status', body))).code).toBe('invalid_data')
    }
    for (let i = 0; i < 3; i++) await config.dispatch('/configuration/challenge', { actor, source: SOURCE })
    expect((await rejection(config.dispatch('/configuration/challenge', { actor, source: SOURCE }))).code).toBe('rate_limit')
  })
})

describe('HTTP', () => {
  let http: Server, port: number
  beforeAll(async () => {
    http = server.plain_server(server.Handler)
    await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
    port = (http.address() as AddressInfo).port
  })
  afterAll(() => new Promise(resolve => http.close(resolve)))

  function send(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
    return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers, agent: false })
      req.on('response', res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString(), headers: res.headers }))
      })
      req.on('connect', res => { resolve({ status: res.statusCode!, body: '', headers: res.headers }); req.destroy() })
      req.on('error', reject)
      req.end(body)
    })
  }

  it('answers only fixed GETs, with the Python error bodies', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE', 'CONNECT']) expect((await send(method, `/v1/${SOURCE}/status`)).status, method).toBe(405)
    const override = await send('GET', `/v1/${SOURCE}/status`, { 'X-HTTP-Method-Override': 'DELETE' })
    expect([override.status, override.body]).toEqual([400, '{"code": "invalid_data"}'])
    expect((await send('GET', `/v1/${SOURCE}/status`, { 'Content-Length': '0' })).status).toBe(400)
    const missing = await send('GET', `/v1/${SOURCE}/status`)
    expect([missing.status, missing.body]).toEqual([502, '{"code": "not_configured", "retry_after": 0}'])
    expect(missing.headers['cache-control']).toBe('no-store')
    expect((await send('GET', '/v1/gteam-0123456789ab/status?a')).body).toBe('{"code": "internal"}')
  })
})
