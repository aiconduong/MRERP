// Port of crm_domain/test_product_report.py (ProductReportTests, ProductWebcakeTests).
// ProductReportTests build on test_cpqc.CpqcTests (same fixture as cpqc.test.ts: the snapshot/sheet/preview/commit/
// publish/report steps over /api/v1/crm/reports/ + /api/v1/crm/reports/products/). ProductWebcakeTests build on
// test_webcake_reporting.ReportSalesTests (same setUp as webcake_reporting.test.ts: the Webcake pull is answered by
// t.rt.fetch, automation_context returns the test ctx).
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { deepcopy } from '../../../core/src/extra/crm-products-b-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const fx = vi.hoisted(() => ({ ctx: null as any }))
vi.mock('./automation_context.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, automation_context: async () => structuredClone(fx.ctx), team_automation: async () => structuredClone(fx.ctx) }
})

const { project, screen_payload, UNKNOWN } = await import('./product_report.js')
const { load_catalog } = await import('./product_mapping.js')
const { summarize_report } = await import('./sheet_metrics.js')
const { apply_report_sales } = await import('./webcake_reporting.js')
const { sync_once } = await import('./webcake_sync.js')

const D = (v: unknown) => PyDecimal.of(String(v))

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe('ProductReportTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, me: string
  let account: any
  let data: Record<string, any>
  let product: any
  const q = () => ({ team, from: '2026-10-01', to: '2026-10-31' })

  beforeEach(async () => {
    // CpqcTests.setUp
    const { register } = await import('./urls.js')
    t = await crmTestApp([register as (app: App) => void])
    ctx = context('ceo'); team = ctx['team_uuid']; me = ctx['employee_uuid']
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await snapshot()
    await sheet()
    data = { team, from: '2026-10-01', to: '2026-10-31', evidence: 'QA synthetic fixture: rate and all-recognized rule confirmed', inventory_complete: true,
      rules: { accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }], mode: 'all_recognized', campaigns: [] } }
    // ProductReportTests.setUp
    for (const e of ctx['employees']) e['job_title'] = 'Nhân sự chạy Ads'
    product = await t.run(() => create('ProductReference', { team_uuid: team, name: 'QA', name_key: 'qa' }))
    await publish()
  })

  async function snapshot(spend = '82.32', day = '2026-10-01', acc: any = null, employee: string | null = null, campaign = '1', basis = 'initial') {
    acc = acc ?? account
    const job = await t.run(() => create('CampaignReset', { account_id: acc.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day,
      currency: acc.currency, timezone: acc.timezone, status: 'complete', fetched_at: new Date() }))
    await t.run(() => create('CampaignDay', { reset_id: job.uuid, campaign_id: campaign, name: 'NV001 - VIT - QA', source_status: 'ACTIVE', date: day, spend,
      employee_uuid: employee ?? me, team_uuid: team, employee_code: 'NV001', basis }))
    const found = (await t.db.query('SELECT id FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2', [acc.uuid, day])).rows[0]
    if (found) await t.db.query('UPDATE crm_domain_campaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, job.uuid])
    else await t.run(() => create('CampaignCoverage', { account_id: acc.uuid, date: day, reset_id: job.uuid }))
    return job
  }

  async function sheet() {
    const { preview_sheet, commit_sheet } = await import('./sheet_metrics.js')
    const payload = { kind: 'sheet_metrics', team_uuid: team, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t10.000.000', costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999' }
    const p: any = await t.run(() => preview_sheet(payload, ctx))
    await t.run(() => commit_sheet(p['uuid'], { version: p['version'], complete: true, reason: 'QA replacement' }, ctx))
  }

  const qs = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString()
  const get = (path: string, o: Record<string, unknown>) => t.request('GET', `${path}?${qs(o)}`)
  async function publish(changes: Record<string, unknown> = {}) {
    const p = await t.request('POST', '/api/v1/crm/cpqc/policies/', { ...data, ...changes }); expect(p.status, JSON.stringify(p.json)).toBe(201)
    const r = await t.request('POST', `/api/v1/crm/cpqc/policies/${p.json['uuid']}/commit/`, { confirmed: true }); expect(r.status, JSON.stringify(r.json)).toBe(200)
    return p
  }
  const report = (changes: Record<string, unknown> = {}) => get('/api/v1/crm/reports/', { report_source: 'facebook_sheet', team, from: '2026-10-01', to: '2026-10-31', ...changes })
  const products = (kw: Record<string, unknown> = {}) => get('/api/v1/crm/reports/products/', { ...q(), ...kw })

  // Stale against prod: ProductReportView returns screen_payload() (date rows trimmed to SCREEN_ROW, no
  // historical_sources) and project_products shows 90% sales (ADR-0075); prod Python fails it too. Variant below.
  it.skip('test_all_totals_and_each_day_preserved_and_repeatable', async () => {
    const before = (await report()).json
    for (let i = 0; i < 2; i++) {
      const r = await products()
      expect(r.status, JSON.stringify(r.json)).toBe(200)
      expect(r.json['metrics']).toEqual(before['metrics'])
      expect(r.json['groups']['date']).toEqual(before['groups']['date'])
      const unknown = r.json['groups']['employee_uuid'].find((p: any) => p['employee_uuid'] === 'unknown')
      expect(D(unknown['value']).eq(D('10000000'))).toBe(true)
      expect(r.json['historical_sources'].length > 0).toBe(true)
    }
    expect((await report()).json).toEqual(before)
  })

  it('test_all_totals_and_each_day_preserved_and_repeatable (production response: screen_payload trim)', async () => {
    const SCREEN_ROW = ['key', 'date', 'count', 'value', 'ad_cost', 'name', 'employee_code', 'employee_uuid', 'cost_complete', 'ratio_applicable']
    const trim = (row: any) => Object.fromEntries(SCREEN_ROW.filter(k => k in row).map(k => [k, row[k]]))
    const before = (await report()).json
    for (let i = 0; i < 2; i++) {
      const r = await products()
      expect(r.status, JSON.stringify(r.json)).toBe(200)
      expect(r.json['metrics']).toEqual(before['metrics'])
      expect(r.json['groups']['date']).toEqual(before['groups']['date'].map(trim))
      const unknown = r.json['groups']['employee_uuid'].find((p: any) => p['employee_uuid'] === 'unknown')
      expect(D(unknown['value']).eq(D('9000000'))).toBe(true) // mkt_sales_display.project_products: 90% display
      expect('historical_sources' in r.json).toBe(false)
    }
    expect((await report()).json).toEqual(before)
  })

  it('test_tab_totals_hidden_person_and_unassigned_stay_in_team', async () => {
    const other = randomUUID()
    ctx['employees'].push({ uuid: other, team_uuid: team, name: 'Hidden', code: 'TEST', job_title: 'Nhân sự Test' })
    await snapshot('10', '2026-10-01', null, other, '2')
    // One complete snapshot contains both people.
    const latest = (await t.db.query<any>('SELECT reset_id FROM crm_domain_campaignday ORDER BY id DESC LIMIT 1')).rows[0]
    await t.run(() => create('CampaignDay', { reset_id: latest.reset_id, campaign_id: '1', name: 'NV001-VIT-QA', source_status: '', date: '2026-10-01', spend: '5', employee_uuid: me, team_uuid: team }))
    expect((await products()).json['metrics']).toEqual((await report()).json['metrics'])
    expect((await products()).json['ads'].map((p: any) => p['uuid'])).not.toContain(other)
    expect((await products({ employee: other })).status).toBe(403)
    const r = await products({ employee: me })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json['team_metrics']).toEqual((await report()).json['metrics'])
    expect(D(r.json['metrics']['ad_cost']).lt(D(r.json['team_metrics']['ad_cost']))).toBe(true)
  })

  it('test_api_scope_history_campaigns_and_no_customer_data', async () => {
    expect((await products({ team: randomUUID() })).status).toBe(403)
    expect((await products({ employee: randomUUID() })).status).toBe(403)
    const url = '/api/v1/crm/reports/products/sources/'
    let r = await get(url, { ...q(), report_product: product.uuid })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json['rows'][0]['campaign_id']).toBe('1')
    expect(JSON.stringify(r.json)).not.toContain('customer')
    expect((await get(url, { ...q(), report_product: randomUUID() })).status).toBe(403)
    expect((await get(url, { ...q(), report_product: 'unknown', page: 0 })).status).toBe(400)
    ctx['role'] = 'ads'
    r = await products()
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json['selected_employee']).toBe(me)
    expect(r.json['team_metrics']).toEqual(r.json['metrics'])
  })

  it('test_missing_day_is_null_not_zero', async () => {
    const r = (await products()).json
    expect(r['groups']['employee_date'].filter((c: any) => c['date'] === '2026-10-31').every((c: any) => c['value'] === null && c['ad_cost'] === null)).toBe(true)
  })

  it('test_product_catalog_change_invalidates_cache', async () => {
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    t.config.extra.CRM_REPORT_CACHE_ENABLED = 'true'
    const first = (await products()).json
    await t.db.query("UPDATE crm_domain_productreference SET name = 'QA NEW', aliases = $2::jsonb, version = 2 WHERE uuid = $1", [product.uuid, JSON.stringify(['QA'])])
    const second = (await products()).json
    expect(first['metrics']).toEqual(second['metrics'])
    expect(second['groups']['employee_uuid'].map((r: any) => r['name'])).toContain('QA NEW')
  })
})

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

describe('ProductWebcakeTests', () => {
  /** WebcakePullTests.setUp + ReportSalesTests.setUp (webcake_reporting.test.ts) */
  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-sync-'))
    const path = join(dir, 'config.json')
    const team = randomUUID()
    const c: Record<string, any> = { enabled: true, token: 'synthetic-token-'.repeat(8), organization_id: '123456',
      actor_uuid: randomUUID(), team_uuid: team, test_source_ids: [] }
    const row: Record<string, any> = { id: randomUUID(), organization_id: c.organization_id, display_id: 1,
      inserted_at: '2026-10-17T04:33:24', updated_at: '2026-10-17T04:33:24',
      total_price: 10000, currency: null, full_name: 'Synthetic QA', phone_number: '0900000001',
      page: { name: 'Synthetic landing' }, fields: { test: 'value' }, arbitrary_secret: 'not-retained' }
    const uid = randomUUID()
    Object.assign(row, { page_id: randomUUID(), status: 0, is_draft: false, inserted_at: '2026-11-04T02:37:49', updated_at: '2026-11-04T02:37:49' })
    c.report_binding = { employee_uuid: uid, employee_code: 'LINHTX', page_id: row.page_id, date_from: '2026-11-04',
      new_orders_from: '2026-11-04T00:00:00Z', price_mode: 'fixed_test', amount: '350000', currency: 'VND', include_source_ids: [row.id] }
    writeFileSync(path, JSON.stringify(c))
    const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: uid, team_uuid: team }] }
    fx.ctx = ctx
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_SYNC_CONFIG: path } } })
    let clock = 0
    t.rt.now = () => new Date(Date.parse('2026-11-05T05:00:00Z') + 1000 * clock++)
    const run_rows = async (pages: [any[], number][]) => {
      const queue = [...pages]
      t.rt.fetch = (async () => {
        const next = queue.shift()
        if (next === undefined) throw new Error('StopIteration')
        return new Response(JSON.stringify({ success: true, form_data: { data: next[0], total_entries: next[1] } }), { status: 200 })
      }) as typeof fetch
      return t.run(() => sync_once({ force: true }))
    }
    return { t, c, row, uid, team, ctx, run_rows }
  }

  it('test_combo_unknown_single_book_php_and_overlap', async () => {
    const s = await setUp(); const t = s.t
    s.row['fields'] = { radio_input_1: 'Buy 1 Book "QA BOOK" = 699 PHP + 80 PHP ship' }
    await s.run_rows([[[s.row], 1]])
    const orders = (await t.db.query<any>('SELECT * FROM crm_domain_webcakereportorder')).rows
    expect(orders.length).toBe(1)
    const order = orders[0]
    await t.db.query("UPDATE crm_domain_webcakereportorder SET amount = '699', currency = 'PHP' WHERE id = $1", [order.id])
    const details = (await t.db.query<any>('SELECT details FROM crm_domain_webcakesourceorder WHERE id = $1', [order.source_id])).rows[0].details
    details['normalized'] = { version: 'webcake-books-php-v1', shipping: '80' }
    const saveDetails = () => t.db.query('UPDATE crm_domain_webcakesourceorder SET details = $2::jsonb WHERE id = $1', [order.source_id, JSON.stringify(details)])
    await saveDetails()
    const team = s.c['team_uuid'], day = '2026-11-04'
    const product = await t.run(() => create('ProductReference', { team_uuid: team, name: 'QA BOOK', name_key: 'qa book' }))
    const p = { key: `${team}/${s.uid}`, employee_uuid: s.uid, team_uuid: team, name: 'QA', employee_code: 'LINHTX' }
    let base: any = summarize_report([{ ...p, date: day, count: null, value: null, ad_cost: null }], [p], [day], { [team]: true }, 'facebook_sheet')
    base = await t.run(() => apply_report_sales(base, {}, s.ctx, [day], team)); base['product_costs'] = { rows: [] }
    const before = deepcopy(base)
    for (let i = 0; i < 2; i++) {
      const r = await t.run(async () => project(base, team, [day], await load_catalog(team)))
      expect(r['metrics']['count']).toBe(1)
      expect(D(r['metrics']['value']).eq(D('310042'))).toBe(true)
      expect(r['groups']['employee_uuid'][0]['employee_uuid']).toBe(String(product.uuid))
    }
    expect(base).toEqual(before)
    details['fields'] = { radio_input_1: 'Buy Combo 2 Books = 1199 PHP + Freeship' }; await saveDetails()
    let r = await t.run(async () => project(base, team, [day], await load_catalog(team)))
    expect(r['groups']['employee_uuid'][0]['employee_uuid']).toBe('unknown')
    expect(r['metrics']).toEqual(base['metrics'])
    // Stored historical cell wins overlap; accepted webhook is not added again.
    Object.assign(base['groups']['employee_date'][0], { sales_origin: 'sheet', value: '999', count: 9 })
    Object.assign(base['groups']['date'][0], { value: '999', count: 9 })
    Object.assign(base['metrics'], { value: '999', count: 9 })
    r = await t.run(async () => project(base, team, [day], await load_catalog(team)))
    expect(r['groups']['employee_uuid'][0]['count']).toBe(9)
    expect(r['groups']['employee_uuid'][0]['value']).toBe('999')
  })
})

function hand_built(team: string, product: string) {
  const emp = randomUUID()
  const day = (date: string, v: any) => ({ key: `${team}/${emp}`, team_uuid: team, employee_uuid: emp, employee_code: 'NV001', name: 'QA', date, ...v })
  return {
    emp,
    base: {
      source: 'facebook_sheet',
      metrics: { count: 2, value: '1000', ad_cost: '300' },
      groups: {
        employee_uuid: [{ key: `${team}/${emp}`, team_uuid: team, employee_uuid: emp, employee_code: 'NV001', name: 'QA' }],
        employee_date: [
          day('2026-10-01', { count: 2, value: '1000', ad_cost: '300', cost_complete: true, sales_origin: 'sheet', version: 3, published_at: 'x' }),
          day('2026-10-02', { count: null, value: null, ad_cost: null, cost_complete: false }),
        ],
        date: [{ key: '2026-10-01', count: 2, value: '1000', ad_cost: '300' }, { key: '2026-10-02', count: null, value: null, ad_cost: null }],
      },
      coverage: { complete: false },
      product_costs: { rows: [{ product_uuid: product, name: 'QA', days: [{ date: '2026-10-01', ad_cost: '200' }] }] },
    } as any,
  }
}

describe('product_report port checks', () => {
  it('projects costs by product, keeps the remainder and Sheet sales in unknown, totals untouched', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), product = randomUUID()
    const { emp, base } = hand_built(team, product)
    const before = structuredClone(base)
    const r = await t.run(async () => project(base, team, ['2026-10-01', '2026-10-02'], await load_catalog(team)))
    expect(base).toEqual(before)
    expect(r.metrics).toEqual(base.metrics)
    expect(r.groups.date).toEqual(base.groups.date)
    expect(r.groups.employee_uuid.map((p: any) => [p.employee_uuid, p.name, p.count, p.value, p.ad_cost])).toEqual([
      [product, 'QA', null, null, '200'],
      [UNKNOWN, 'Chưa xác định sản phẩm', 2, '1000', '100'],
    ])
    const day2 = r.groups.employee_date.filter((c: any) => c.date === '2026-10-02')
    expect(day2.every((c: any) => c.value === null && c.ad_cost === null && c.count === null)).toBe(true)
    expect(r.historical_sources).toEqual([{ employee_uuid: emp, employee_code: 'NV001', date: '2026-10-01', count: 2, value: '1000', version: 3, published_at: 'x' }])
    const first = r.groups.employee_date[0]
    expect(Object.keys(first)).toEqual(['key', 'team_uuid', 'employee_uuid', 'date', 'count', 'value', 'ad_cost', 'cost_complete',
      'sales_scope_partial', 'ratio_applicable', 'cost_sources_complete', 'cost_window_complete', 'sales_reconciled',
      'sales_confirmed_zero', 'ratio_scope', 'name', 'employee_code'])
    expect(first.cost_sources_complete).toBe(false) // unknown money that day: no complete product ratio
  })

  it('refuses a projection whose daily totals diverge from the report', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), product = randomUUID()
    const { base } = hand_built(team, product)
    base.groups.date[0].count = 5
    await expect(t.run(async () => project(base, team, ['2026-10-01', '2026-10-02'], await load_catalog(team))))
      .rejects.toMatchObject({ status: 400, data: ['Chưa đối chiếu được tổng sản phẩm. Tổng hợp MKT vẫn được giữ nguyên.'] })
  })

  it('screen_payload keeps only what the product screen reads', () => {
    const out = screen_payload({
      source: 'facebook_sheet', metrics: { count: 1 }, extra: 1, coverage: { complete: true, metrics: { value: 1 } },
      groups: { employee_uuid: [{ key: 'k', name: 'A', history: 1 }], employee_date: [], date: [{ key: 'd', count: 1, x: 2 }], team_uuid: [{}] },
    })
    expect(out).toEqual({ source: 'facebook_sheet', metrics: { count: 1 }, groups: { employee_uuid: [{ key: 'k', name: 'A' }], employee_date: [], date: [{ key: 'd', count: 1 }] }, coverage: { metrics: { value: 1 } } })
  })
})

describe('ProductReportUnassignedRow', () => {
  it('Team row "Chưa nhận diện" with Webcake orders does not break Tổng hợp sản phẩm (17/12/2026)', async () => {
    const t = await crmTestApp([])
    const { sales_rows } = await import('./product_report.js')
    const team = randomUUID(), day = '2026-12-10'
    const base = { groups: { employee_date: [
      { key: `${team}/__unassigned__`, employee_uuid: null, team_uuid: team, date: day, sales_origin: 'webcake' },
    ] } }
    const rows = await t.run(() => sales_rows(base, team, [day], []))
    expect(Array.isArray(rows)).toBe(true)
  })
})

describe('ProductReportSpeed', () => {
  // 17/12/2026: Thailand's Tổng hợp sản phẩm took 13-18 s: the Team's code owners were read once per person and
  // every webhook payload of the period (33 MB) was loaded while only the counted cells' orders are used.
  it('sales_rows reads code owners once and loads payloads only for counted orders', async () => {
    const t = await crmTestApp([])
    const { sales_rows } = await import('./product_report.js')
    const team = randomUUID(), [a, b, c] = [randomUUID(), randomUUID(), randomUUID()]
    const d1 = '2026-12-10', d2 = '2026-12-11'
    let n = 0
    const order = async (emp: string, day: string, inboxPayload: any | null) => {
      n++
      const page = randomUUID()
      const binding = (await t.db.query<any>(`INSERT INTO crm_domain_webcakereportbinding (organization_id, page_id, employee_uuid, team_uuid,
          employee_code, date_from, new_orders_from, price_mode, currency, reporting_enabled)
        VALUES ('org', $1, $2, $3, 'NV', '2026-12-01', '2026-12-01T00:00:00Z', 'form', 'VND', true) RETURNING id`, [page, emp, team])).rows[0].id
      const source = (await t.db.query<any>(`INSERT INTO crm_domain_webcakesourceorder (organization_id, source_id, display_id, page_name,
          source_created_at, source_updated_at, currency, known_test, details, last_seen_at)
        VALUES ('org', $1, $2, 'P', now(), now(), 'VND', false, $3::jsonb, now()) RETURNING id`,
        [randomUUID(), `D${n}`, JSON.stringify({ fields: { from: 'details', who: emp } })])).rows[0].id
      await t.db.query(`INSERT INTO crm_domain_webcakereportorder (order_id, date, state, reason, amount, currency, business_hash, revision,
          updated_at, binding_id, source_id) VALUES ($1::uuid, $2, 'accepted', '', 100000, 'VND', 'h', 1, now(), $3, $4)`, [null, day, binding, source])
      if (inboxPayload) {
        await t.db.query(`INSERT INTO crm_domain_webcakewebhookinbox (uuid, organization_id, page_id, display_id, payload, payload_hash, config_hash,
            state, reason, receive_count, attempts, received_at, last_received_at, last_trace_id, duplicate_group, normalized_phone, product,
            review_decision, review_version, normalized, team_uuid, employee_uuid, source_day)
          VALUES ($1, 'org', $2, $3, $4::jsonb, 'h', 'h', 'accepted', '', 1, 1, now(), now(), '', '', '', '', '', 0, '{}'::jsonb, $5, $6, $7)`,
          [randomUUID(), page, `D${n}`, JSON.stringify(inboxPayload), team, emp, day])
      }
    }
    await order(a, d1, { fields: { from: 'inbox', who: 'a' } })
    await order(b, d1, null)
    await order(c, d2, { fields: { from: 'inbox', who: 'c-not-counted' } }) // c's cell on d2 is not a Webcake cell
    const cell = (e: string, date: string) => ({ key: `${team}/${e}`, employee_uuid: e, team_uuid: team, date, sales_origin: 'webcake' })
    const base = { groups: { employee_date: [cell(a, d1), cell(b, d1), cell(c, d1), { ...cell(c, d2), sales_origin: 'sheet' }] } }
    const sql: string[] = [], payloads: string[] = []
    const real = t.db.query.bind(t.db)
    ;(t.db as any).query = async (text: string, params?: unknown[]) => {
      sql.push(text)
      const r = await real(text, params as any)
      for (const row of r.rows as any[]) if (row && 'payload' in row) payloads.push(JSON.stringify(row.payload))
      return r
    }
    const rows = await t.run(() => sales_rows(base, team, [d1, d2], [], true))
    ;(t.db as any).query = real
    expect(rows.map(r => [r[0].binding.employee_uuid, r[4].fields.from]).sort()).toEqual([[a, 'inbox'], [b, 'details']].sort())
    expect(sql.filter(s => s.includes("attribution_key LIKE 'code:%'")).length).toBe(1)
    expect(payloads.some(p => p.includes('c-not-counted'))).toBe(false)
  })
})
