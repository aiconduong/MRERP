// ADR-0149: the Shopee table of the cost report (rows from shopee_days, converted at the Team's month rate).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const { ShopeeReportView } = await import('./shopee_report_view.js')
const { rate_config } = await import('./sales_amount.js')

describe('Shopee report view', () => {
  let t: CrmTestApp, team: string, leader: string, thai: string, ads2: string, ctx: Record<string, any>
  let php: string, myr: string, free: string

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => app.mount('/api/v1/crm/shopee/report/', ShopeeReportView)])
    team = randomUUID(); leader = randomUUID(); thai = randomUUID(); ads2 = randomUUID()
    const teams = [{ uuid: team, code: 'SAN', name: 'Sàn' }]
    const employees = [
      { uuid: thai, code: 'MRE100', ads_code: 'THAI', name: 'Phan Anh Thái', team_uuid: team },
      { uuid: ads2, code: 'MRE101', ads_code: 'HAI', name: 'Ads Hai', team_uuid: team },
    ]
    ctx = { role: 'leader', employee_uuid: leader, team_uuid: team, teams, write_teams: teams, employees, performance_employees: employees }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    const connection = randomUUID()
    php = randomUUID(); myr = randomUUID(); free = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_shopeeconnection (uuid, team_uuid, source_id, source_revision, partner_id, environment, version, updated_at)
      VALUES ($1, $2, 'steam-0000000000bb', $3, '1', 'live', 1, now())`, [connection, team, 'a'.repeat(64)])
    for (const [uuid, id] of [[php, 1], [myr, 2], [free, 3]] as const) {
      await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, available) VALUES ($1, $2, $3, 'S', 'PH', 'ok', true)`, [uuid, connection, id])
    }
    await t.db.query(`INSERT INTO crm_domain_shopeeshopowner (uuid, shop_id, employee_uuid, valid_from, created_by, created_at) VALUES
      ($1, $2, $3, '2026-12-01', $6, now()), ($4, $5, $7, '2026-12-01', $6, now())`, [randomUUID(), php, thai, randomUUID(), myr, leader, ads2])
    const cost = (shop: string, currency: string, expense: string) => t.db.query(`INSERT INTO crm_domain_shopeecostday (shop_id, date, currency, expense, read_at)
      VALUES ($1, '2026-12-02', $2, $3, now())`, [shop, currency, expense])
    const order = (shop: string, sn: string, currency: string, status: string, total: string) => t.db.query(`INSERT INTO crm_domain_shopeeorder
      (shop_id, order_sn, create_time, order_date, order_status, total_amount, currency, read_at) VALUES ($1, $2, now(), '2026-12-02', $3, $4, $5, now())`, [shop, sn, status, total, currency])
    await cost(php, 'PHP', '100'); await order(php, 'P1', 'PHP', 'COMPLETED', '200'); await order(php, 'P2', 'PHP', 'CANCELLED', '999')
    await cost(myr, 'MYR', '10'); await order(myr, 'M1', 'MYR', 'COMPLETED', '30')
    await cost(free, 'PHP', '50')
  })

  it('a Leader sees every holder and "Chưa nhận diện"; a currency without a month rate is an issue', async () => {
    const rate = (await t.run(() => rate_config(team, '2026-12'))).rates.PHP as string
    const r = await t.request('GET', `/api/v1/crm/shopee/report/?team=${team}&from=2026-12-01&to=2026-12-03`)
    expect(r.status).toBe(200)
    expect(r.json.people.map((p: any) => [p.employee_uuid, p.name])).toEqual([[ads2, 'Ads Hai'], [thai, 'Phan Anh Thái'], [null, 'Chưa nhận diện']])
    const byPerson = Object.fromEntries(r.json.daily.map((d: any) => [d.employee_uuid ?? 'none', d]))
    const vnd = (n: number) => String(Math.round(n * Number(rate)))
    expect(byPerson[thai]).toMatchObject({ date: '2026-12-02', ad_cost: vnd(100), count: 1, complete: true, cpqc: vnd(100) })
    expect(Number(byPerson[thai].value)).toBe(Math.round(200 * Number(rate)) * 0.9)
    expect(byPerson.none).toMatchObject({ ad_cost: vnd(50), count: 0, cpqc: null, complete: true })
    expect(byPerson[ads2]).toMatchObject({ ad_cost: null, value: null, cpqc: null, count: 1, complete: false })
    expect(r.json.issues).toEqual(['Chưa có tỷ giá MYR của tháng 2026-12; chi phí và doanh số Shopee bằng MYR chưa được tính.'])
  })

  it('an Ads person sees only their own row; out-of-scope Team is refused', async () => {
    ctx.role = 'ads'; ctx.employee_uuid = thai
    const r = await t.request('GET', `/api/v1/crm/shopee/report/?team=${team}&from=2026-12-01&to=2026-12-03`)
    expect(r.status).toBe(200)
    expect(r.json.people.map((p: any) => p.employee_uuid)).toEqual([thai])
    expect(r.json.daily.map((d: any) => d.employee_uuid)).toEqual([thai])
    expect((await t.request('GET', `/api/v1/crm/shopee/report/?team=${randomUUID()}&from=2026-12-01&to=2026-12-03`)).status).toBe(403)
  })
})
