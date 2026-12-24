// Shopee reader (ADR-0149): every Shopee answer comes from a fake transport; nothing here touches the network.
import { constants, createCipheriv, createHmac, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { request as httpRequest, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as shopee from './shopee.js'
import * as server from './server.js'

const SOURCE = 'steam-0123456789ab'
const PARTNER_ID = 2001234
const PARTNER_KEY = 'qaPartnerKey' + 'x'.repeat(20) // test value, not a real key
const OTHER_KEY = 'qaOtherKey' + 'y'.repeat(20)
const RECORD = { partner_id: PARTNER_ID, partner_key: PARTNER_KEY, environment: 'test' }
const NOW = 1_797_000_000 // seconds; fixed clock
const HOST = shopee.HOSTS.test

let directory: string
const original = { config: { ...shopee.config }, send: server.TRANSPORT.send, clock: { ...shopee.clock }, env: process.env.SHOPEE_REVISION_KEY }

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'shopee-reader-'))
  writeFileSync(join(directory, 'revision.key'), 'qa-only-revision-key')
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))
beforeEach(() => {
  shopee.config.KEY_DIR = join(directory, 'keys-' + randomBytes(4).toString('hex'))
  shopee.config.REDIRECT_PREFIX = 'https://mrecom.vn/'
  process.env.SHOPEE_REVISION_KEY = join(directory, 'revision.key')
  shopee.clock.time = () => NOW
  shopee.clock.now = () => new Date(Date.UTC(2026, 11, 10, 5)) // 10/12/2026 13:00 Manila
  shopee.SHOP_LOCKS.clear()
})
afterEach(() => {
  Object.assign(shopee.config, original.config)
  server.TRANSPORT.send = original.send
  Object.assign(shopee.clock, original.clock)
  if (original.env === undefined) delete process.env.SHOPEE_REVISION_KEY
  else process.env.SHOPEE_REVISION_KEY = original.env
})

function store(record: object = RECORD) {
  server.write_secret(join(shopee.config.KEY_DIR, SOURCE), JSON.stringify(record))
}
function storeToken(shop: string, overrides: Partial<shopee.ShopToken> = {}) {
  shopee.write_token(SOURCE, shop, {
    partner_id: PARTNER_ID, access_token: 'qa-access-' + shop, refresh_token: 'qa-refresh-' + shop,
    access_expires_at: NOW + 3 * 3600, refresh_expires_at: NOW + 20 * 86400, shop_name: 'Shop ' + shop, region: 'PH', authorized_at: NOW - 86400,
    ...overrides,
  })
}

async function rejection(promise: Promise<unknown>): Promise<any> {
  try { await promise } catch (error) { return error }
  throw new Error('expected an error')
}

type Call = { method: string; path: string; query: URLSearchParams; body: any }

interface FakeOptions {
  shops?: string[] // shop_id_list for a main account
  orders?: number
  detailExtra?: Record<string, unknown>
  refreshStatus?: number
  refreshError?: string
  expireOnce?: boolean // the first shop call answers "invalid access token"
  shopName?: string
  adsRows?: object[]
}

/** A fake Shopee: checks every signature, keeps single-use refresh tokens and pages orders 50 at a time. */
function fakeShopee(options: FakeOptions = {}) {
  const calls: Call[] = []
  const live = new Set<string>(['qa-refresh-111', 'qa-refresh-222', 'qa-refresh-333'])
  let issued = 0
  let expired = options.expireOnce ?? false
  const orders = Array.from({ length: options.orders ?? 0 }, (_, i) => `2612${String(i).padStart(6, '0')}QA`)
  const json = (status: number, data: object): shopee.TransportResult => [status, {}, Buffer.from(JSON.stringify(data))]
  const send: shopee.Transport = async (method, url, _headers, body) => {
    shopee.check_request(method, url) // the fake refuses what the real transport refuses
    await new Promise(resolve => setImmediate(resolve)) // let concurrent turns interleave
    const parsed = new URL(url)
    const query = parsed.searchParams
    const path = parsed.pathname
    calls.push({ method, path, query, body: body ? JSON.parse(body.toString()) : null })
    const ts = Number(query.get('timestamp'))
    const access = query.get('access_token'), shop = query.get('shop_id')
    const base = access !== null ? `${PARTNER_ID}${path}${ts}${access}${shop}` : `${PARTNER_ID}${path}${ts}`
    if (query.get('partner_id') !== String(PARTNER_ID) || query.get('sign') !== createHmac('sha256', PARTNER_KEY).update(base).digest('hex')) {
      return json(403, { error: 'error_sign', message: 'Wrong sign.' })
    }
    if (path === shopee.PATHS.token_get) {
      if (body === null) return json(400, { error: 'error_param' })
      const b = JSON.parse(body.toString())
      if (b.code !== 'qa-code') return json(403, { error: 'error_auth', message: 'Invalid code' })
      issued++
      return json(200, { access_token: 'qa-access-new' + issued, refresh_token: 'qa-refresh-new' + issued, expire_in: 14400, ...(b.main_account_id ? { shop_id_list: options.shops ?? [], merchant_id_list: [] } : {}), error: '', message: '' })
    }
    if (path === shopee.PATHS.token_refresh) {
      const b = JSON.parse(body!.toString())
      if (options.refreshStatus) return json(options.refreshStatus, { error: options.refreshError ?? 'error_server', message: 'x' })
      if (!live.has(b.refresh_token)) return json(403, { error: 'error_param', message: 'Invalid refresh_token.' })
      live.delete(b.refresh_token) // single use
      issued++
      live.add('qa-refresh-r' + issued)
      return json(200, { access_token: 'qa-access-r' + issued, refresh_token: 'qa-refresh-r' + issued, expire_in: 14400, shop_id: b.shop_id, partner_id: PARTNER_ID, error: '' })
    }
    if (expired) {
      expired = false
      return json(403, { error: 'invalid_acceess_token', message: 'Invalid access_token.' })
    }
    if (path === shopee.PATHS.shop_info) return json(200, { shop_name: options.shopName ?? 'QA Shop ' + shop, region: 'PH', status: 'NORMAL', error: '', message: '' })
    if (path === shopee.PATHS.ads_daily) {
      return json(200, { error: '', message: '', response: options.adsRows ?? [
        { date: '01-12-2026', impression: 1000, clicks: 40, ctr: 0.04, direct_order: 3, direct_gmv: 1500.5, expense: 210.75, broad_order: 9 },
        { date: '02-12-2026', impression: '500', clicks: '10', direct_order: 0, direct_gmv: 0, expense: '99.5' },
      ] })
    }
    if (path === shopee.PATHS.order_list) {
      const cursor = Number(query.get('cursor') || '0')
      const page = orders.slice(cursor, cursor + 50)
      const more = cursor + 50 < orders.length
      return json(200, { error: '', response: { more, next_cursor: more ? String(cursor + 50) : '', order_list: page.map(order_sn => ({ order_sn })) } })
    }
    if (path === shopee.PATHS.order_detail) {
      const list = query.get('order_sn_list')!.split(',')
      return json(200, { error: '', response: { order_list: list.map((order_sn, i) => ({
        order_sn, create_time: NOW - 3600 - i, update_time: NOW - 60, order_status: i % 7 === 0 ? 'CANCELLED' : 'COMPLETED', total_amount: 499.0 + i, currency: 'PHP',
        region: 'PH', buyer_username: 'qa-buyer', buyer_user_id: 42, recipient_address: { name: 'QA Buyer', phone: '639000000000', full_address: 'QA street' },
        message_to_seller: 'qa', ...options.detailExtra,
      })) } })
    }
    return json(404, { error: 'error_not_found' })
  }
  server.TRANSPORT.send = send
  return { calls, live, refreshes: () => calls.filter(c => c.path === shopee.PATHS.token_refresh).length }
}

describe('signing', () => {
  it('signs partner-level and shop-level requests with HMAC-SHA256 of the documented strings', () => {
    expect(shopee.partner_base(2001234, '/api/v2/auth/token/get', 1700000000)).toBe('2001234/api/v2/auth/token/get1700000000')
    expect(shopee.shop_base(2001234, '/api/v2/shop/get_shop_info', 1700000000, 'tok', '111')).toBe('2001234/api/v2/shop/get_shop_info1700000000tok111')
    const expected = createHmac('sha256', PARTNER_KEY).update('2001234/api/v2/shop/get_shop_info1700000000tok111').digest('hex')
    expect(shopee.hmac_hex(PARTNER_KEY, '2001234/api/v2/shop/get_shop_info1700000000tok111')).toBe(expected)
    const record = shopee.parse_record(RECORD)
    const url = new URL(shopee.signed_url(record, shopee.PATHS.shop_info, 1700000000, { access_token: 'tok', shop_id: '111' }))
    expect(url.origin).toBe(HOST)
    expect(Object.fromEntries(url.searchParams)).toEqual({ partner_id: '2001234', timestamp: '1700000000', sign: expected, access_token: 'tok', shop_id: '111' })
    const partner = new URL(shopee.signed_url(record, shopee.PATHS.token_get, 1700000000, null))
    expect(partner.searchParams.get('sign')).toBe(createHmac('sha256', PARTNER_KEY).update('2001234/api/v2/auth/token/get1700000000').digest('hex'))
    expect(partner.searchParams.has('access_token')).toBe(false)
    expect(shopee.signed_url({ ...record, environment: 'live' }, shopee.PATHS.token_get, 1, null).startsWith('https://partner.shopeemobile.com/api/v2/auth/token/get?')).toBe(true)
  })
})

describe('read-only allowlist', () => {
  const WRITES = ['/api/v2/product/update_item', '/api/v2/order/cancel_order', '/api/v2/ads/edit_manual_product_ads', '/api/v2/logistics/ship_order',
    '/api/v2/shop/update_profile', '/api/v2/ads/get_all_cpc_ads_daily_performance/../edit', '/api/v2/order/get_order_list2']

  it('refuses every path but the fixed reads before it leaves the machine', async () => {
    for (const path of WRITES) {
      expect(() => shopee.check_request('GET', `${HOST}${path}?x=1`), path).toThrow(shopee.ShopeeError)
      expect(() => shopee.check_request('POST', `${HOST}${path}?x=1`), path).toThrow(shopee.ShopeeError)
      const error = await rejection(shopee.https_transport('POST', `${HOST}${path}?x=1`, {}, Buffer.from('{}'), 5))
      expect(error.code, path).toBe('invalid_data')
    }
    for (const [method, url] of [
      ['GET', `${HOST}${shopee.PATHS.auth_partner}?x=1`], // a link only, never sent
      ['GET', `${HOST}${shopee.PATHS.token_get}?x=1`], // wrong method
      ['POST', `${HOST}${shopee.PATHS.order_list}?x=1`],
      ['GET', `https://evil.test${shopee.PATHS.order_list}?x=1`],
      ['GET', `http://partner.shopeemobile.com${shopee.PATHS.order_list}?x=1`],
      ['GET', `${HOST}${shopee.PATHS.order_list}`],
      ['GET', `${HOST}${shopee.PATHS.order_list}?x=1#f`],
      ['GET', `${HOST}${shopee.PATHS.order_list}?x= 1`],
    ]) {
      const error = await rejection(shopee.https_transport(method, url, {}, method === 'POST' ? Buffer.from('{}') : null, 5))
      expect(error.code, `${method} ${url}`).toBe('invalid_data')
    }
    for (const [path, method] of Object.entries(shopee.SENDABLE)) expect(() => shopee.check_request(method, `${HOST}${path}?a=1`)).not.toThrow()
    expect(shopee.ALLOWED_PATHS.size).toBe(7)
    expect(Object.keys(shopee.SENDABLE)).toHaveLength(6)
  })

  it('never sends an unknown path through the client', async () => {
    let sent = 0
    const client = new shopee.ShopeeClient(shopee.parse_record(RECORD), SOURCE, shopee.clock.monotonic() + 60, async () => { sent++; return [200, {}, Buffer.from('{}')] })
    for (const path of WRITES) expect((await rejection(client.send('POST', path, null, {}, {}))).code).toBe('invalid_data')
    expect((await rejection(client.send('GET', shopee.PATHS.auth_partner, null, {}))).code).toBe('invalid_data')
    expect((await rejection(client.send('GET', shopee.PATHS.token_get, null, {}))).code).toBe('invalid_data')
    expect(sent).toBe(0)
  })

  it('has no Shopee path in its code beyond the seven of the contract', () => {
    for (const file of ['shopee.ts', 'server.ts']) {
      const code = readFileSync(join(import.meta.dirname, file), 'utf8')
      for (const path of code.match(/\/api\/v2\/[a-z_/]+/g) ?? []) expect(shopee.ALLOWED_PATHS.has(path), `${file}: ${path}`).toBe(true)
    }
  })
})

describe('records and redirect', () => {
  it('keeps exactly partner_id, partner_key and environment', () => {
    expect(shopee.parse_record(RECORD)).toEqual(RECORD)
    for (const bad of [{ ...RECORD, extra: 1 }, { ...RECORD, partner_id: '2001234' }, { ...RECORD, partner_id: 0 }, { ...RECORD, environment: 'prod' },
      { ...RECORD, partner_key: 'short' }, { ...RECORD, partner_key: 'has space in the key value' }, { partner_id: 1, partner_key: PARTNER_KEY }]) {
      expect(() => shopee.parse_record(bad)).toThrow(shopee.ShopeeError)
    }
    expect(shopee.revision(shopee.parse_record(RECORD))).toMatch(/^[a-f0-9]{64}$/)
    expect(shopee.revision(shopee.parse_record(RECORD))).not.toBe(shopee.revision(shopee.parse_record({ ...RECORD, partner_key: OTHER_KEY })))
    expect(shopee.revision(null)).toBe('')
  })

  it('accepts only redirects under the configured prefix', () => {
    expect(shopee.check_redirect('https://mrecom.vn/crm/shopee/callback?team=1')).toBe('https://mrecom.vn/crm/shopee/callback?team=1')
    for (const bad of ['https://mrecom.vn.evil.test/', 'http://mrecom.vn/x', 'https://evil.test/https://mrecom.vn/', 'https://mrecom.vn@evil.test/',
      'https://mrecom.vn/x#frag', 'https://mrecom.vn/../x', 'https://mrecom.vn/a b', 'https://mrecom.vn/\\evil', 'javascript:alert(1)', '', 42]) {
      expect(() => shopee.check_redirect(bad), String(bad)).toThrow(shopee.ShopeeError)
    }
    expect(shopee.check_redirect('https://dev.mrecom.vn/cb', 'https://dev.mrecom.vn/')).toBe('https://dev.mrecom.vn/cb')
    expect(() => shopee.check_redirect('https://mrecom.vn/cb', 'http://mrecom.vn/')).toThrow(shopee.ShopeeError)
    expect(() => shopee.check_redirect('https://mrecom.vn/cb', 'https://mrecom.vn')).toThrow(shopee.ShopeeError)
  })
})

describe('data API', () => {
  it('rejects targets outside the fixed operations and their limits', () => {
    for (const target of [
      `/v1/${SOURCE}/costs?shop=111&from=2026-11-01&to=2026-12-01`, // 31 days
      `/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-16`, // 16 days
      `/v1/${SOURCE}/orders?shop=111&from=2026-12-05&to=2026-12-01`,
      `/v1/${SOURCE}/costs?shop=111&from=01-12-2026&to=02-12-2026`,
      `/v1/${SOURCE}/costs?shop=abc&from=2026-12-01&to=2026-12-01`,
      `/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01&x=1`,
      `/v1/${SOURCE}/authorize?code=qa-code`, `/v1/${SOURCE}/authorize?code=qa-code&shop_id=1&main_account_id=2`,
      `/v1/${SOURCE}/auth-link`, `/v1/${SOURCE}/status?revision=xyz`, `/v1/${SOURCE}/delete`, `/v1/gteam-0123456789ab/status`,
      `/v1/${SOURCE}/%73tatus`, `https://evil.test/v1/${SOURCE}/status`,
    ]) {
      expect(() => server.parse_target(target), target).toThrow(shopee.ShopeeError)
    }
    expect(server.parse_target(`/v1/${SOURCE}/costs?shop=111&from=2026-11-02&to=2026-12-01`)[2].end).toBe('2026-12-01')
    expect(server.parse_target(`/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-15`)[2].start).toBe('2026-12-01')
  })

  it('needs a configured source and the current revision', async () => {
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/status`))).code).toBe('not_configured')
    store()
    fakeShopee()
    const status: any = await server.dispatch(`/v1/${SOURCE}/status`)
    expect(status).toEqual({ configured: true, partner_id: PARTNER_ID, environment: 'test', shops: [], revision: shopee.revision(shopee.read_record(SOURCE)), operations: 0 })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/status?revision=${'b'.repeat(64)}`))).code).toBe('revision')
  })

  it('builds a signed auth_partner link without calling Shopee', async () => {
    store()
    const { calls } = fakeShopee()
    const result: any = await server.dispatch(`/v1/${SOURCE}/auth-link?redirect=${encodeURIComponent('https://mrecom.vn/crm/shopee?team=7')}`)
    const url = new URL(result.url)
    expect(url.origin + url.pathname).toBe(HOST + shopee.PATHS.auth_partner)
    expect(url.searchParams.get('redirect')).toBe('https://mrecom.vn/crm/shopee?team=7')
    expect(url.searchParams.get('sign')).toBe(createHmac('sha256', PARTNER_KEY).update(`${PARTNER_ID}${shopee.PATHS.auth_partner}${NOW}`).digest('hex'))
    expect(calls).toHaveLength(0)
    expect(result.url).not.toContain(PARTNER_KEY)
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/auth-link?redirect=${encodeURIComponent('https://evil.test/')}`))).code).toBe('invalid_data')
  })

  it('authorizes a main account: tokens for every shop in shop_id_list, names read, nothing secret returned', async () => {
    store()
    const { calls } = fakeShopee({ shops: ['111', '222', '333'] })
    const result: any = await server.dispatch(`/v1/${SOURCE}/authorize?code=qa-code&main_account_id=9001`)
    expect(result.shops.map((s: any) => [s.shop_id, s.shop_name, s.region, s.state])).toEqual([
      ['111', 'QA Shop 111', 'PH', 'ok'], ['222', 'QA Shop 222', 'PH', 'ok'], ['333', 'QA Shop 333', 'PH', 'ok']])
    expect(calls[0]).toMatchObject({ method: 'POST', path: shopee.PATHS.token_get, body: { code: 'qa-code', partner_id: PARTNER_ID, main_account_id: 9001 } })
    expect(calls.filter(c => c.path === shopee.PATHS.shop_info)).toHaveLength(3)
    expect(JSON.stringify(result)).not.toMatch(/qa-access|qa-refresh/)
    const files = readdirSync(shopee.tokens_dir(SOURCE)).sort()
    expect(files).toEqual(['111.json', '222.json', '333.json'])
    const saved = shopee.read_token(SOURCE, '222')!
    expect(saved).toMatchObject({ partner_id: PARTNER_ID, access_token: 'qa-access-new1', refresh_token: 'qa-refresh-new1', access_expires_at: NOW + 14400,
      refresh_expires_at: NOW + 30 * 86400, main_account_id: 9001, shop_name: 'QA Shop 222', region: 'PH', authorized_at: NOW })
    if (process.platform !== 'win32') expect(statSync(shopee.token_path(SOURCE, '222')).mode & 0o777).toBe(0o600)
    const status: any = await server.dispatch(`/v1/${SOURCE}/status`)
    expect(status.shops).toHaveLength(3)
    expect(status.shops[0]).toEqual({ shop_id: '111', shop_name: 'QA Shop 111', region: 'PH', state: 'ok', refresh_expires_at: NOW + 30 * 86400, authorized_at: NOW })
  })

  it('authorizes one shop by shop_id and refuses a bad code', async () => {
    store()
    const { calls } = fakeShopee()
    const result: any = await server.dispatch(`/v1/${SOURCE}/authorize?code=qa-code&shop_id=555`)
    expect(result.shops.map((s: any) => s.shop_id)).toEqual(['555'])
    expect(calls[0].body).toEqual({ code: 'qa-code', partner_id: PARTNER_ID, shop_id: 555 })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/authorize?code=wrong&shop_id=556`))).code).toBe('permission')
    expect(existsSync(shopee.token_path(SOURCE, '556'))).toBe(false)
  })

  it('refreshes a token that has less than 10 minutes left exactly once under concurrency', async () => {
    store()
    storeToken('111', { access_expires_at: NOW + 300 })
    const fake = fakeShopee()
    const results: any[] = await Promise.all([1, 2, 3, 4].map(() => server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-02`).catch(e => e)))
    // Two slots at the HTTP layer; dispatch itself is called directly here, so all four run.
    expect(results.every(r => Array.isArray(r.data))).toBe(true)
    expect(fake.refreshes()).toBe(1)
    const refresh = fake.calls.find(c => c.path === shopee.PATHS.token_refresh)!
    expect(refresh.body).toEqual({ refresh_token: 'qa-refresh-111', partner_id: PARTNER_ID, shop_id: 111 })
    const saved = shopee.read_token(SOURCE, '111')!
    expect(saved.access_token).toBe('qa-access-r1')
    expect(saved.refresh_token).toBe('qa-refresh-r1')
    expect(saved.access_expires_at).toBe(NOW + 14400)
    const ads = fake.calls.filter(c => c.path === shopee.PATHS.ads_daily)
    expect(ads.every(c => c.query.get('access_token') === 'qa-access-r1')).toBe(true)
  })

  it('does not refresh a token with more than 10 minutes left', async () => {
    store()
    storeToken('111', { access_expires_at: NOW + 601 })
    const fake = fakeShopee()
    await server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-02`)
    expect(fake.refreshes()).toBe(0)
  })

  it('refreshes once when Shopee refuses the access token, then retries', async () => {
    store()
    storeToken('111')
    const fake = fakeShopee({ expireOnce: true })
    const result: any = await server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-02`)
    expect(result.data).toHaveLength(2)
    expect(fake.refreshes()).toBe(1)
    expect(fake.calls.filter(c => c.path === shopee.PATHS.ads_daily).map(c => c.query.get('access_token'))).toEqual(['qa-access-111', 'qa-access-r1'])
  })

  it('marks the shop reauthorize when the refresh token is refused for good, and stops calling Shopee', async () => {
    store()
    storeToken('111', { access_expires_at: NOW + 60, refresh_token: 'qa-refresh-dead' })
    const fake = fakeShopee()
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('reauthorize')
    const saved = shopee.read_token(SOURCE, '111')!
    expect(saved.state).toBe('reauthorize')
    expect(saved.refresh_token).toBe('')
    const before = fake.calls.length
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('reauthorize')
    expect(fake.calls.length).toBe(before)
    const status: any = await server.dispatch(`/v1/${SOURCE}/status`)
    expect(status.shops[0]).toMatchObject({ shop_id: '111', state: 'reauthorize' })
    // Authorizing again brings the shop back.
    await server.dispatch(`/v1/${SOURCE}/authorize?code=qa-code&shop_id=111`)
    expect(((await server.dispatch(`/v1/${SOURCE}/status`)) as any).shops[0].state).toBe('ok')
  })

  it('keeps the tokens on a passing failure (Shopee down, rate limit, wrong key)', async () => {
    store()
    for (const [status, error, code] of [[500, 'error_server', 'unavailable'], [429, 'error_too_many_request', 'rate_limited'], [403, 'error_sign', 'permission']] as const) {
      storeToken('111', { access_expires_at: NOW + 60 })
      fakeShopee({ refreshStatus: status, refreshError: error })
      expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe(code)
      expect(shopee.read_token(SOURCE, '111')).toMatchObject({ refresh_token: 'qa-refresh-111' })
      expect(shopee.read_token(SOURCE, '111')!.state).toBeUndefined()
    }
    storeToken('111', { refresh_expires_at: NOW - 1 })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('reauthorize')
  })

  it('reads daily Ads costs with DD-MM-YYYY dates and maps the fields', async () => {
    store()
    storeToken('111')
    const { calls } = fakeShopee()
    const result: any = await server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-02`)
    expect(result).toEqual({
      shop_id: '111', currency: 'PHP',
      data: [
        { date: '2026-12-01', expense: 210.75, impression: 1000, clicks: 40, direct_order: 3, direct_gmv: 1500.5 },
        { date: '2026-12-02', expense: 99.5, impression: 500, clicks: 10, direct_order: 0, direct_gmv: 0 },
      ],
      revision: shopee.revision(shopee.read_record(SOURCE)), operations: 1,
    })
    const ads = calls.find(c => c.path === shopee.PATHS.ads_daily)!
    expect([ads.method, ads.query.get('start_date'), ads.query.get('end_date'), ads.query.get('shop_id')]).toEqual(['GET', '01-12-2026', '02-12-2026', '111'])
    // Not after today (shop time), and only shops this Team authorized.
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-10&to=2026-12-11`))).code).toBe('invalid_data')
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=999&from=2026-12-01&to=2026-12-01`))).code).toBe('permission')
    fakeShopee({ adsRows: [{ date: '2026-12-01', expense: 1 }] })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('upstream')
    fakeShopee({ adsRows: [{ date: '01-11-2026', expense: 1 }] })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/costs?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('upstream')
  })

  it('pages through every order by create_time, then reads details 50 at a time without buyer data', async () => {
    store()
    storeToken('111')
    const { calls } = fakeShopee({ orders: 120 })
    const result: any = await server.dispatch(`/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-03`)
    const lists = calls.filter(c => c.path === shopee.PATHS.order_list)
    expect(lists.map(c => c.query.get('cursor'))).toEqual(['', '50', '100'])
    const first = lists[0].query
    expect(first.get('time_range_field')).toBe('create_time')
    // Manila (UTC+8): 01/12 00:00 to 03/12 23:59:59.
    expect(Number(first.get('time_from'))).toBe(Date.UTC(2026, 10, 30, 16) / 1000)
    expect(Number(first.get('time_to'))).toBe(Date.UTC(2026, 11, 3, 16) / 1000 - 1)
    const details = calls.filter(c => c.path === shopee.PATHS.order_detail)
    expect(details.map(c => c.query.get('order_sn_list')!.split(',').length)).toEqual([50, 50, 20])
    expect(details.every(c => c.query.get('response_optional_fields') === 'total_amount')).toBe(true)
    expect(result.shop_id).toBe('111')
    expect(result.data).toHaveLength(120)
    for (const order of result.data) expect(Object.keys(order)).toEqual(['order_sn', 'create_time', 'update_time', 'order_status', 'total_amount', 'currency'])
    expect(result.data[0]).toEqual({ order_sn: '2612000000QA', create_time: NOW - 3600, update_time: NOW - 60, order_status: 'CANCELLED', total_amount: 499, currency: 'PHP' })
    const text = JSON.stringify(result)
    for (const pii of ['qa-buyer', 'QA Buyer', '639000000000', 'QA street', 'buyer', 'recipient', 'message_to_seller']) expect(text).not.toContain(pii)
    expect(result.operations).toBe(6)
  })

  it('reads no orders when the window is empty and refuses an order Shopee did not list', async () => {
    store()
    storeToken('111')
    let fake = fakeShopee({ orders: 0 })
    expect(((await server.dispatch(`/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-01`)) as any).data).toEqual([])
    expect(fake.calls.filter(c => c.path === shopee.PATHS.order_detail)).toHaveLength(0)
    fake = fakeShopee({ orders: 3, detailExtra: { order_sn: 'SOMEOTHER' } })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/orders?shop=111&from=2026-12-01&to=2026-12-01`))).code).toBe('upstream')
  })

  it('never reflects the partner_key or a token', async () => {
    store()
    storeToken('111')
    fakeShopee({ adsRows: [] })
    expect(() => server.assert_no_secret({ name: 'x' + PARTNER_KEY }, server.secrets_of(SOURCE, shopee.parse_record(RECORD)))).toThrow(shopee.ShopeeError)
    expect(() => server.assert_no_secret({ name: 'qa-refresh-111' }, server.secrets_of(SOURCE, shopee.parse_record(RECORD)))).toThrow(shopee.ShopeeError)
    fakeShopee({ shopName: PARTNER_KEY })
    expect((await rejection(server.dispatch(`/v1/${SOURCE}/authorize?code=qa-code&shop_id=222`))).code).toBe('invalid_data')
  })
})

describe('configuration API', () => {
  const actor = '12345678-1234-1234-1234-1234567890ab'
  async function envelope(config: server.Configuration, payload: (revision: string) => object) {
    const challenge: any = await config.dispatch('/configuration/challenge', { actor, source: SOURCE })
    const aes = randomBytes(32), iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', aes, iv)
    cipher.setAAD(Buffer.from(challenge.nonce))
    const sealed = Buffer.concat([cipher.update(JSON.stringify(payload(challenge.revision))), cipher.final(), cipher.getAuthTag()])
    const publicKey = createPublicKey({ key: Buffer.from(challenge.public_key, 'base64'), format: 'der', type: 'spki' })
    return {
      nonce: challenge.nonce, iv: iv.toString('base64'), ciphertext: sealed.toString('base64'),
      key: publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aes).toString('base64'),
    }
  }

  it('rotates through an encrypted envelope, keeps shop tokens, restores, and remove deletes everything', async () => {
    const config = new server.Configuration()
    let now = 1000
    shopee.clock.monotonic = () => now
    fakeShopee()
    expect(await config.dispatch('/configuration/status', { actor, source: SOURCE })).toEqual({
      configured: false, revision: '', source: SOURCE, partner_id: null, environment: null,
      previous: { configured: false, revision: null, partner_id: null, saved_at: null },
    })
    let env = await envelope(config, revision => ({ partner_id: String(PARTNER_ID), partner_key: ` ${PARTNER_KEY} `, environment: 'test', revision, source: SOURCE, actor }))
    const first: any = await config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env })
    expect(first).toMatchObject({ configured: true, partner_id: PARTNER_ID, environment: 'test', shops: [], previous: { configured: false } })
    expect(JSON.stringify(first)).not.toContain(PARTNER_KEY)
    expect(JSON.parse(readFileSync(join(shopee.config.KEY_DIR, SOURCE), 'utf8'))).toEqual(RECORD)
    if (process.platform !== 'win32') expect(statSync(join(shopee.config.KEY_DIR, SOURCE)).mode & 0o777).toBe(0o600)

    storeToken('111')
    storeToken('222')
    now += 61
    // A wrong new key is caught by one signed get_shop_info (no refresh token is spent).
    env = await envelope(config, revision => ({ partner_id: PARTNER_ID, partner_key: OTHER_KEY, environment: 'test', revision, source: SOURCE, actor }))
    const fake = fakeShopee()
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('permission')
    expect(fake.refreshes()).toBe(0)
    expect(shopee.read_record(SOURCE)!.partner_key).toBe(PARTNER_KEY)

    // The real key rotated to the "test" environment value again with live: shops stay.
    now += 61
    env = await envelope(config, revision => ({ partner_id: PARTNER_ID, partner_key: PARTNER_KEY, environment: 'live', revision, source: SOURCE, actor }))
    server.TRANSPORT.send = async () => [200, {}, Buffer.from('{"shop_name":"x","region":"PH","error":""}')]
    const second: any = await config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env })
    expect(second.environment).toBe('live')
    expect(second.previous).toMatchObject({ configured: true, revision: first.revision })
    expect(second.shops.map((s: any) => s.shop_id)).toEqual(['111', '222'])
    expect(shopee.read_token(SOURCE, '111')!.refresh_token).toBe('qa-refresh-111')

    now += 61
    const restored: any = await config.dispatch('/configuration/restore', { actor, source: SOURCE })
    expect(restored.revision).toBe(first.revision)
    expect(restored.previous.revision).toBe(second.revision)
    expect(restored.shops).toHaveLength(2)

    const removed = await config.dispatch('/configuration/remove', { actor, source: SOURCE })
    expect(removed).toMatchObject({ configured: false, previous: { configured: false } })
    expect(existsSync(join(shopee.config.KEY_DIR, SOURCE))).toBe(false)
    expect(existsSync(shopee.tokens_dir(SOURCE))).toBe(false)
    expect(shopee.list_shops(SOURCE)).toEqual([])
  })

  it('shows tokens of another app as reauthorize after a partner_id change', async () => {
    store({ ...RECORD, partner_id: PARTNER_ID + 1 })
    storeToken('111')
    expect(((await server.dispatch(`/v1/${SOURCE}/status`)) as any).shops[0].state).toBe('reauthorize')
  })

  it('accepts the first key saved within a minute of the machine starting', async () => {
    // clock.monotonic counts from machine boot: "never saved" must not look like "saved at boot".
    const monotonic = shopee.clock.monotonic
    shopee.clock.monotonic = () => 5
    try {
      const config = new server.Configuration()
      fakeShopee()
      const env = await envelope(config, revision => ({ partner_id: PARTNER_ID, partner_key: PARTNER_KEY, environment: 'test', revision, source: SOURCE, actor }))
      await config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env })
      expect(((await config.dispatch('/configuration/status', { actor, source: SOURCE })) as any).configured).toBe(true)
    } finally {
      shopee.clock.monotonic = monotonic
    }
  })

  it('refuses a tampered or replayed envelope, bad payloads and unknown bodies', async () => {
    const config = new server.Configuration()
    fakeShopee()
    let env = await envelope(config, revision => ({ partner_id: PARTNER_ID, partner_key: PARTNER_KEY, environment: 'test', revision, source: SOURCE, actor: 'someone-else' }))
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('invalid_data')
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('revision')
    env = await envelope(config, revision => ({ partner_id: PARTNER_ID, partner_key: PARTNER_KEY, environment: 'test', revision, source: SOURCE, actor, extra: 1 }))
    expect((await rejection(config.dispatch('/configuration/rotate', { actor, source: SOURCE, envelope: env }))).code).toBe('invalid_data')
    for (const body of [[], { actor: 'x', source: SOURCE }, { actor, source: 'gteam-0123456789ab' }, { actor, source: SOURCE, extra: 1 }]) {
      expect((await rejection(config.dispatch('/configuration/status', body))).code).toBe('invalid_data')
    }
    for (let i = 0; i < 2; i++) await config.dispatch('/configuration/challenge', { actor, source: SOURCE })
    expect((await rejection(config.dispatch('/configuration/challenge', { actor, source: SOURCE }))).code).toBe('rate_limited')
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

  function send(method: string, path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers, agent: false })
      req.on('response', res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString(), headers: res.headers }))
      })
      req.on('connect', res => { resolve({ status: res.statusCode!, body: '', headers: res.headers }); req.destroy() })
      req.on('error', reject)
      req.end()
    })
  }

  it('answers only fixed GETs with {error} bodies', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE', 'CONNECT']) expect((await send(method, `/v1/${SOURCE}/status`)).status, method).toBe(405)
    const override = await send('GET', `/v1/${SOURCE}/status`, { 'X-HTTP-Method-Override': 'DELETE' })
    expect([override.status, override.body]).toEqual([400, '{"error": "invalid_data", "code": "invalid_data"}'])
    const missing = await send('GET', `/v1/${SOURCE}/status`)
    expect([missing.status, missing.body]).toEqual([502, '{"error": "not_configured", "code": "not_configured", "retry_after": 0}'])
    expect(missing.headers['cache-control']).toBe('no-store')
    expect(JSON.parse((await send('GET', `/v1/${SOURCE}/status?a`)).body).error).toBe('invalid_data')
  })
})
