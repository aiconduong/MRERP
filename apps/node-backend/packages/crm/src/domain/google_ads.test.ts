// google_ads.py views have no Python tests in the prod image; these check the ported endpoints against the source.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const { register_google_urls } = await import('./google_ads_codes.js')
const REV = 'b'.repeat(64)

describe('Google views', () => {
  let t: CrmTestApp, team: string, other: string, leader: string, connection: string
  let ctx: Record<string, any>
  let calls: { url: string; body?: string }[]
  let answer: (url: string) => { status: number; body: unknown }

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => register_google_urls(app)])
    team = randomUUID(); other = randomUUID(); leader = randomUUID(); connection = randomUUID()
    const teams = [{ uuid: team, code: 'T1', name: 'Trend' }, { uuid: other, code: 'T2', name: 'Malay' }]
    ctx = { role: 'leader', employee_uuid: leader, team_uuid: team, team_read_access: true, teams, write_teams: [teams[0]], employees: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
      VALUES ($1, $2, 'gteam-0123456789ab', $3, '1234567890', 'reader@x.iam.gserviceaccount.com', 1, now(), 400)`, [connection, team, REV])
    calls = []
    answer = () => ({ status: 200, body: { revision: REV } })
    t.rt.fetch = (async (url: any, init?: any) => {
      calls.push({ url: String(url), body: init?.body })
      const a = answer(String(url))
      return new Response(JSON.stringify(a.body), { status: a.status })
    }) as typeof fetch
  })

  it('configuration lists the key, accounts, sync and previous key', async () => {
    answer = url => url.endsWith('/configuration/status')
      ? { status: 200, body: { revision: REV, previous: { configured: true, revision: 'c'.repeat(64), mcc: '1112223334', saved_at: 1764900000 } } }
      : { status: 404, body: {} }
    const r = await t.request('GET', `/api/v1/crm/google/configuration/?team=${team}`)
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect(r.json).toEqual({
      configured: true, can_configure: true, can_restore: true, mcc: '1234567890', identity: 'reader@x.iam.gserviceaccount.com',
      fingerprint: 'bbbbbbbb', previous: { fingerprint: 'cccccccc', mcc: '1112223334', saved_at: '2025-12-05T02:00:00+00:00' },
      accounts: [], sync: { last_ok_at: null, last_error: null, last_error_at: null }, mccs: [],
    })
    expect(JSON.parse(calls[0].body!)).toEqual({ actor: leader, source: 'gteam-0123456789ab' })
    const s = await t.request('GET', '/api/v1/crm/google/sources/')
    expect(s.json).toEqual({ teams: [{ team, configured: true, mcc: '1234567890', accounts: 0 }] })
  })

  it('an MCC is added after the reader checks it, refused twice, and removed', async () => {
    answer = url => url.includes('/accounts')
      ? { status: 200, body: { revision: REV, data: [{ customer_id: '2222222222', name: 'GG 1', currency: 'USD', timezone: 'Asia/Manila', manager: false, status: 'ENABLED' }] } }
      : { status: 200, body: { revision: REV } }
    const r = await t.request('POST', '/api/v1/crm/google/mccs/', { team, mcc: '555-666-7777', name: '  MCC   hai ' })
    expect(r.status).toBe(201)
    expect(calls.map(c => c.url)).toEqual([
      `https://google-ads-reader:8443/v1/gteam-0123456789ab/status?revision=${REV}&mcc=5556667777`,
      `https://google-ads-reader:8443/v1/gteam-0123456789ab/accounts?revision=${REV}&mcc=5556667777`])
    expect(r.json.mccs).toEqual([{ id: expect.any(String), mcc: '5556667777', name: 'MCC hai', state: 'ok', checked_at: expect.stringMatching(/\+00:00$/), accounts: 1, last_ok_at: null }])
    expect(r.json.accounts).toEqual([{ customer_id: '2222222222', name: 'GG 1', currency: 'USD', timezone: 'Asia/Manila', manager: false, status: 'ENABLED', available: true, mcc: '5556667777' }])
    expect((await t.request('POST', '/api/v1/crm/google/mccs/', { team, mcc: '5556667777' })).json).toEqual({ detail: 'MCC này đã có trong Team.' })
    expect((await t.request('POST', '/api/v1/crm/google/mccs/', { team, mcc: '12' })).json).toEqual({ detail: 'Mã MCC gồm 10 chữ số, ví dụ 123-456-7890.' })
    const id = r.json.mccs[0].id
    const d = await t.request('DELETE', `/api/v1/crm/google/mccs/${id}/`)
    expect(d.status).toBe(200)
    expect(d.json.mccs).toEqual([])
    expect(d.json.accounts[0].available).toBe(false)
    expect((await t.request('DELETE', `/api/v1/crm/google/mccs/${id}/`)).json).toEqual({ detail: 'Không tìm thấy MCC.' })
    const audit = (await t.db.query(`SELECT action FROM crm_domain_audit ORDER BY created_at`)).rows.map((x: any) => x.action)
    expect(audit).toEqual(['google_mcc_added', 'google_mcc_removed'])
  })

  it('a reader refusal is a 409 with its code; ads staff cannot configure', async () => {
    answer = () => ({ status: 403, body: { code: 'not_read_only' } })
    const r = await t.request('POST', '/api/v1/crm/google/mccs/', { team, mcc: '5556667777' })
    expect([r.status, r.json]).toEqual([409, { detail: 'Service account phải có vai trò Chỉ đọc trên MCC. Đổi vai trò trong Google Ads rồi thử lại.', code: 'not_read_only' }])
    ctx.role = 'ads'
    expect((await t.request('POST', '/api/v1/crm/google/accounts/refresh/', { team })).json).toEqual({ detail: 'Chỉ CEO hoặc Leader của Team được cấu hình Google Ads.' })
    expect((await t.request('POST', '/api/v1/crm/google/configuration/', { team, action: 'challenge', x: 1 })).json).toEqual({ detail: 'Chỉ nhận yêu cầu cấu hình đã mã hóa.' })
  })

  it('rotate saves the key, its MCC card and accounts', async () => {
    answer = url => url.endsWith('/configuration/rotate')
      ? { status: 200, body: { configured: true, revision: 'd'.repeat(64), mcc: '1234567890', identity: 'reader@x', accounts: [{ customer_id: '2222222222', name: 'GG 1', currency: 'USD', timezone: '', manager: false, status: 'ENABLED' }] } }
      : { status: 200, body: { revision: REV } }
    const envelope = { nonce: 'n', key: 'k', iv: 'i', ciphertext: 'c' }
    const r = await t.request('POST', '/api/v1/crm/google/configuration/', { team, action: 'rotate', envelope, source: 'gteam-0123456789ab' })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ configured: true, mcc: '1234567890', identity: 'reader@x', fingerprint: 'dddddddd' })
    expect(r.json.mccs.map((m: any) => [m.mcc, m.accounts])).toEqual([['1234567890', 1]])
    expect((await t.db.query('SELECT version FROM crm_domain_googleadsconnection')).rows[0].version).toBe(2)
    expect((await t.request('POST', '/api/v1/crm/google/configuration/', { team, action: 'rotate', envelope, source: 'gteam-000000000000' })).json).toEqual({ detail: 'Nguồn không hợp lệ.' })
  })
})
