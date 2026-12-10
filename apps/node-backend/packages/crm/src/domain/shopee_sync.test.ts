// ADR-0149: scheduled Shopee reads and the per-holder day helper (fake shopee-reader through t.rt.fetch).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

const { slot_at, window, due_shops, tick, backfill, chunks, shopeeDate, amount } = await import('./shopee_sync.js')
const { shopee_days } = await import('./shopee_report.js')
const { handle } = await import('./management/commands/shopee_sync.js')

const REV = 'f'.repeat(64)
const SOURCE = 'steam-00000000000a'

describe('shopee_sync', () => {
  let t: CrmTestApp, team: string, connection: string, shop: string
  let calls: string[]
  let answer: (url: URL) => { status: number; body: unknown }

  beforeEach(async () => {
    t = await crmTestApp([])
    team = randomUUID(); connection = randomUUID(); shop = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_shopeeconnection (uuid, team_uuid, source_id, source_revision, partner_id, environment, version, updated_at)
      VALUES ($1, $2, $3, $4, '1', 'live', 1, now())`, [connection, team, SOURCE, REV])
    await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, available) VALUES ($1, $2, 880001, 'S1', 'PH', 'ok', true)`, [shop, connection])
    calls = []
    answer = u => ({ status: 200, body: u.pathname.endsWith('/costs') ? { shop_id: 880001, currency: 'PHP', data: [] } : { shop_id: 880001, data: [] } })
    t.rt.fetch = (async (url: any) => {
      calls.push(String(url))
      const a = answer(new URL(String(url)))
      return new Response(JSON.stringify(a.body), { status: a.status })
    }) as typeof fetch
  })

  const shopRow = async () => (await t.db.query('SELECT * FROM crm_domain_shopeeshop WHERE uuid = $1', [shop])).rows[0]

  it('helpers: chunks, Shopee dates and amounts', () => {
    expect(chunks('2026-12-01', '2026-12-31', 15)).toEqual([['2026-12-01', '2026-12-15'], ['2026-12-16', '2026-12-30'], ['2026-12-31', '2026-12-31']])
    expect(chunks('2026-12-01', '2026-12-31', 30)).toEqual([['2026-12-01', '2026-12-30'], ['2026-12-31', '2026-12-31']])
    expect([shopeeDate('05-12-2026'), shopeeDate('2026-12-05'), shopeeDate('31-02-2026'), shopeeDate(null)]).toEqual(['2026-12-05', '2026-12-05', null, null])
    expect([amount(12.5), amount('3'), amount(-1), amount('1e3'), amount(null)]).toEqual(['12.50000', '3.00000', null, null, null])
  })

  it('window starts at day 1 until covered (never before 01/12/2026), then today or the last three days', async () => {
    const row = await shopRow()
    const now = new Date('2026-12-05T13:00:00Z') // 20:00 VN: refresh slot
    expect(await t.run(() => window(row, now, slot_at(now)!))).toEqual(['2026-12-01', '2026-12-05'])
    await t.db.query(`INSERT INTO crm_domain_shopeesync (kind, slot, shop_id, date_from, date_to, state, error_code, rows, started_at, finished_at)
      VALUES ('backfill', NULL, $1, '2026-12-01', '2026-12-04', 'ok', '', 0, now(), now())`, [shop])
    expect(await t.run(() => window(row, now, slot_at(now)!))).toEqual(['2026-12-03', '2026-12-05'])
    const noon = new Date('2026-12-05T05:10:00Z')
    expect(await t.run(() => window(row, noon, slot_at(noon)!))).toEqual(['2026-12-05', '2026-12-05'])
    const nov = new Date('2026-11-20T05:10:00Z')
    expect(await t.run(() => window(row, nov, slot_at(nov)!))).toEqual(['2026-12-01', '2026-11-20']) // empty: tick skips it
  })

  it('tick reads costs and orders once per slot, upserts and never keeps buyer data', async () => {
    t.rt.now = () => new Date('2026-12-05T05:10:00Z') // 12:10 VN -> slot 11:00
    answer = u => u.pathname.endsWith('/costs')
      ? { status: 200, body: { shop_id: 880001, currency: 'PHP', data: [
        { date: '05-12-2026', expense: 120.5, impression: 1000, clicks: 30, direct_order: 2, direct_gmv: 900 },
        { date: '30-11-2026', expense: 5, impression: 1, clicks: 1, direct_order: 0, direct_gmv: 0 }] } }
      : { status: 200, body: { shop_id: 880001, data: [
        { order_sn: '2612050001', create_time: 1796490000, update_time: 1796490100, order_status: 'READY_TO_SHIP', total_amount: 450, currency: 'PHP', buyer_username: 'x' },
        { order_sn: '2612050002', create_time: 1796490000, order_status: 'CANCELLED', total_amount: '300.25', currency: 'PHP' },
        { order_sn: 'bad sn', create_time: 1796490000, order_status: 'READY_TO_SHIP', total_amount: 1, currency: 'PHP' }] } }
    expect(await t.run(() => tick())).toBe(1)
    expect(calls).toEqual([
      `https://shopee-reader:8443/v1/${SOURCE}/costs?shop=880001&revision=${REV}&from=2026-12-01&to=2026-12-05`,
      `https://shopee-reader:8443/v1/${SOURCE}/orders?shop=880001&revision=${REV}&from=2026-12-01&to=2026-12-05`])
    expect(await t.run(() => tick())).toBe(0) // the slot is claimed
    expect(calls).toHaveLength(2)
    expect((await t.db.query('SELECT kind, date_from, date_to, state, rows FROM crm_domain_shopeesync')).rows)
      .toEqual([{ kind: 'schedule', date_from: '2026-12-01', date_to: '2026-12-05', state: 'ok', rows: 3 }])
    expect((await t.db.query('SELECT date, currency, expense, clicks, direct_order FROM crm_domain_shopeecostday')).rows)
      .toEqual([{ date: '2026-12-05', currency: 'PHP', expense: '120.50000', clicks: 30, direct_order: 2 }])
    const orders = (await t.db.query('SELECT * FROM crm_domain_shopeeorder ORDER BY order_sn')).rows
    expect(orders.map((o: any) => [o.order_sn, o.order_date, o.order_status, o.total_amount])).toEqual([
      ['2612050001', '2026-12-06', 'READY_TO_SHIP', '450.00000'], ['2612050002', '2026-12-06', 'CANCELLED', '300.25000']])
    expect(Object.keys(orders[0]).sort()).toEqual(['create_time', 'currency', 'id', 'order_date', 'order_sn', 'order_status', 'read_at', 'shop_id', 'total_amount', 'update_time'])
    // next slot: the status of an order changes, the cost of the day too (upsert, one row each)
    t.rt.now = () => new Date('2026-12-05T07:10:00Z')
    answer = u => u.pathname.endsWith('/costs')
      ? { status: 200, body: { currency: 'PHP', data: [{ date: '05-12-2026', expense: 130, impression: 1, clicks: 1, direct_order: 0, direct_gmv: 0 }] } }
      : { status: 200, body: { data: [{ order_sn: '2612050001', create_time: 1796490000, order_status: 'IN_CANCEL', total_amount: 450, currency: 'PHP' }] } }
    expect(await t.run(() => tick())).toBe(1)
    expect(calls[2]).toContain('from=2026-12-05&to=2026-12-05')
    expect((await t.db.query('SELECT expense FROM crm_domain_shopeecostday')).rows).toEqual([{ expense: '130.00000' }])
    expect((await t.db.query(`SELECT order_status FROM crm_domain_shopeeorder WHERE order_sn = '2612050001'`)).rows).toEqual([{ order_status: 'IN_CANCEL' }])
  })

  it('a refusal is recorded and keeps rows; reauthorize marks the shop and stops reading it', async () => {
    t.rt.now = () => new Date('2026-12-05T05:10:00Z')
    await t.db.query(`INSERT INTO crm_domain_shopeecostday (shop_id, date, currency, expense, read_at) VALUES ($1, '2026-12-04', 'PHP', 7, now())`, [shop])
    answer = () => ({ status: 429, body: { error: 'rate_limited' } })
    expect(await t.run(() => tick())).toBe(0)
    expect((await t.db.query('SELECT state, error_code FROM crm_domain_shopeesync')).rows).toEqual([{ state: 'error', error_code: 'rate_limited' }])
    expect((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_shopeecostday')).rows[0].n).toBe(1)
    t.rt.now = () => new Date('2026-12-05T07:10:00Z') // 14:10 VN -> slot 14:00
    answer = u => u.pathname.endsWith('/costs') ? { status: 200, body: { currency: 'PHP', data: [] } } : { status: 401, body: { error: 'reauthorize' } }
    expect(await t.run(() => tick())).toBe(0)
    expect((await shopRow()).state).toBe('reauthorize')
    expect(await t.run(() => due_shops(null))).toEqual([])
    expect((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_shopeecostday')).rows[0].n).toBe(1)
  })

  it('unavailable, keyless shops are not due; backfill and the command clamp to 01/12/2026 and split orders by 15 days', async () => {
    const other = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, available) VALUES ($1, $2, 880002, 'S2', 'PH', 'ok', false)`, [other, connection])
    expect((await t.run(() => due_shops(null))).map(s => s.shop_id)).toEqual([880001])
    t.rt.now = () => new Date('2026-12-20T05:10:00Z')
    expect(await t.run(() => backfill('2026-11-01'))).toEqual([1, 0])
    expect(calls.map(c => new URL(c).search.replace(/^.*from=/, 'from='))).toEqual([
      'from=2026-12-01&to=2026-12-20', 'from=2026-12-01&to=2026-12-15', 'from=2026-12-16&to=2026-12-20'])
    const lines: string[] = []
    await t.run(() => handle({ backfill: '2026-12-18', stdout: { write: (s: string) => lines.push(s.trim()) } as any }))
    expect(lines).toEqual(['shopee_backfill ok=1 failed=0'])
    await expect(t.run(() => handle({ backfill: '18/12/2026' }))).rejects.toThrow(/invalid fromisoformat/)
    await t.db.query(`UPDATE crm_domain_shopeeconnection SET source_revision = ''`)
    expect(await t.run(() => due_shops(null))).toEqual([])
  })

  it('shopee_days gives each shop-day to its holder of that day, without canceled orders', async () => {
    const a = randomUUID(), b = randomUUID(), s2 = randomUUID(), leader = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_shopeeshop (uuid, connection_id, shop_id, shop_name, region, state, available) VALUES ($1, $2, 880002, 'S2', 'PH', 'ok', true)`, [s2, connection])
    await t.db.query(`INSERT INTO crm_domain_shopeeshopowner (uuid, shop_id, employee_uuid, valid_from, created_by, created_at) VALUES
      ($1, $3, $4, '2026-12-01', $6, now()), ($2, $3, $5, '2026-12-03', $6, now())`, [randomUUID(), randomUUID(), shop, a, b, leader])
    for (const [s, day, expense] of [[shop, '2026-12-02', '10.10'], [shop, '2026-12-03', '20'], [s2, '2026-12-03', '5']] as const) {
      await t.db.query(`INSERT INTO crm_domain_shopeecostday (shop_id, date, currency, expense, read_at) VALUES ($1, $2, 'PHP', $3, now())`, [s, day, expense])
    }
    const order = (s: string, sn: string, day: string, status: string, total: string) => t.db.query(`INSERT INTO crm_domain_shopeeorder
      (shop_id, order_sn, create_time, order_date, order_status, total_amount, currency, read_at) VALUES ($1, $2, now(), $3, $4, $5, 'PHP', now())`, [s, sn, day, status, total])
    await order(shop, 'A1', '2026-12-02', 'COMPLETED', '100')
    await order(shop, 'A2', '2026-12-02', 'CANCELLED', '999')
    await order(shop, 'A3', '2026-12-03', 'SHIPPED', '50.5')
    await order(shop, 'A4', '2026-12-03', 'IN_CANCEL', '999')
    await order(s2, 'B1', '2026-12-03', 'UNPAID', '70')
    await order(shop, 'A5', '2026-12-09', 'COMPLETED', '1') // outside the period
    expect(await t.run(() => shopee_days(team, '2026-12-01', '2026-12-05'))).toEqual([
      { employee_uuid: a, date: '2026-12-02', currency: 'PHP', cost: '10.10', orders: 1, revenue: '100.00' },
      { employee_uuid: b, date: '2026-12-03', currency: 'PHP', cost: '20.00', orders: 1, revenue: '50.50' },
      { employee_uuid: null, date: '2026-12-03', currency: 'PHP', cost: '5.00', orders: 1, revenue: '70.00' },
    ])
    expect(await t.run(() => shopee_days(randomUUID(), '2026-12-01', '2026-12-05'))).toEqual([])
  })
})
