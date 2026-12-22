// ADR-0176: Shopee Ads cost and Shopee orders inside the main CPQC table (so the Team total and the ranking count them).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const patched = vi.hoisted(() => ({} as Record<string, ((...a: any[]) => any) | undefined>))
vi.mock('./sheet_metrics.js', async (orig) => {
  const real: any = await orig()
  return { ...real, report_sheet: (...a: any[]) => (patched.report_sheet ?? real.report_sheet)(...a) }
})
vi.mock('./webcake_reporting.js', async (orig) => {
  const real: any = await orig()
  return { ...real, apply_report_sales: async (r: any) => r }
})
vi.mock('./sheet_history.js', async (orig) => {
  const real: any = await orig()
  return { ...real, apply: async (r: any) => r }
})

const { _report_cpqc, UNRECOGNIZED } = await import('./cpqc.js')
const { rate_config } = await import('./sales_amount.js')
const D = (v: unknown) => PyDecimal.of(String(v))

describe('Shopee in the CPQC table', () => {
  let t: CrmTestApp, team: string, leader: string, thai: string, hai: string, ctx: Record<string, any>, rate: string
  const DAY = '2026-12-02'
  const query = () => ({ team, from: DAY, to: DAY })

  beforeEach(async () => {
    t = await crmTestApp([])
    team = randomUUID(); leader = randomUUID(); thai = randomUUID(); hai = randomUUID()
    const teams = [{ uuid: team, code: 'SAN', name: 'Sàn' }]
    const employees = [
      { uuid: thai, code: 'MRE100', name: 'Phan Anh Thái', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team },
      { uuid: hai, code: 'MRE101', name: 'Ads Hai', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team },
    ]
    ctx = { role: 'leader', employee_uuid: leader, team_uuid: team, teams, write_teams: teams, employees, performance_employees: employees }
    // The Sheet lists Thái only (1 order, 100đ that day); Hai is not on it.
    patched.report_sheet = async () => {
      const people = [{ key: `${team}/${thai}`, employee_uuid: thai, team_uuid: team, name: 'Phan Anh Thái', employee_code: 'MRE100' }]
      return { groups: { employee_uuid: people, employee_date: people.map(p => ({ ...p, date: DAY, count: 1, value: '100', ad_cost: null })) } }
    }
    const connection = randomUUID(), mine = randomUUID(), his = randomUUID(), free = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_shopeeconnection (uuid, team_uuid, source_id, source_revision, partner_id, environment, version, updated_at)
      VALUES ($1, $2, 'steam-0000000000bb', $3, '1', 'live', 1, now())`, [connection, team, 'a'.repeat(64)])
    for (const [uuid, id] of [[mine, 1], [his, 2], [free, 3]] as const) {
      await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, available) VALUES ($1, $2, $3, 'S', 'PH', 'ok', true)`, [uuid, connection, id])
    }
    await t.db.query(`INSERT INTO crm_domain_shopeeshopowner (uuid, shop_id, employee_uuid, valid_from, created_by, created_at) VALUES
      ($1, $2, $3, '2026-12-01', $6, now()), ($4, $5, $7, '2026-12-01', $6, now())`, [randomUUID(), mine, thai, randomUUID(), his, leader, hai])
    const cost = (shop: string, expense: string) => t.db.query(`INSERT INTO crm_domain_shopeecostday (shop_id, date, currency, expense, read_at)
      VALUES ($1, $2, 'PHP', $3, now())`, [shop, DAY, expense])
    const order = (shop: string, sn: string, status: string, total: string) => t.db.query(`INSERT INTO crm_domain_shopeeorder
      (shop_id, order_sn, create_time, order_date, order_status, total_amount, currency, read_at) VALUES ($1, $2, now(), $3, $4, $5, 'PHP', now())`, [shop, sn, DAY, status, total])
    await cost(mine, '100'); await order(mine, 'P1', 'COMPLETED', '200'); await order(mine, 'P2', 'CANCELLED', '999')
    await cost(his, '10'); await order(his, 'H1', 'READY_TO_SHIP', '30'); await order(his, 'H2', 'IN_CANCEL', '30')
    await cost(free, '50')
    rate = (await t.run(() => rate_config(team, '2026-12'))).rates.PHP as string
  })

  const vnd = (php: number) => D(php).mul(D(rate), 50).quantize('1', 'ROUND_HALF_UP', 50).toFixedPy()
  const cell = (r: any, id: string | null) => r.groups.employee_date.find((d: any) => d.employee_uuid === id && d.date === DAY)

  it('a Leader sees Shopee cost and orders added to each holder, "Chưa nhận diện" and the Team total', async () => {
    const r = await t.run(() => _report_cpqc(query(), ctx))
    expect(r.shopee_included).toBe(true)
    expect(cell(r, thai)).toMatchObject({ ad_cost: vnd(100), count: 2, value: D(100).add(D(vnd(200))).toFixedPy() })
    expect(cell(r, thai).shopee).toMatchObject({ ad_cost: vnd(100), count: 1, value: vnd(200), complete: true })
    // Hai is not on the Sheet: his row comes from his shop, with his ERP name.
    expect(r.groups.employee_uuid.find((p: any) => p.employee_uuid === hai)).toMatchObject({ name: 'Ads Hai', employee_code: 'MRE101' })
    expect(cell(r, hai)).toMatchObject({ ad_cost: vnd(10), count: 1, value: vnd(30) })
    const none = r.groups.employee_uuid.find((p: any) => p.employee_uuid === null)
    expect(none.name).toBe(UNRECOGNIZED)
    expect(cell(r, null)).toMatchObject({ ad_cost: vnd(50) })
    expect(r.metrics.count).toBe(3)
    expect(D(r.metrics.ad_cost).eq(D(vnd(100)).add(D(vnd(10))).add(D(vnd(50))))).toBe(true)
    expect(r.definitions).toContain('Cộng Shopee')
  })

  it('an Ads person gets only their own Shopee numbers', async () => {
    const own = { ...ctx, role: 'ads', employee_uuid: hai }
    patched.report_sheet = async () => ({ groups: { employee_uuid: [], employee_date: [] } })
    const r = await t.run(() => _report_cpqc(query(), own))
    expect(r.groups.employee_uuid.map((p: any) => p.employee_uuid)).toEqual([hai])
    expect(cell(r, hai)).toMatchObject({ ad_cost: vnd(10), count: 1 })
  })

  it('a month with no rate for the currency leaves the day incomplete instead of a fake 0', async () => {
    await t.db.query(`UPDATE crm_domain_shopeecostday SET currency = 'MYR'`)
    await t.db.query(`UPDATE crm_domain_shopeeorder SET currency = 'MYR'`)
    const r = await t.run(() => _report_cpqc(query(), ctx))
    expect(cell(r, thai)).toMatchObject({ ad_cost: null, count: 2, value: '100', cost_complete: false, sales_partial: true })
    expect(r.issues.some((i: string) => i.includes('MYR'))).toBe(true)
  })
})
