// google_sync.py, google_ads.py (reader, mirror, read_costs, preview), google_trace.py and erp_ads_codes.py have no
// Python tests of their own in the prod image; these check the ported rules against the Python source.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const { slot_at, window, due_accounts, tick, backfill } = await import('./google_sync.js')
const { money, mirror, read_costs, preview_payload, ReaderError, period } = await import('./google_ads.js')
const { trace } = await import('./google_trace.js')
const { ERP_SOURCE, wanted, sync } = await import('./erp_ads_codes.js')

const REV = 'a'.repeat(64)

describe('google_sync', () => {
  let t: CrmTestApp, team: string, connection: string, account: string
  let calls: string[]
  let answer: (url: string) => { status: number; body: unknown }

  beforeEach(async () => {
    t = await crmTestApp([])
    team = randomUUID(); connection = randomUUID(); account = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
      VALUES ($1, $2, 'gteam-0123456789ab', $3, '1234567890', '', 1, now(), 400)`, [connection, team, REV])
    await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id, mcc_id)
      VALUES ($1, '2222222222', 'GG 1', 'USD', 'Asia/Manila', false, 'ENABLED', true, $2, NULL)`, [account, connection])
    calls = []
    answer = () => ({ status: 200, body: { revision: REV, data: [], operations: 2 } })
    t.rt.fetch = (async (url: any) => {
      calls.push(String(url))
      const a = answer(String(url))
      return new Response(JSON.stringify(a.body), { status: a.status })
    }) as typeof fetch
  })

  it('slots follow the Vietnam clock', () => {
    expect(slot_at(new Date('2026-12-04T19:59:00Z'))).toBeNull() // 02:59 VN
    expect(slot_at(new Date('2026-12-04T20:00:00Z'))!.toISOString()).toBe('2026-12-04T20:00:00.000Z') // 03:00 VN
    expect(slot_at(new Date('2026-12-05T00:45:10Z'))!.toISOString()).toBe('2026-12-05T00:30:00.000Z') // 07:45 VN -> 07:30
    expect(slot_at(new Date('2026-12-05T16:55:00Z'))!.toISOString()).toBe('2026-12-05T16:50:00.000Z') // 23:55 VN -> 23:50
  })

  it('window reads from day 1 until an ok read covers it, then today or the last three days', async () => {
    const row = (await t.db.query('SELECT * FROM crm_domain_googleadsaccount WHERE uuid = $1', [account])).rows[0]
    const now = new Date('2026-12-05T13:00:00Z') // 20:00 VN, 21:00 Manila; UTC still 05/12
    expect(await t.run(() => window(row, now, slot_at(now)!))).toEqual(['2026-12-01', '2026-12-05'])
    await t.db.query(`INSERT INTO crm_domain_googleadssync (kind, slot, date_from, date_to, state, error_code, operations, rows, started_at, finished_at, account_id)
      VALUES ('backfill', NULL, '2026-12-01', '2026-12-04', 'ok', '', 0, 0, now(), now(), $1)`, [account])
    expect(await t.run(() => window(row, now, slot_at(now)!))).toEqual(['2026-12-03', '2026-12-05'])
    const noon = new Date('2026-12-05T05:10:00Z')
    expect(await t.run(() => window(row, noon, slot_at(noon)!))).toEqual(['2026-12-05', '2026-12-05'])
    // backfill passes now as the slot: only an exact refresh time (20:00:00.000) reads three days
    expect(await t.run(() => window(row, now, now))).toEqual(['2026-12-03', '2026-12-05'])
    const late = new Date('2026-12-05T13:00:30Z')
    expect(await t.run(() => window(row, late, late))).toEqual(['2026-12-05', '2026-12-05'])
  })

  it('tick reads each due account once per slot and keeps rows of the range only', async () => {
    t.rt.now = () => new Date('2026-12-05T05:10:00Z') // 12:10 VN -> slot 11:00
    answer = () => ({ status: 200, body: { revision: REV, account: { currency: 'USD' }, operations: 3, data: [
      { campaign_id: '1', name: 'TULT - VIT - X', status: 'ENABLED', date: '2026-12-05', cost_micros: '1234567' },
      { campaign_id: '2', name: 'OLD - VIT - X', status: 'ENABLED', date: '2026-11-30', cost_micros: '5' },
      { campaign_id: '3', name: 'BAD - VIT - X', status: 'ENABLED', date: '2026-12-02', cost_micros: '1.5' },
    ] } })
    expect(await t.run(() => tick())).toBe(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBe(`https://google-ads-reader:8443/v1/gteam-0123456789ab/costs?account=2222222222&from=2026-12-01&to=2026-12-05&revision=${REV}`)
    const sync = (await t.db.query('SELECT kind, slot, date_from, date_to, state, operations, rows FROM crm_domain_googleadssync')).rows
    expect(sync).toEqual([{ kind: 'schedule', slot: expect.any(String), date_from: '2026-12-01', date_to: '2026-12-05', state: 'ok', operations: 3, rows: 1 }])
    expect(await t.run(() => tick())).toBe(0) // the slot is claimed
    expect(calls).toHaveLength(1)
    const day = (await t.db.query('SELECT campaign_id, cost_micros, currency, source_revision FROM crm_domain_googleadscampaignday')).rows
    expect(day).toEqual([{ campaign_id: '1', cost_micros: 1234567, currency: 'USD', source_revision: REV }])
    const acc = (await t.db.query('SELECT * FROM crm_domain_googleadsaccount')).rows[0]
    const payload = await t.run(() => preview_payload(acc, '2026-12-01', '2026-12-05'))
    expect(payload.campaigns).toEqual([{ campaign_id: '1', name: 'TULT - VIT - X', status: 'ENABLED', total: '1.23', days: { '2026-12-05': '1.23' } }])
    expect(payload.total).toBe('1.23')
    expect(Object.keys(payload)).toEqual(['account', 'from', 'to', 'fetched_at', 'campaigns', 'total', 'counts_in_cpqc', 'counts_in_gg_unit'])
  })

  it('a reader refusal is recorded and keeps earlier rows', async () => {
    t.rt.now = () => new Date('2026-12-05T05:10:00Z')
    await t.db.query(`INSERT INTO crm_domain_googleadscampaignday (campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at, account_id)
      VALUES ('9', 'X - VIT - Y', 'ENABLED', '2026-12-04', 7, 'USD', $1, now(), $2)`, [REV, account])
    answer = () => ({ status: 403, body: { code: 'permission' } })
    expect(await t.run(() => tick())).toBe(0)
    expect((await t.db.query('SELECT state, error_code FROM crm_domain_googleadssync')).rows).toEqual([{ state: 'error', error_code: 'permission' }])
    expect((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_googleadscampaignday')).rows[0].n).toBe(1)
    const acc = (await t.db.query('SELECT * FROM crm_domain_googleadsaccount')).rows[0]
    const error = await t.run(() => read_costs(acc, '2026-12-01', '2026-12-05', 'preview')).catch(e => e)
    expect(error).toBeInstanceOf(ReaderError)
    expect([error.status, error.data]).toEqual([409, { detail: 'File JSON hợp lệ nhưng email service account chưa được thêm vào MCC này. Kiểm tra lại mã MCC, rồi thêm email vào Google Ads → Quản trị → Quyền truy cập và bảo mật với vai trò Chỉ đọc.', code: 'permission' }])
    answer = () => ({ status: 200, body: { revision: 'short', data: [] } })
    expect((await t.run(() => read_costs(acc, '2026-12-01', '2026-12-05', 'preview')).catch(e => e)).code).toBe('invalid_data')
  })

  it('closed, unavailable, keyless and removed-MCC accounts are not due; backfill counts', async () => {
    const mcc = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_googleadsmcc (uuid, mcc_id, name, state, checked_at, added_at, removed_at, connection_id) VALUES ($1, '9999999999', '', 'ok', NULL, now(), now(), $2)`, [mcc, connection])
    for (const [cid, status, available, mccId] of [['3333333333', 'CANCELED', true, null], ['4444444444', 'ENABLED', false, null], ['5555555555', 'ENABLED', true, mcc]] as const) {
      await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id, mcc_id)
        VALUES ($1, $2, 'x', 'USD', '', false, $3, $4, $5, $6)`, [randomUUID(), cid, status, available, connection, mccId])
    }
    expect((await t.run(() => due_accounts(null))).map(a => a.customer_id)).toEqual(['2222222222'])
    t.rt.now = () => new Date('2026-12-05T05:10:00Z')
    expect(await t.run(() => backfill('2026-11-20'))).toEqual([1, 0])
    expect(calls[0]).toContain('from=2026-12-01&to=2026-12-05')
  })

  it('money, period and mirror', async () => {
    expect([money(1_234_567), money(5_000), money(15_000), money(25_000), money(0)]).toEqual(['1.23', '0.00', '0.02', '0.02', '0.00'])
    t.rt.now = () => new Date('2026-12-05T05:00:00Z')
    expect(t.run(() => period('2026-12-01', '2026-12-05'))).toEqual(['2026-12-01', '2026-12-05'])
    expect(() => t.run(() => period(null, '2026-12-05'))).toThrow()
    expect(() => t.run(() => period('2026-12-01', '2026-12-06'))).toThrow()
    const conn = (await t.db.query('SELECT * FROM crm_domain_googleadsconnection')).rows[0]
    await t.run(() => mirror(conn, [{ customer_id: '7777777777', name: 'New', currency: 'PHP', timezone: 'Asia/Manila', manager: false, status: 'ENABLED' }, { customer_id: 'x' }]))
    const rows = (await t.db.query('SELECT customer_id, name, currency, available FROM crm_domain_googleadsaccount ORDER BY customer_id')).rows
    expect(rows).toEqual([{ customer_id: '2222222222', name: 'GG 1', currency: 'USD', available: false }, { customer_id: '7777777777', name: 'New', currency: 'PHP', available: true }])
  })

  it('trace lists the read campaigns of a cell', async () => {
    t.rt.now = () => new Date('2026-12-05T05:10:00Z')
    answer = () => ({ status: 200, body: { revision: REV, operations: 1, data: [
      { campaign_id: '1', name: 'GG1 - VIT - X', status: 'ENABLED', date: '2026-12-05', cost_micros: '2000000' },
      { campaign_id: '2', name: 'GG1 - VIT - Y', status: 'ENABLED', date: '2026-12-05', cost_micros: '0' },
    ] } })
    await t.run(() => tick())
    const gg = randomUUID()
    const refs = [{ uuid: gg, code: 'GG1', name: 'Ads GG', team_uuid: team }]
    const ctx = { role: 'ceo', employees: refs, performance_employees: refs, former_employees: [] }
    const out = await t.run(() => trace(ctx, team, gg, '2026-12-05', refs))
    expect(Object.keys(out)).toEqual(['can_refresh', 'refresh_unavailable_reason', 'source', 'source_status', 'date', 'employee_uuid', 'calculation', 'rows', 'count', 'page', 'issues', 'currencies'])
    expect(out.source_status).toMatchObject({ scope: 'team_google_accounts', expected: 1, published: 1 })
    expect(out.rows.map((r: any) => [r.campaign_id, r.spend, r.rate, r.amount])).toEqual([['1', '2', '26250', '52500']])
    expect(out.calculation).toMatchObject({ ad_cost: '52500', cost_complete: true })
    expect(out.currencies).toEqual(['USD'])
  })
})

describe('erp_ads_codes', () => {
  it('wanted is null until ERP sends ads_code; sync adds, moves and removes ERP rows with audit', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), a = randomUUID(), b = randomUUID(), leader = randomUUID()
    expect(wanted({ employees: [{ uuid: a, team_uuid: team }] })).toBeNull()
    const [teams, codes] = wanted({ employees: [{ uuid: a, team_uuid: team, ads_code: ' bh anh ' }, { uuid: b, team_uuid: team, ads_code: null }] })!
    expect([...teams]).toEqual([team])
    expect([...codes.values()]).toEqual([a])
    expect(ERP_SOURCE).toBe('ad45fead-bbcd-5132-a0ba-0da2f85d7613')
    // A Leader's CRM row for the same code (another person) is moved to the ERP person.
    await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, 'BHANH', $3, $4, now())`, [randomUUID(), team, b, leader])
    await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, 'KEEP', $3, $4, now())`, [randomUUID(), team, b, leader])
    const ctx = { employees: [{ uuid: a, team_uuid: team, ads_code: 'bhanh' }, { uuid: b, team_uuid: team, ads_code: 'TU' }] }
    vi.doMock('./ads_code_fix.js', () => ({ release_code: async () => 0 }))
    expect(await t.run(() => sync(ctx))).toBe(2)
    expect(await t.run(() => sync(ctx))).toBe(0) // same context digest: skipped
    const rows = (await t.db.query('SELECT code, employee_uuid, created_by FROM crm_domain_adscodealias ORDER BY code')).rows
    expect(rows).toEqual([
      { code: 'BHANH', employee_uuid: a, created_by: ERP_SOURCE }, { code: 'KEEP', employee_uuid: b, created_by: leader },
      { code: 'TU', employee_uuid: b, created_by: ERP_SOURCE }])
    const gone = { employees: [{ uuid: a, team_uuid: team, ads_code: '' }, { uuid: b, team_uuid: team, ads_code: 'TU' }] }
    expect(await t.run(() => sync(gone))).toBe(1)
    expect((await t.db.query('SELECT action FROM crm_domain_audit ORDER BY created_at, action')).rows.map((r: any) => r.action).sort())
      .toEqual(['ads_code_erp_added', 'ads_code_erp_removed', 'ads_code_erp_set'])
    vi.doUnmock('./ads_code_fix.js')
  })

  it('a former employee of another Team does not make that Team "fully listed" (CEO context, draft 07/12)', () => {
    const a = randomUUID(), b = randomUUID(), gone = randomUUID(), other = randomUUID(), team = randomUUID()
    const [teams, codes] = wanted({
      employees: [{ uuid: a, team_uuid: team, ads_code: 'TU' }],
      performance_employees: [{ uuid: a, team_uuid: team, ads_code: 'TU' }],
      former_employees: [{ uuid: b, team_uuid: team, ads_code: 'OLD' }, { uuid: gone, team_uuid: other, ads_code: 'LEFT' }],
    })!
    expect([...teams]).toEqual([team])
    expect([...codes.values()].sort()).toEqual([a, b].sort()) // the Team's own former person keeps the code
  })
})
