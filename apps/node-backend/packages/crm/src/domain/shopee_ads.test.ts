// ADR-0149: Shopee configuration, authorization and shop holder endpoints (fake shopee-reader through t.rt.fetch).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const { register_shopee_urls, redirect_for } = await import('./shopee_ads.js')
const REV = 'e'.repeat(64)
const SOURCE = 'steam-0123456789ab'

describe('Shopee views', () => {
  let t: CrmTestApp, team: string, other: string, leader: string, staff: string, gone: string, outsider: string, connection: string, shop: string
  let ctx: Record<string, any>
  let calls: { url: string; body?: string }[]
  let answer: (url: string) => { status: number; body: unknown }

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => register_shopee_urls(app)])
    team = randomUUID(); other = randomUUID(); leader = randomUUID(); staff = randomUUID(); gone = randomUUID(); outsider = randomUUID()
    connection = randomUUID(); shop = randomUUID()
    const teams = [{ uuid: team, code: 'SAN', name: 'Sàn' }, { uuid: other, code: 'EDU', name: 'EDU' }]
    ctx = {
      role: 'leader', employee_uuid: leader, team_uuid: team, team_read_access: true, teams, write_teams: [teams[0]],
      employees: [
        { uuid: staff, code: 'MRE100', ads_code: 'THAI', name: 'Phan Anh Thái', team_uuid: team },
        { uuid: leader, code: 'MRE001', ads_code: null, name: 'Leader Sàn', team_uuid: team },
        { uuid: outsider, code: 'MRE200', ads_code: 'EDU1', name: 'Người EDU', team_uuid: other },
      ],
      former_employees: [{ uuid: gone, code: 'MRE099', ads_code: 'OLD', name: 'Đã nghỉ', team_uuid: team, status: 'terminated' }],
    }
    ctx.performance_employees = ctx.employees // ERP always sends both (crm_bridge.ts)
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    await t.db.query(`INSERT INTO crm_domain_shopeeconnection (uuid, team_uuid, source_id, source_revision, partner_id, environment, version, updated_at)
      VALUES ($1, $2, $3, $4, '2001234', 'test', 1, now())`, [connection, team, SOURCE, REV])
    await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, refresh_expires_at, authorized_at, available)
      VALUES ($1, $2, 880001, 'Shop PH 1', 'PH', 'ok', '2027-01-05T00:00:00Z', '2026-12-06T00:00:00Z', true)`, [shop, connection])
    calls = []
    answer = () => ({ status: 200, body: {} })
    t.rt.fetch = (async (url: any, init?: any) => {
      calls.push({ url: String(url), body: init?.body })
      const a = answer(String(url))
      return new Response(JSON.stringify(a.body), { status: a.status })
    }) as typeof fetch
    t.rt.now = () => new Date('2026-12-10T05:00:00Z')
  })

  it('configuration lists the key, shops with holder and last read, and the holder picker', async () => {
    await t.db.query(`INSERT INTO crm_domain_shopeeshopowner (uuid, shop_id, employee_uuid, valid_from, created_by, created_at) VALUES ($1, $2, $3, '2026-12-01', $4, now())`, [randomUUID(), shop, staff, leader])
    await t.db.query(`INSERT INTO crm_domain_shopeesync (kind, slot, shop_id, date_from, date_to, state, error_code, rows, started_at, finished_at)
      VALUES ('schedule', now(), $1, '2026-12-10', '2026-12-10', 'error', 'rate_limited', 0, '2026-12-10T04:00:00Z', '2026-12-10T04:00:01Z')`, [shop])
    answer = url => url.endsWith('/configuration/status')
      ? { status: 200, body: { previous: { configured: true, revision: 'c'.repeat(64), partner_id: 2001111, saved_at: 1764900000 } } }
      : { status: 404, body: {} }
    const r = await t.request('GET', `/api/v1/crm/shopee/configuration/?team=${team}`)
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect(r.json).toEqual({
      configured: true, can_configure: true, can_restore: true,
      previous: { fingerprint: 'cccccccc', partner_id: '2001111', saved_at: '2025-12-05T02:00:00+00:00' },
      fingerprint: 'eeeeeeee', partner_id: '2001234', environment: 'test',
      shops: [{ uuid: shop, shop_id: 880001, shop_name: 'Shop PH 1', region: 'PH', state: 'ok', refresh_expires_at: '2027-01-05T00:00:00+00:00',
        owner: { uuid: staff, name: 'Phan Anh Thái', code: 'THAI', valid_from: '2026-12-01' },
        last_sync: { state: 'error', error_code: 'rate_limited', finished_at: '2026-12-10T04:00:01+00:00' } }],
      sync: { last_ok_at: null, last_error: 'rate_limited', last_error_at: '2026-12-10T04:00:01+00:00' },
      employees: [{ uuid: leader, name: 'Leader Sàn', code: 'MRE001' }, { uuid: staff, name: 'Phan Anh Thái', code: 'THAI' }],
    })
    expect(JSON.parse(calls[0].body!)).toEqual({ actor: leader, source: SOURCE })
    const s = await t.request('GET', '/api/v1/crm/shopee/sources/')
    expect(s.json).toEqual({ teams: [{ team, configured: true, shops: 1, reauthorize: 0 }] })
    // ads staff see the shops but not the picker, and the reader configuration is not asked
    ctx.role = 'ads'; calls = []
    const a = await t.request('GET', `/api/v1/crm/shopee/configuration/?team=${team}`)
    expect([a.json.can_configure, a.json.employees, a.json.shops.length, calls.length]).toEqual([false, [], 1, 0])
  })

  it('auth link goes back to the Connections page; only the Leader of the Team or CEO may ask', async () => {
    answer = () => ({ status: 200, body: { url: 'https://partner.test-stable.shopeemobile.com/api/v2/shop/auth_partner?sign=x' } })
    const r = await t.request('GET', `/api/v1/crm/shopee/auth-link/?team=${team}`)
    expect([r.status, r.json]).toEqual([200, { url: 'https://partner.test-stable.shopeemobile.com/api/v2/shop/auth_partner?sign=x' }])
    const redirect = encodeURIComponent(`https://mrecom.vn/crm/webcake?tab=cpqc&source=shopee_ads&team=${team}`)
    expect(calls[0].url).toBe(`https://shopee-reader:8443/v1/${SOURCE}/auth-link?revision=${REV}&redirect=${redirect}`)
    t.config.extra.SHOPEE_REDIRECT_BASE = 'https://dev.mrecom.vn/'
    expect(t.run(() => redirect_for(team))).toBe(`https://dev.mrecom.vn/crm/webcake?tab=cpqc&source=shopee_ads&team=${team}`)
    answer = () => ({ status: 200, body: { url: 'https://evil.example/x' } })
    expect((await t.request('GET', `/api/v1/crm/shopee/auth-link/?team=${team}`)).json.code).toBe('invalid_data')
    ctx.role = 'ads'
    const denied = await t.request('GET', `/api/v1/crm/shopee/auth-link/?team=${team}`)
    expect([denied.status, denied.json]).toEqual([403, { detail: 'Chỉ CEO hoặc Leader của Team được cấu hình Shopee.' }])
    ctx.role = 'leader'
    expect((await t.request('GET', `/api/v1/crm/shopee/auth-link/?team=${other}`)).status).toBe(403) // read team, not written by this Leader
    expect((await t.request('GET', `/api/v1/crm/shopee/auth-link/?team=${randomUUID()}`)).status).toBe(403) // out of scope
  })

  it('authorize mirrors the shops of the main account and audits', async () => {
    answer = () => ({ status: 200, body: { shops: [
      { shop_id: 880001, shop_name: 'Shop PH 1 mới', region: 'PH', state: 'ok', refresh_expires_at: 1798761600, authorized_at: 1765335600 },
      { shop_id: 880002, shop_name: 'Shop PH 2', region: 'PH', state: 'ok' },
      { shop_id: 'x' }] } })
    const r = await t.request('POST', '/api/v1/crm/shopee/authorize/', { team, code: 'abc123', main_account_id: 556677 })
    expect(r.status).toBe(200)
    expect(calls[0].url).toBe(`https://shopee-reader:8443/v1/${SOURCE}/authorize?revision=${REV}&code=abc123&main_account_id=556677`)
    expect(r.json.shops.map((s: any) => [s.shop_id, s.shop_name, s.owner])).toEqual([[880001, 'Shop PH 1 mới', null], [880002, 'Shop PH 2', null]])
    expect(r.json.shops[0].refresh_expires_at).toBe('2027-01-01T00:00:00+00:00')
    const audit = (await t.db.query(`SELECT action, kind, after FROM crm_domain_audit`)).rows
    expect(audit).toEqual([{ action: 'shopee_shops_authorized', kind: 'shopee', after: { main_account_id: '556677', shops: ['880001', '880002'] } }])
    expect((await t.request('POST', '/api/v1/crm/shopee/authorize/', { team, code: 'abc', shop_id: 1, main_account_id: 2 })).json).toEqual({ detail: 'Dữ liệu không hợp lệ.' })
    expect((await t.request('POST', '/api/v1/crm/shopee/authorize/', { team, code: 'a b', shop_id: 1 })).json).toEqual({ detail: 'Mã uỷ quyền Shopee không hợp lệ.' })
    answer = () => ({ status: 409, body: { error: 'reauthorize' } })
    const e = await t.request('POST', '/api/v1/crm/shopee/authorize/', { team, code: 'abc', shop_id: '880001' })
    expect([e.status, e.json.code]).toEqual([409, 'reauthorize'])
    ctx.role = 'ads'
    expect((await t.request('POST', '/api/v1/crm/shopee/authorize/', { team, code: 'abc', shop_id: 1 })).status).toBe(403)
  })

  it('holder: an active employee of the Team only, from a day; removal applies from today; audited', async () => {
    const url = `/api/v1/crm/shopee/shops/${shop}/owner/`
    const r = await t.request('POST', url, { employee: staff, valid_from: '2026-12-01' })
    expect(r.status).toBe(200)
    expect(r.json.shops[0].owner).toEqual({ uuid: staff, name: 'Phan Anh Thái', code: 'THAI', valid_from: '2026-12-01' })
    // inactive (former) employee, another Team's employee, unknown uuid
    for (const employee of [gone, outsider, randomUUID()]) {
      const x = await t.request('POST', url, { employee })
      expect([x.status, x.json]).toEqual([400, { detail: 'employee: Chọn nhân sự đang làm việc trong Team.' }])
    }
    expect((await t.request('POST', url, { employee: staff, valid_from: '2026-11-30' })).status).toBe(400)
    expect((await t.request('POST', url, { employee: staff, valid_from: '2026-12-11' })).status).toBe(400)
    // a new holder from today keeps the earlier days with the first one
    expect((await t.request('POST', url, { employee: leader })).json.shops[0].owner.uuid).toBe(leader)
    const history = (await t.db.query('SELECT employee_uuid, valid_from FROM crm_domain_shopeeshopowner ORDER BY valid_from')).rows
    expect(history).toEqual([{ employee_uuid: staff, valid_from: '2026-12-01' }, { employee_uuid: leader, valid_from: '2026-12-10' }])
    const d = await t.request('DELETE', url)
    expect([d.status, d.json.shops[0].owner]).toEqual([200, null])
    expect((await t.request('DELETE', url)).json).toEqual({ detail: 'Shop chưa có người giữ.' })
    const audit = (await t.db.query(`SELECT action FROM crm_domain_audit ORDER BY created_at, action`)).rows.map((x: any) => x.action)
    expect(audit.sort()).toEqual(['shopee_shop_owner.removed', 'shopee_shop_owner.set', 'shopee_shop_owner.set'])
    // missing capability, out-of-scope Team, unknown shop
    ctx.role = 'ads'
    expect((await t.request('POST', url, { employee: staff })).json).toEqual({ detail: 'Chỉ CEO hoặc Leader của Team được cấu hình Shopee.' })
    ctx.role = 'leader'; ctx.teams = [ctx.teams[1]]; ctx.write_teams = []
    expect((await t.request('POST', url, { employee: staff })).status).toBe(403)
    expect((await t.request('POST', `/api/v1/crm/shopee/shops/${randomUUID()}/owner/`, { employee: staff })).status).toBe(404)
  })

  it('challenge, rotate (lists shops again) and remove', async () => {
    const fresh = randomUUID()
    ctx.teams.push({ uuid: fresh, code: 'NEW', name: 'Mới' }); ctx.write_teams.push({ uuid: fresh })
    answer = () => ({ status: 200, body: { nonce: 'n', public_key: 'k' } })
    const c = await t.request('POST', '/api/v1/crm/shopee/configuration/', { team: fresh, action: 'challenge' })
    expect(c.json.source).toMatch(/^steam-[a-f0-9]{12}$/)
    expect(calls[0].url).toBe('https://shopee-reader:8444/configuration/challenge')
    answer = url => url.endsWith('/configuration/rotate')
      ? { status: 200, body: { configured: true, revision: 'd'.repeat(64), partner_id: 2009999, environment: 'live' } }
      : { status: 200, body: { configured: true, shops: [{ shop_id: 990001, shop_name: 'Shop mới', region: 'PH', state: 'reauthorize' }] } }
    const envelope = { nonce: 'n', key: 'k', iv: 'i', ciphertext: 'c' }
    const r = await t.request('POST', '/api/v1/crm/shopee/configuration/', { team: fresh, action: 'rotate', envelope, source: c.json.source })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ configured: true, fingerprint: 'dddddddd', partner_id: '2009999', environment: 'live' })
    expect(r.json.shops.map((s: any) => [s.shop_id, s.state])).toEqual([[990001, 'reauthorize']])
    expect(calls.at(-1)!.url).toBe(`https://shopee-reader:8443/v1/${c.json.source}/status?revision=${'d'.repeat(64)}`)
    expect((await t.request('POST', '/api/v1/crm/shopee/configuration/', { team: fresh, action: 'rotate', envelope, source: SOURCE })).json).toEqual({ detail: 'Nguồn không hợp lệ.' })
    answer = () => ({ status: 200, body: { configured: false } })
    const x = await t.request('POST', '/api/v1/crm/shopee/configuration/', { team: fresh, action: 'remove' })
    expect([x.json.configured, x.json.shops]).toEqual([false, []])
    expect((await t.db.query('SELECT available FROM crm_domain_shopeeshop WHERE shop_id = 990001')).rows).toEqual([{ available: false }])
    const audit = (await t.db.query(`SELECT action FROM crm_domain_audit ORDER BY created_at`)).rows.map((a: any) => a.action)
    expect(audit).toEqual(['shopee_source_saved', 'shopee_source_removed'])
    expect((await t.request('POST', '/api/v1/crm/shopee/configuration/', { team, action: 'challenge', x: 1 })).json).toEqual({ detail: 'Chỉ nhận yêu cầu cấu hình đã mã hóa.' })
    ctx.role = 'ads'
    expect((await t.request('POST', '/api/v1/crm/shopee/configuration/', { team, action: 'challenge' })).status).toBe(403)
  })
})
