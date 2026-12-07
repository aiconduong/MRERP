// Not in the Python suite (test_combo_pricing.py drives these through company_orders + the order list): the price
// endpoints and sales_summary on rows seeded directly, so combo_pricing.ts is checked before those modules load.
import { randomUUID } from 'node:crypto'
import type { App } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { type CrmTestApp, context, crmTestApp } from '../platform/testing.js'
import { CompanyOrderPriceView, OrderPriceView, PreviewPriceView, sales_summary } from './combo_pricing.js'

const co: any = await import('./company_orders.js').catch(() => null)

async function setup() {
  const mount = (app: App) => {
    app.mount('/api/v1/crm/company-orders/<uuid:uuid>/price/', CompanyOrderPriceView)
    app.mount('/api/v1/crm/orders/<uuid:uuid>/price/', OrderPriceView)
    app.mount('/api/v1/crm/imports/<uuid:uuid>/rows/<int:row_number>/price/', PreviewPriceView)
  }
  const t = await crmTestApp([mount])
  t.rt.now = () => new Date('2026-11-10T03:00:00.123Z')
  const team = randomUUID(), employee = randomUUID()
  t.erp.context = context({ employee_uuid: employee, team_uuid: team, teams: [{ uuid: team, name: 'T' }] })
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  return { t, team, employee }
}

async function order(t: CrmTestApp, o: { team: string; employee: string | null; date: string; name?: string; products?: string[] }) {
  const uuid = randomUUID()
  await t.db.query(`INSERT INTO crm_domain_order (uuid, code, team_uuid, team_name, employee_uuid, employee_name, date, version, updated_at, source,
    customer_name, customer_phone, customer_address, processing, delivery, payment, waybill, carrier) VALUES ($1::uuid, $1::text, $2, 'Team', $3, $4, $5, 1, now(), 'x', '', '', '', '', '', '', '', '')`,
  [uuid, o.team, o.employee, o.name ?? '', o.date])
  for (const [i, p] of (o.products ?? []).entries()) await t.db.query('INSERT INTO crm_domain_orderline (code, product, order_id) VALUES ($1, $2, $3)', ['L' + i, p, uuid])
  return uuid
}

async function source(t: CrmTestApp, o: { team: string; employee: string; order?: string | null; state: string; pricing: any }) {
  const uuid = randomUUID(), batch = randomUUID()
  await t.db.query(`INSERT INTO crm_domain_importbatch (uuid, kind, actor_uuid, filename, storage_key, sha256, created_at, expires_at, rows, errors, baseline, team_uuids, version, result)
    VALUES ($1, 'company_orders', $2, 'f.xlsx', 'k', 's', now(), now(), '[]', '[]', '{}', '[]', 1, '{}')`, [batch, o.employee])
  await t.db.query(`INSERT INTO crm_domain_companyordersource (uuid, fingerprint, duplicate_key, row_number, team_uuid, employee_uuid, date, "row", state, version, reason, batch_id, order_id, pricing)
    VALUES ($1::uuid, $1::text, 'd', 1, $2, $3, '2026-10-01', '{}', $4, 1, '', $5, $6, $7)`, [uuid, o.team, o.employee, o.state, batch, o.order ?? null, JSON.stringify(o.pricing)])
  return uuid
}

describe('combo_pricing views', () => {
  it('company source price: 200, then 409, audit and Python isoformat', async () => {
    const { t, team, employee } = await setup()
    const s = await source(t, { team, employee, state: 'pending', pricing: { amount: '1299.00', currency: 'PHP', shipping: null, source: 'package_v1' } })
    const url = `/api/v1/crm/company-orders/${s}/price/`
    const body = { version: 1, amount: '799', currency: 'PHP', shipping: '80', reason: 'Xác nhận hàng chờ' }
    const r = await t.request('POST', url, body)
    expect(r.status).toBe(200)
    expect(r.text).toBe(JSON.stringify({ pricing: { amount: '799.00', currency: 'PHP', shipping: '80.00', source: 'manual', confirmed_by: employee, confirmed_at: '2026-11-10T03:00:00.123000+00:00' }, version: 2 }))
    expect((await t.request('POST', url, body)).status).toBe(409)
    const audit = (await t.db.query<any>('SELECT * FROM crm_domain_audit')).rows
    expect(audit.length).toBe(1)
    expect([audit[0].kind, audit[0].object_uuid, audit[0].before.amount, audit[0].reason]).toEqual(['company_orders', s, '1299.00', 'Xác nhận hàng chờ'])
  })

  it('permissions, scope and validation', async () => {
    const { t, team, employee } = await setup()
    const o = await order(t, { team, employee, date: '2026-10-01' })
    await source(t, { team, employee, order: o, state: 'accepted', pricing: {} })
    const url = `/api/v1/crm/orders/${o}/price/`
    const body = { version: 1, amount: '50', currency: 'PHP', shipping: null, reason: 'Sửa giá' }
    t.erp.context.role = 'ads'
    expect((await t.request('POST', url, body)).status).toBe(403)
    t.erp.context.role = 'leader'; t.erp.context.teams = []
    expect((await t.request('POST', url, body)).status).toBe(404)
    t.erp.context.role = 'ceo'
    const bad = await t.request('POST', url, { version: 0, amount: '-1', currency: 'XYZ', reason: ' ' })
    expect(bad.status).toBe(400)
    expect(Object.keys(bad.json)).toEqual(['detail'])
    expect((await t.request('POST', `/api/v1/crm/company-orders/${o}/price/`, body)).status).toBe(404)
  })

  it('preview row price: conflict, closed batch and unknown row', async () => {
    const { t, employee, team } = await setup()
    const batch = randomUUID()
    const rows = [{ row_number: 1, state: 'ready', package: 'Combo = 1299 PHP' }, { row_number: 2, state: 'excluded', package: '' }]
    await t.db.query(`INSERT INTO crm_domain_importbatch (uuid, kind, actor_uuid, filename, storage_key, sha256, created_at, expires_at, rows, errors, baseline, team_uuids, version, result)
      VALUES ($1, 'company_orders', $2, 'f.xlsx', 'k', 's', now(), $3, $4, '[]', '{}', $5, 1, '{}')`, [batch, employee, new Date('2026-11-11T00:00:00Z'), JSON.stringify(rows), JSON.stringify([team])])
    const body = { version: 1, amount: '799', currency: 'PHP', shipping: '80', reason: 'Giá xác nhận' }
    expect((await t.request('POST', `/api/v1/crm/imports/${batch}/rows/1/price/`, { ...body, version: 2 })).status).toBe(409)
    const row2 = await t.request('POST', `/api/v1/crm/imports/${batch}/rows/2/price/`, body)
    expect([row2.status, row2.json]).toEqual([400, { detail: 'Dòng không thể sửa giá.' }])
    if (co) {
      const ok = await t.request('POST', `/api/v1/crm/imports/${batch}/rows/1/price/`, body)
      expect(ok.status).toBe(200)
      expect(ok.json.rows[0].pricing.amount).toBe('799.00')
      const audit = (await t.db.query<any>('SELECT before, after FROM crm_domain_audit')).rows[0]
      expect(audit.before).toEqual({ row_number: 1, amount: '1299.00', currency: 'PHP', shipping: null, source: 'package_v1' })
    }
    t.rt.now = () => new Date('2026-11-12T00:00:00Z')
    const expired = await t.request('POST', `/api/v1/crm/imports/${batch}/rows/1/price/`, { ...body, version: co ? 2 : 1 })
    expect([expired.status, expired.json]).toEqual([400, { detail: 'Đợt nhập đã xác nhận hoặc hết hạn.' }])
  })
})

describe('sales_summary', () => {
  it('one order once, currency totals, employee_day newest first', async () => {
    const { t, team, employee } = await setup()
    const a = await order(t, { team, employee, date: '2026-10-01', name: 'A', products: ['Sách B', 'Sách A'] })
    const b = await order(t, { team, employee, date: '2026-10-01', name: 'A', products: ['Sách A'] })
    const c = await order(t, { team, employee: null, date: '2026-10-02' })
    await source(t, { team, employee, order: a, state: 'accepted', pricing: { amount: '799.00', currency: 'PHP', shipping: '80.00' } })
    await source(t, { team, employee, order: b, state: 'accepted', pricing: { amount: '1299.00', currency: 'PHP', shipping: null } })
    await source(t, { team, employee, order: c, state: 'accepted', pricing: { amount: '10.00', currency: 'USD', shipping: '0.00' } })
    const out = await t.run(() => sales_summary({ sql: 'SELECT uuid FROM crm_domain_order WHERE team_uuid = $1', params: [team] }))
    expect(out.total).toEqual([{ key: 'all', name: 'Tất cả', count: 3, priced_count: 2, currencies: { PHP: '2178.00', USD: '10.00' } }])
    expect(out.employee_day.map((g: any) => [g.key, g.date, g.employee_uuid, g.count])).toEqual([
      ['2026-10-02:None', '2026-10-02', null, 1], [`2026-10-01:${employee}`, '2026-10-01', employee, 2]])
    expect(Object.keys(out.employee_day[0])).toEqual(['key', 'name', 'count', 'priced_count', 'currencies', 'date', 'employee_uuid'])
    expect(out.employee_day[0].name).toBe('Chưa phân công')
    expect(out.product.map((g: any) => [g.key, g.name])).toEqual(expect.arrayContaining([['Sách A / Sách B', 'Sách A / Sách B'], ['', 'Chưa có sản phẩm']]))
  })
})
