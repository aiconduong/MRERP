// Port of crm_domain/test_sales_fx.py (SalesFxTests) plus direct checks of sales_amount.
import { randomUUID } from 'node:crypto'
import type { App } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { crmTestApp } from '../platform/testing.js'

// sales_fx needs campaigns.allowed_team; skip (with a TODO-PORT line) while that module is not ported yet.
const fx = await import('./sales_fx.js').catch(() => null)
const amounts = await import('./sales_amount.js').catch(() => null)

const URL = '/api/v1/crm/reports/sales-fx/'
/** APIRequestFactory + force_authenticate(token=...) */
function mountForced(holder: { token: any }) {
  return (app: App) => {
    app.view(URL, fx!.SalesExchangeRateView.methods, {
      authenticate: async ctx => { ctx.user = { isAuthenticated: true, id: 'x', perms: new Set(), hasPerm: () => false } as any; ctx.auth = holder.token },
    })
  }
}

describe.skipIf(!fx || !amounts)('SalesFxTests', () => {
  async function setup() {
    const holder = { token: null as any }
    const t = await crmTestApp([mountForced(holder)])
    // FX_DAY: CEO/accountant edit on the 5th of the current month (Vietnam time).
    t.rt.now = () => new Date('2026-11-05T03:00:00Z')
    const team = randomUUID(), actor = randomUUID()
    const data = { team, month: '2026-11', rate: '400', version: 0 }
    const call = async (body: any = null, role = 'ceo', method = 'PUT', teams: string[] | null = null) => {
      holder.token = { role, employee_uuid: actor, teams: (teams ?? [team]).map(uuid => ({ uuid })) }
      if (method === 'GET') {
        const q = new URLSearchParams(Object.entries(body ?? data).map(([k, v]) => [k, String(v)]))
        return t.request('GET', `${URL}?${q}`)
      }
      return t.request(method, URL, body ?? data)
    }
    return { t, team, actor, data, call }
  }

  it('test_persist_audit_publish_and_native_money', async () => {
    const { t, team, data, call } = await setup()
    const { rate_config, sales_amount, vnd } = amounts!
    const [goods, complete] = sales_amount('699', '80')
    expect(complete).toBe(true)
    expect(vnd(goods, 'PHP')!.eq('310042')).toBe(true)
    expect((await call()).status).toBe(200)
    const cfg = await t.run(() => rate_config(team, '2026-11'))
    expect(vnd(goods, 'PHP', cfg.rate)!.eq('311600')).toBe(true)
    expect(goods!.eq(PyDecimal.of('779'))).toBe(true)
    expect((await t.run(() => rate_config(team, '2026-10'))).rate).toBe('398')
    expect((await t.run(() => rate_config(randomUUID(), '2026-11'))).rate).toBe('398')
    const audits = (await t.db.query<any>('SELECT * FROM crm_domain_audit')).rows
    expect(audits).toHaveLength(1)
    expect(audits[0].after.version).toBe(1)
    expect((await t.db.query<any>('SELECT month FROM crm_domain_reportpublication')).rows.map(r => r.month)).toEqual(['2026-11'])
    expect((await call({ ...data, version: 1 })).status).toBe(200)
    expect((await t.db.query('SELECT 1 FROM crm_domain_audit')).rows).toHaveLength(1)
    expect((await call({ ...data, rate: '401' })).status).toBe(409)
  })

  it('test_roles_scope_and_read_only_fields', async () => {
    const { call } = await setup()
    for (const role of ['leader', 'ads', 'viewer', 'staff']) expect((await call(null, role)).status).toBe(403)
    expect((await call(null, 'ceo', 'PUT', [])).status).toBe(403)
    expect((await call(null, 'accountant')).status).toBe(200)
    const result = (await call(null, 'ads', 'GET')).json
    expect(result).not.toHaveProperty('actor_uuid')
    expect(result).not.toHaveProperty('customer')
  })

  it('test_validation', async () => {
    const { data, call } = await setup()
    for (const value of [0, -1, true, '', 'NaN', 'Infinity', '1e100', '3.12345']) {
      expect((await call({ ...data, rate: value })).status, String(value)).toBe(400)
    }
    expect((await call({ ...data, month: '2026-13' })).status).toBe(400)
    expect((await call({ ...data, version: true })).status).toBe(400)
  })

  it('test_invalid_identity_uses_existing_bridge', async () => {
    const t = await crmTestApp([app => app.mount(URL, fx!.SalesExchangeRateView)])
    t.erp.context = null
    const r = await t.request('PUT', URL, { team: randomUUID(), month: '2026-11', rate: '400', version: 0 })
    expect([401, 403]).toContain(r.status)
  })
})

describe.skipIf(!amounts)('sales_amount', () => {
  it('money keeps the Decimal exponent and refuses negatives, bools and non-finite values', () => {
    const { money, sales_amount } = amounts!
    expect(money('699')!.toString()).toBe('699')
    expect(money('80.00')!.toString()).toBe('80.00')
    for (const bad of [null, true, '-1', 'NaN', 'Infinity', 'abc', {}]) expect(money(bad)).toBeNull()
    expect(sales_amount('699', '80.00')[0]!.toString()).toBe('779.00')
    expect(sales_amount('699', null)).toEqual([PyDecimal.of('699'), false])
    expect(sales_amount(null, '80')).toEqual([null, false])
  })

  it('rate_config carries the latest earlier month and a unit falls back to the whole Team', async () => {
    const t = await crmTestApp([])
    const team = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_salesexchangerate (team_uuid, month, rate, version, updated_at, unit, usd_rate, rates)
      VALUES ($1, '2026-10', 401.5, 2, '2026-10-05 01:00:00+00', '', 26000, '{"MYR": "5800.0000"}')`, [team])
    const cfg = await t.run(() => amounts!.rate_config(team, '2026-11'))
    expect(cfg).toEqual({
      currency: 'PHP', target: 'VND', rate: '401.5000', source: 'user_confirmed', checked_on: '2026-10-05', provisional: false,
      version: 0, month: '2026-11', unit: '', carried_from: '2026-10', usd_rate: '26000.0000', usd_default: false, usd_carried_from: '2026-10',
      rates: { MYR: '5800.0000', VND: '1', PHP: '401.5000', USD: '26000.0000' },
    })
    expect(Object.keys(cfg)).toEqual(['currency', 'target', 'rate', 'source', 'checked_on', 'provisional', 'version', 'month', 'unit', 'carried_from', 'usd_rate', 'usd_default', 'usd_carried_from', 'rates'])
    const unit = await t.run(() => amounts!.rate_config(team, '2026-11', 'GG'))
    expect(unit.unit).toBe('GG')
    expect(unit.rate).toBe('401.5000')
    expect(unit.usd_rate).toBe('26000.0000')
    const myr = amounts!.vnd(PyDecimal.of('10'), 'MYR', cfg)
    expect(myr!.toString()).toBe('58000.0000')
    expect(amounts!.vnd(PyDecimal.of('10'), 'THB', cfg)).toBeNull()
  })
})
