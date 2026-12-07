// Port of test_history_access.py.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiError, runWith } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { CRMHistoryPermission, validate, visible, window } from './history_access.js'
import { create } from './models.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const HAS_URLS = has('./urls.ts')
const at = <T>(iso: string, fn: () => T): T => runWith({ db: null as any, now: () => new Date(iso) }, fn)
const raises = (fn: () => unknown, status: number) => {
  try { fn() } catch (e) { expect(e).toBeInstanceOf(ApiError); expect((e as ApiError).status).toBe(status); return }
  throw new Error('did not raise')
}

/** crm_domain.tests.context */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe('CalendarTests', () => {
  it('test_calendar_rollover_leap_and_vietnam_boundary', () => {
    const cases = [['2026-11-14T00:00:00+00:00', '2026-09-01', '2026-11-30'],
      ['2026-12-31T17:00:00+00:00', '2026-11-01', '2027-01-31'],
      ['2028-02-01T00:00:00+00:00', '2027-12-01', '2028-02-29'],
      ['2026-11-30T16:59:59+00:00', '2026-09-01', '2026-11-30']]
    for (const [now, start, end] of cases) {
      at(now, () => {
        expect([window({ role: 'leader' }).min, window({ role: 'leader' }).max]).toEqual([start, end])
        validate({ role: 'ads' }, { from: start, to: end })
        raises(() => validate({ role: 'leader' }, { month: '2020-01' }), 403)
      })
    }
  })

  it('test_exemptions_do_not_require_team_name', () => {
    at('2026-11-14T00:00:00Z', () => {
      for (const ctx of [{ role: 'ceo' }, { role: 'accountant', company_scope: false }, { role: 'leader', company_scope: true }, { role: 'viewer', company_scope: true }]) {
        expect(window(ctx).min).toBeNull()
      }
      expect(window({ role: 'leader', display_name: 'Backoffice' }).min).not.toBeNull()
    })
  })

  // Not in the Python suite: the SQL form of visible() and invalid dates.
  it('visible() is a date range condition and bad dates are 400', () => {
    at('2026-11-14T00:00:00Z', () => {
      expect(visible(null, { role: 'ceo' })).toBe('TRUE')
      expect(visible(null, { role: 'leader' }, 'o.date')).toBe("(o.date BETWEEN '2026-09-01'::date AND '2026-11-30'::date)")
      raises(() => validate({ role: 'leader' }, { from: '2026-13-01' }), 400)
    })
  })
})

describe('HistoryApiTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let rows: any[]
  beforeEach(async () => {
    const register = HAS_URLS ? [(await import('./urls.js' as string)).register] : []
    t = await crmTestApp(register)
    t.rt.now = () => new Date('2026-11-14T00:00:00Z')
    ctx = context('leader'); Object.assign(ctx, { scope_version: 2, team_read_access: true, can_read_contacts: true })
    t.erp.context = ctx
    rows = []
    await t.run(async () => {
      for (const day of ['2026-08-31', '2026-09-01', '2026-11-30', '2026-12-01']) {
        rows.push(await create('Order', { code: day, date: day, team_uuid: ctx.team_uuid, employee_uuid: ctx.employee_uuid, customer_name: 'Synthetic customer', customer_phone: '0900000000', value: '100' }))
      }
    })
  })

  it.skipIf(!HAS_URLS)('test_list_detail_export_and_badges_are_scoped_without_dates', async () => {
    for (const role of ['leader', 'ads', 'viewer']) {
      ctx.role = role
      const response = await t.request('GET', '/api/v1/crm/orders/')
      expect(response.status).toBe(200)
      expect(response.json.count).toBe(2)
      expect((await t.request('GET', `/api/v1/crm/orders/${rows[0].uuid}/`)).status).toBe(404)
      expect((await t.request('GET', `/api/v1/crm/orders/${rows[1].uuid}/`)).status).toBe(200)
      for (const path of ['orders/', 'reports/', 'reports/products/', 'reports/products/sources/', 'reports/revenue-trace/', 'cpqc/trace/', 'campaigns/report/', 'campaigns/cost-details/', 'exports/orders/']) {
        expect((await t.request('GET', `/api/v1/crm/${path}?from=2026-08-01&to=2026-08-31`)).status, path).toBe(403)
      }
    }
  })

  it.skipIf(!HAS_URLS)('test_privileged_history_keeps_team_scope', async () => {
    const outside = await t.run(() => create('Order', { code: 'outside', date: '2026-08-01', team_uuid: randomUUID(), value: '100' }))
    for (const [role, company] of [['ceo', true], ['leader', true], ['accountant', false], ['viewer', true]] as const) {
      Object.assign(ctx, { role, company_scope: company })
      expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(4)
      expect((await t.request('GET', `/api/v1/crm/orders/${outside.uuid}/`)).status).toBe(404)
    }
    Object.assign(ctx, { role: 'leader', company_scope: false, teams: [] })
    expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
  })

  it.skipIf(!HAS_URLS)('test_context_and_reading_do_not_change_source', async () => {
    const before = (await t.db.query('SELECT * FROM crm_domain_order ORDER BY uuid')).rows
    const response = await t.request('GET', '/api/v1/crm/context/')
    expect(response.json.history_window.min).toBe('2026-09-01')
    await t.request('GET', '/api/v1/crm/orders/')
    expect((await t.db.query('SELECT * FROM crm_domain_order ORDER BY uuid')).rows).toEqual(before)
  })

  it.skipIf(!HAS_URLS || !has('./webcake_review_groups.ts'))('test_review_business_date_sort_before_pagination', async () => {
    const { group_key } = await import('./webcake_review_groups.js' as string)
    for (let i = 0; i < 22; i++) {
      const row = await t.run(() => create('WebcakeWebhookInbox', { organization_id: 'qa', page_id: randomUUID(), display_id: String(i), payload_hash: String(i),
        config_hash: 'qa', last_received_at: new Date('2026-11-01T00:00:00Z'), payload: { inserted_at: `2026-11-${String(i + 1).padStart(2, '0')}T08:00:00+07:00` }, team_uuid: ctx.team_uuid,
        employee_uuid: ctx.employee_uuid, source_day: `2026-11-${String(i + 1).padStart(2, '0')}`, state: 'pending', reason: 'ads_mismatch',
        attribution: { flags: ['ads_mismatch'] } }))
      expect(await t.run(() => group_key(row))).toBeTruthy()
    }
    const first = await t.request('GET', '/api/v1/crm/webcake/review/groups/')
    expect(first.status).toBe(200)
    expect(first.json.results.map((r: any) => r.date)).toEqual(Array.from({ length: 20 }, (_, k) => `2026-11-${String(22 - k).padStart(2, '0')}`))
    expect(first.json.day_totals['2026-11-22']).toEqual({ groups: 1, orders: 1 })
    const second = await t.request('GET', '/api/v1/crm/webcake/review/groups/?page=2')
    expect(second.json.results.map((r: any) => r.date)).toEqual(['2026-11-02', '2026-11-01'])
  })

  it('test_performance_uuid_cannot_bypass_month_window', async () => {
    const row = await t.run(() => create('PerformanceSummary', { code: 'historical-qa', date: '2026-08-01', employee_code: 'QA', team_uuid: ctx.team_uuid, employee_uuid: ctx.employee_uuid }))
    if (HAS_URLS) expect((await t.request('GET', `/api/v1/crm/performance/${row.uuid}/`)).status).toBe(404)
    // The permission itself (what the view relies on).
    const request: any = { auth: ctx, method: 'GET', path: `/api/v1/crm/performance/${row.uuid}/`, query: {}, params: { uuid: row.uuid } }
    await expect(t.run(() => CRMHistoryPermission(request))).rejects.toMatchObject({ status: 404 })
    request.auth = { ...ctx, role: 'ceo' }
    await expect(t.run(() => CRMHistoryPermission(request))).resolves.toBeUndefined()
  })
})
