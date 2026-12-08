// Port of reader/test_reader.py (facebook-reader).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as meta from './meta.js'
import * as server from './server.js'
import { PyValueError, dumps } from './py.js'

const TOKEN = 'FAKE-TOKEN-ONLY-NEVER-LIVE-123456789'
const REV = 'a'.repeat(64)

const original = {
  clock: { ...meta.clock }, fetch: meta.transport.fetch, print: meta.log.print, PACER: meta.shared.PACER, deps: { ...server.deps },
}
function restore() {
  Object.assign(meta.clock, original.clock)
  meta.transport.fetch = original.fetch
  meta.log.print = original.print
  meta.shared.PACER = original.PACER
  Object.assign(server.deps, original.deps)
}

/** A MagicMock-like pacer: waits nothing, has no numeric interval. */
function mockPacer(wait: () => void = () => undefined): meta.Pacer {
  return { interval: undefined, wait: vi.fn(async () => { wait(); return 0 }), observe: vi.fn(), defer: vi.fn() }
}

/** patch('server.MetaClient'): a factory returning one shared fake client. */
function mockClient() {
  const client: any = { get: vi.fn(), verify_read_only: vi.fn(async () => undefined), metrics: undefined }
  const factory = vi.fn((_options: meta.MetaClientOptions) => client)
  server.deps.MetaClient = factory as any
  return { client, factory }
}
function sideEffect(fn: ReturnType<typeof vi.fn>, values: unknown[]) {
  for (const value of values) fn.mockResolvedValueOnce(value)
}
function patchCredentials() {
  server.deps.token_value = () => TOKEN
  server.deps.revision = () => REV
}

function httpError(status: number, headers: Record<string, string>, body: string): Response {
  return new Response(body, { status, headers })
}

async function rejection(promise: Promise<unknown>): Promise<any> {
  try { await promise } catch (error) { return error }
  throw new Error('expected an error')
}

beforeEach(() => { meta.log.print = () => undefined })
afterEach(restore)

describe('BoundaryTests', () => {
  beforeEach(() => {
    meta.clock.now = () => new Date(Date.UTC(2026, 9, 2))
    meta.shared.PACER = mockPacer()
  })

  it('test_operation_budget_allows_permission_and_data_quota_waits', async () => {
    const clock = [100.0]
    meta.clock.monotonic = () => clock[0]
    meta.clock.sleep = async seconds => { clock[0] += seconds }
    const pacer = new meta.RequestPacer()
    pacer.interval = 60
    pacer.next_at = 160
    patchCredentials()
    const { client, factory } = mockClient()
    const deadline = () => factory.mock.calls.at(-1)![0].deadline as number
    client.verify_read_only.mockImplementation(async () => { await pacer.wait(deadline()) })
    client.get.mockImplementation(async () => { await pacer.wait(deadline()); return { data: [] } })
    expect((await server.dispatch('/v1/legacy/accounts')).data).toEqual([])
    expect(clock[0]).toBe(220)
    expect(pacer.interval).toBe(60)
  })

  it('test_registration_does_not_add_lead_or_rollup_events', () => {
    const row = { actions: [{ action_type: 'offsite_conversion.fb_pixel_lead', value: '99' },
      { action_type: 'complete_registration', value: '7' },
      { action_type: 'offsite_conversion.fb_pixel_complete_registration', value: '7' }] }
    expect(server.website_leads(row, 'offsite_conversion.fb_pixel_complete_registration')).toBe('7')
    const [, query, , params] = server.operation('/v1/legacy/insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_registration')
    expect(query.metric).toBe('website_registration')
    expect(params.action_report_time).toBe('impression')
  })

  it('test_website_lead_only_normalized_and_attribution_fixed', async () => {
    const row = { account_id: '1', campaign_id: '2', campaign_name: 'QA', date_start: '2026-10-01', date_stop: '2026-10-01', spend: '22.08', account_currency: 'USD',
      actions: [{ action_type: 'lead', value: '99' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '3' }, { action_type: 'onsite_conversion.lead_grouped', value: '50' }] }
    patchCredentials()
    const { client } = mockClient()
    sideEffect(client.get, [{ timezone_name: 'UTC' }, { data: [row] }])
    const result: any = await server.dispatch('/v1/legacy/insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_lead')
    expect(result.data[0].website_leads).toBe('3')
    expect(result.data[0]).not.toHaveProperty('actions')
    const params = client.get.mock.calls.at(-1)[1]
    expect(params.action_report_time).toBe('impression')
    expect(params.use_unified_attribution_setting).toBe('true')
    expect(params.fields.endsWith(',actions')).toBe(true)
    expect(server.website_leads({})).toBe('0')
    expect(server.website_leads({ actions: [{ action_type: 'lead', value: '99' }] })).toBe('0')
    for (const actions of [null, {}, [{ action_type: 'offsite_conversion.fb_pixel_lead', value: 'NaN' }],
      [{ action_type: 'offsite_conversion.fb_pixel_lead', value: '-1' }],
      [{ action_type: 'offsite_conversion.fb_pixel_lead', value: '2' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '2' }]]) {
      expect(() => server.website_leads({ actions }), JSON.stringify(actions)).toThrow(meta.MetaError)
    }
  })

  it('test_invalid_operations_never_reach_meta', async () => {
    const paths = ['/v1/legacy/campaigns?account=act_1&status=PAUSED', '/v1/legacy/insights?account=act_1&method=DELETE', '/v1/legacy/accounts?fields=access_token', '/v1/legacy/accounts?url=https://evil.test', '/v1/legacy/accounts?batch=[]', '/v1/legacy/accounts?access_token=x', '/v1/legacy/accounts?cursor=a&cursor=b', 'https://evil.test/v1/legacy/accounts', '/v1/legacy/%61ccounts', '/v1/legacy/account?account=act_1/ads', '/v1/other/accounts', '/v1/legacy/insights?account=act_1&from=2026-01-01&to=2026-03-01']
    const { factory } = mockClient()
    for (const path of paths) {
      const error = await rejection(server.dispatch(path))
      expect(error instanceof meta.MetaError || error instanceof PyValueError, path).toBe(true)
    }
    expect(factory).not.toHaveBeenCalled()
  })

  it('test_upstream_fields_fixed_and_urls_removed', async () => {
    patchCredentials()
    const { client } = mockClient()
    const upstream = { data: [{ id: '1', name: 'NV - VIT', status: 'ACTIVE', access_token: TOKEN }], paging: { next: 'https://evil.test/?access_token=' + TOKEN, cursors: { after: 'cursor1' } } }
    client.get.mockResolvedValue(upstream)
    const result = await server.dispatch('/v1/legacy/campaigns?account=act_1')
    expect(result).toEqual({ revision: REV, timing: {}, cursor: 'cursor1', data: [{ id: '1', name: 'NV - VIT', status: 'ACTIVE' }] })
    expect(client.get.mock.calls.at(-1)).toEqual(['act_1/campaigns', { fields: 'id,name,status', limit: 500 }])
    upstream.data[0].name = TOKEN
    expect(await rejection(server.dispatch('/v1/legacy/campaigns?account=act_1'))).toBeInstanceOf(meta.MetaError)
  })

  it('test_revision_rejects_before_request', async () => {
    patchCredentials()
    const { factory } = mockClient()
    const error = await rejection(server.dispatch('/v1/legacy/status?revision=' + 'b'.repeat(64)))
    expect(error).toBeInstanceOf(meta.MetaError)
    expect(error.code).toBe('revision')
    expect(factory).not.toHaveBeenCalled()
  })

  it('test_credential_changed_during_read_is_not_returned', async () => {
    server.deps.token_value = () => TOKEN
    const revisions = [REV, 'b'.repeat(64)]
    server.deps.revision = () => revisions.shift()!
    const { client } = mockClient()
    client.get.mockResolvedValue({ data: [] })
    const error = await rejection(server.dispatch('/v1/legacy/accounts'))
    expect(error.code).toBe('revision')
  })

  it('test_admin_token_permitted_only_for_read_operations', async () => {
    const client = new meta.MetaClient({ token: TOKEN })
    const pages = (rows: unknown[]) => { client.pages = async function* () { yield* rows } as any }
    pages(['ads_read', 'ads_management', 'business_management'].map(p => ({ permission: p, status: 'granted' })))
    await client.verify_read_only()
    expect(client._read_verified).toBe(true)
    for (const grants of [[], [{ permission: 'ads_read', status: 'expired' }], [{ permission: 'ads_read', status: 'invalid' }]]) {
      pages(grants)
      expect(await rejection(client.verify_read_only())).toBeInstanceOf(meta.MetaError)
    }
  })

  it('test_transport_get_bearer_no_redirect_and_retry', async () => {
    const client = new meta.MetaClient({ token: TOKEN })
    client._read_verified = true
    let fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"data":[]}', { status: 200 }))
    meta.transport.fetch = fetch
    await client.get('act_1/campaigns', { fields: 'id,name,status' })
    const [url, init] = fetch.mock.calls[0]
    expect(init.method).toBe('GET')
    expect(url).not.toContain(TOKEN)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ' + TOKEN)
    expect(init.redirect).toBe('manual')
    expect(new meta.NoRedirect().redirect_request(null, null, 302, '', {}, 'https://evil.test')).toBeNull()
    const sleep = vi.fn(async (_s: number) => undefined)
    meta.clock.sleep = sleep
    fetch = vi.fn(async () => httpError(429, { 'Retry-After': '3' }, '{}'))
    meta.transport.fetch = fetch
    const error = await rejection(client.get('act_1', {}))
    expect(error.code).toBe('rate_limit')
    expect(error.retry_after).toBe(60)
    expect(error.retry_after_float).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('test_business_usage_wait_is_respected_without_retry_burst', async () => {
    const client = new meta.MetaClient({ token: TOKEN })
    client._read_verified = true
    const fetch = vi.fn(async () => httpError(429, { 'Retry-After': '90', 'X-Business-Use-Case-Usage': '{"fake":[{"estimated_time_to_regain_access":10}]}' }, '{"error":{"code":4}}'))
    meta.transport.fetch = fetch
    const error = await rejection(client.get('act_1', {}))
    expect(error.retry_after).toBe(600)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('test_permission_and_expiry_errors_are_sanitized', async () => {
    for (const [code, body] of [[401, '{"error":{"code":190}}'], [403, '{"error":{"code":200}}']] as const) {
      const fetch = vi.fn(async () => httpError(code, {}, body))
      meta.transport.fetch = fetch
      const error = await rejection(new meta.MetaClient({ token: TOKEN }).verify_read_only())
      expect(error).toBeInstanceOf(meta.MetaError)
      expect(String(error)).not.toContain(TOKEN)
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  it('test_combined_read_keeps_scope_and_first_page_cursor', async () => {
    patchCredentials()
    const { client } = mockClient()
    sideEffect(client.get, [{ id: 'act_1', name: 'QA', currency: 'USD', timezone_name: 'UTC' }, { data: [], paging: { next: 'opaque', cursors: { after: 'next1' } } }])
    const result: any = await server.dispatch('/v1/legacy/account-insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_registration')
    expect(result.account.id).toBe('act_1')
    expect(result.cursor).toBe('next1')
    expect(client.verify_read_only).toHaveBeenCalledTimes(1)
    expect(client.get.mock.calls.map((c: unknown[]) => c[0])).toEqual(['act_1', 'act_1/insights'])
    expect(client.get.mock.calls[1][1].fields.endsWith(',actions')).toBe(true)
    restore()
    meta.log.print = () => undefined
    for (const suffix of ['&cursor=anything', '&url=https://evil.test', '&fields=access_token']) {
      const { factory } = mockClient()
      expect(await rejection(server.dispatch('/v1/legacy/account-insights?account=act_1&from=2026-10-01&to=2026-10-01' + suffix))).toBeInstanceOf(meta.MetaError)
      expect(factory).not.toHaveBeenCalled()
    }
  })
})

describe('CurrentMonthTests', () => {
  it('test_old_period_blocked_before_token_or_network', async () => {
    meta.clock.now = () => new Date(Date.UTC(2027, 0, 1, 0))
    const { factory } = mockClient()
    const error = await rejection(server.dispatch('/v1/legacy/insights?account=act_1&from=2026-12-31&to=2026-12-31'))
    expect(error.code).toBe('period_closed')
    expect(factory).not.toHaveBeenCalled()
  })

  it('test_account_still_previous_day_waits', () => {
    const params = { time_range: dumps({ since: '2026-11-01', until: '2026-11-01' }) }
    meta.clock.now = () => new Date(Date.UTC(2026, 9, 31, 17, 1))
    expect(() => meta.check_period(params, 'America/Los_Angeles')).toThrow(meta.MetaError)
    meta.check_period(params, 'Asia/Ho_Chi_Minh')
  })

  it('test_rollover_during_pacing_never_sends', async () => {
    const params = { time_range: dumps({ since: '2026-10-31', until: '2026-10-31' }) }
    let now = new Date(Date.UTC(2026, 9, 31, 16, 59))
    meta.clock.now = () => now
    const network = vi.fn()
    meta.transport.fetch = network as any
    meta.shared.PACER = mockPacer(() => { now = new Date(Date.UTC(2026, 9, 31, 17)) })
    const client = new meta.MetaClient({ token: TOKEN })
    client._read_verified = true
    const error = await rejection(client.get('act_1/insights', params))
    expect(error.code).toBe('period_closed')
    expect(network).not.toHaveBeenCalled()
  })
})

describe('PacerTests', () => {
  function clock() {
    const value = [100.0]
    const sleep = vi.fn(async (n: number) => { value[0] += n })
    meta.clock.monotonic = () => value[0]
    meta.clock.sleep = sleep
    return { value, sleep }
  }

  it('test_usage_and_missing_headers_preserve_interval', async () => {
    const p = new meta.RequestPacer()
    const { value, sleep } = clock()
    p.observe({ 'X-App-Usage': '{"call_count":85}' })
    await p.wait(1000); p.observe({}); await p.wait(1000)
    expect(value[0]).toBe(160)
    expect(sleep.mock.calls.map(c => c[0])).toEqual([30, 30])
    p.observe({ 'X-Business-Use-Case-Usage': '{"x":[{"total_time":95,"estimated_time_to_regain_access":10}]}' })
    const error = await rejection(p.wait(200))
    expect(error.code).toBe('rate_limit')
    expect(error.retry_after).toBeGreaterThanOrEqual(600)
  })

  // Prod 08/12: act_ calls answer with X-Business-Use-Case-Usage only, so the per-account figure must come from it.
  it('test_account_usage_comes_from_the_business_use_case_header', () => {
    const p = new meta.RequestPacer(null)
    p.observe({ 'X-Business-Use-Case-Usage': '{"123":[{"type":"ads_insights","call_count":41,"total_cputime":3}]}' }, 'act_123/insights')
    p.observe({ 'X-Business-Use-Case-Usage': '{"9":[{"call_count":50}]}' }, 'me/adaccounts')
    expect(p.snapshot().accounts).toEqual([expect.objectContaining({ account: 'act_123', usage: 41 })])
  })

  it('test_usage_snapshot_keeps_numbers_per_account_only', async () => {
    const p = new meta.RequestPacer()
    clock()
    meta.clock.time = () => 1_700_000_000
    p.observe({ 'X-App-Usage': '{"call_count":62}', 'X-Ad-Account-Usage': '{"acc_id_util_pct":86.04}' }, 'act_123/insights')
    p.observe({ 'X-Business-Use-Case-Usage': '{"999":[{"total_time":4,"estimated_time_to_regain_access":0}]}' }, 'me/adaccounts')
    p.defer(120)
    const snap = p.snapshot()
    expect(snap).toMatchObject({ app: 62, business: 4, ad_account: 86, interval: 30, accounts: [{ account: 'act_123', usage: 86 }] })
    expect(snap.wait_until).toBe(new Date((1_700_000_000 + 120) * 1000).toISOString())
    expect(JSON.stringify(snap)).not.toMatch(/http|token|graph/i)
    meta.clock.time = () => 1_700_000_000 + 25 * 3600
    expect(p.snapshot().accounts).toEqual([])
    expect(p.snapshot().wait_until).toBeNull()
  })

  it('test_usage_route_answers_from_memory_without_meta', async () => {
    const p = new meta.RequestPacer()
    clock()
    p.observe({ 'X-App-Usage': '{"call_count":91}' }, 'act_9/campaigns')
    meta.shared.PACER = p
    const fetch = vi.fn()
    meta.transport.fetch = fetch as any
    server.deps.token_value = () => { throw new Error('no token read') }
    const replies: [number, any][] = []
    await server.Handler.do_GET({ method: 'GET', path: '/v1/usage', names: [], header: () => undefined, count: () => 0, body: async () => Buffer.alloc(0) }, (s, d) => replies.push([s, d]))
    expect(replies[0][0]).toBe(200)
    expect(replies[0][1]).toMatchObject({ app: 91, interval: 60 })
    expect(fetch).not.toHaveBeenCalled()
    const other: [number, any][] = []
    await server.Handler.do_GET({ method: 'GET', path: '/v1/usage?x=1', names: [], header: () => undefined, count: () => 0, body: async () => Buffer.alloc(0) }, (s, d) => other.push([s, d]))
    expect(other[0][0]).toBe(502)
  })

  it('test_network_elapsed_is_not_waited_again', async () => {
    const p = new meta.RequestPacer()
    const { value } = clock()
    await p.wait(1000); value[0] += 4
    p.observe({ 'X-App-Usage': '{"call_count":1}' })
    expect(await p.wait(1000)).toBe(1)
    expect(value[0]).toBe(105)
  })

  it('test_waiter_rechecks_a_new_cooldown', async () => {
    const p = new meta.RequestPacer()
    const { value } = clock()
    const calls: number[] = []
    meta.clock.sleep = async n => {
      calls.push(n); value[0] += n
      if (calls.length === 1) p.defer(120)
    }
    await p.wait(1000); await p.wait(1000)
    expect(calls).toEqual([5, 120])
    expect(value[0]).toBe(225)
  })

  it('test_restart_keeps_quota_wait', () => {
    clock()
    meta.clock.time = () => 1000
    const directory = mkdtempSync(join(tmpdir(), 'reader-pacing-'))
    try {
      const path = join(directory, 'pacing.json')
      const p = new meta.RequestPacer(path); p.defer(600)
      const restored = new meta.RequestPacer(path)
      expect(restored.next_at).toBe(700)
      expect(restored.interval).toBeGreaterThanOrEqual(30)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('test_error_and_invalid_headers_do_not_burst', async () => {
    const p = new meta.RequestPacer()
    const { value } = clock()
    p.defer(120); p.observe({ 'X-App-Usage': 'bad' }); await p.wait(1000); await p.wait(1000)
    expect(value[0]).toBe(250)
  })
})

// The Python suite runs against the container's /run/tls and /qa-client certificates; here a throwaway
// CA, server and client certificate are made with the openssl command (skipped when it is missing).
function opensslAvailable(): boolean {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true } catch { return false }
}
const HAS_OPENSSL = opensslAvailable()

describe.skipIf(!HAS_OPENSSL)('HTTPBoundaryTests', () => {
  let directory: string
  let http: Server
  let port: number
  const file = (name: string) => join(directory, name)

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'reader-tls-'))
    const run = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore', cwd: directory })
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', file('ca.key'), '-out', file('ca.crt'), '-days', '2', '-subj', '/CN=qa-ca',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    for (const [name, usage] of [['server', 'serverAuth'], ['client', 'clientAuth']]) {
      writeFileSync(file(`${name}.ext`), `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=${usage}\nsubjectAltName=IP:127.0.0.1\n`)
      run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', file(`${name}.key`), '-out', file(`${name}.csr`), '-subj', `/CN=${name}`)
      run('x509', '-req', '-in', file(`${name}.csr`), '-CA', file('ca.crt'), '-CAkey', file('ca.key'), '-CAcreateserial', '-out', file(`${name}.crt`), '-days', '2', '-extfile', file(`${name}.ext`))
    }
    http = server.TLSHTTPServer({ cert: file('server.crt'), key: file('server.key'), ca: file('ca.crt') }, server.Handler)
    await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
    port = (http.address() as AddressInfo).port
  })
  afterAll(async () => {
    await new Promise(resolve => http.close(resolve))
    rmSync(directory, { recursive: true, force: true })
  })

  function send(method: string, path: string, options: { cert?: string; key?: string; headers?: Record<string, string> } = {}) {
    return new Promise<number>((resolve, reject) => {
      const req = httpsRequest({
        host: '127.0.0.1', port, method, path, headers: options.headers, agent: false, timeout: 3000,
        ca: readFileSync(file('ca.crt')), checkServerIdentity: () => undefined,
        ...(options.cert ? { cert: readFileSync(options.cert), key: readFileSync(options.key!) } : {}),
      })
      req.on('response', res => { res.resume(); resolve(res.statusCode!) })
      req.on('connect', res => { resolve(res.statusCode!); req.destroy() })
      req.on('error', reject)
      req.end()
    })
  }
  const client = () => ({ cert: file('client.crt'), key: file('client.key') })

  it('test_certificate_required', async () => {
    await expect(send('GET', '/v1/legacy/status')).rejects.toBeTruthy()
  })

  it('test_server_certificate_cannot_impersonate_client', async () => {
    await expect(send('GET', '/v1/legacy/status', { cert: file('server.crt'), key: file('server.key') })).rejects.toBeTruthy()
  })

  it('test_methods_and_override_never_dispatch', async () => {
    const touched = vi.fn(() => { throw new Error('dispatch reached') })
    server.deps.token_value = touched as any
    const { factory } = mockClient()
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE', 'CONNECT']) {
      expect(await send(method, '/v1/legacy/campaigns?account=act_1', client()), method).toBe(405)
    }
    expect(await send('GET', '/v1/legacy/status', { ...client(), headers: { 'X-HTTP-Method-Override': 'DELETE' } })).toBe(400)
    expect(touched).not.toHaveBeenCalled()
    expect(factory).not.toHaveBeenCalled()
  })
})
