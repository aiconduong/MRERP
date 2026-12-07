// Port of crm_domain/test_ads_code_fix.py (ADR-0118): a typo'd Ads code is corrected to the right code once; every
// cost (GG, FB) and form order carrying it then counts as the right code, past and future.
//
// CodeFixReportTests reuse test_ads_codes.Base (rebuilt below as in google_ads_codes.test.ts). gg_report() is
// cpqc._report_cpqc with report_sheet, webcake_reporting.apply_report_sales and sheet_history.apply patched; here the
// three modules are mocked with switchable stand-ins. Python's identity.fetch_context patch is the ERP context stub.
//
// Prod note (ADR-0128, deployed 03/12/2026): cpqc no longer builds one "Nhân sự mới · CODE" row per unknown code nor a
// fixed_from list; everything no ERP profile holds is the Team's one "Chưa nhận diện" row. The three Python tests that
// read those rows fail on the prod image too: they are kept as it.skip, each with a variant on the prod behaviour.
//
// CodeFixOrderTests reuse test_webcake_order_attribution.AttributionTests.setUp (WebhookTests.setUp + two ERP people)
// and its receipt(); WebhookTests.send/process go through the receiving endpoint and process_pending.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

const fx = vi.hoisted(() => ({
  sheet: null as null | ((params: any, ctx: any, details?: any) => any),
  sales: false, // patch webcake_reporting.apply_report_sales -> identity
  history: false, // patch sheet_history.apply -> identity
  authorize: null as null | (() => Promise<any>),
}))
vi.mock('./sheet_metrics.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, report_sheet: async (params: any, ctx: any, details: any = true) => (fx.sheet ? fx.sheet(params, ctx, details) : real.report_sheet(params, ctx, details)) }
})
vi.mock('./webcake_reporting.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, apply_report_sales: async (r: any, ...rest: any[]) => (fx.sales ? r : real.apply_report_sales(r, ...rest)) }
})
vi.mock('./sheet_history.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, apply: async (r: any, ...rest: any[]) => (fx.history ? r : real.apply(r, ...rest)) }
})
// patch('crm_domain.webcake_sync.authorize', return_value=self.ctx): authorize asks ERP's automation context.
vi.mock('./automation_context.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, team_automation: async (...args: any[]) => (fx.authorize ? fx.authorize() : real.team_automation(...args)) }
})

const google_cost = await import('./google_cost.js')
const cpqc = await import('./cpqc.js')
const { person_refs } = await import('./sheet_metrics.js')
const urls = await import('./urls.js')

const FIX_URL = '/api/v1/crm/google/ads-codes/fixes/'
const UNASSIGNED = '__unassigned__'
const DAY = '2026-11-19'
const USD = PyDecimal.of('26250') // default USD/VND box
const dec = (v: unknown) => PyDecimal.of(String(v ?? '0'))
const cell = (eid: string, day = DAY) => `${eid}|${day}`

beforeEach(() => { fx.sheet = null; fx.sales = false; fx.history = false; fx.authorize = null })

/** test_ads_units.split_context */
function split_context(role = 'leader') {
  const team = randomUUID(), other = randomUUID()
  const [fb, gg, test, lead] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const people = [
    { uuid: fb, code: 'FB1', name: 'Ads FB', job_title: 'Ads Facebook', rank: 'staff', team_uuid: team },
    { uuid: gg, code: 'GG1', name: 'Ads GG', job_title: 'Ads Google', rank: 'staff', team_uuid: team },
    { uuid: test, code: 'TE1', name: 'Test', job_title: 'Test', rank: 'staff', team_uuid: team },
    { uuid: lead, code: 'LD1', name: 'Leader', job_title: '', rank: 'leader', team_uuid: team },
  ]
  const ctx: Record<string, any> = {
    employee_uuid: lead, role, team_uuid: team, company_scope: false, team_read_access: true, scope_version: 2, can_read_contacts: true,
    teams: [{ uuid: team, code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'] }, { uuid: other, code: 'EDU', name: 'EDU', units: [] }],
    write_teams: [], employees: people, performance_employees: people, unit_scope: {},
  }
  return { ctx, team, other, gg, lead }
}

/** test_ads_codes.Base + CodeFixReportTests helpers */
async function base() {
  const t = await crmTestApp([(app: App, config) => urls.register(app, config)])
  const { ctx, team, other, gg, lead } = split_context()
  const edu = randomUUID()
  ctx.employees.push({ uuid: edu, code: 'MRE200', name: 'EDU Ads', job_title: 'Ads Google', rank: 'staff', team_uuid: other })
  const connection = randomUUID(), account = randomUUID()
  await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
    VALUES ($1, $2, 'gteam-0123456789ab', $3, '1234567890', '', 1, now(), 400)`, [connection, team, 'r'.repeat(64)])
  await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id, mcc_id)
    VALUES ($1, '2222222222', 'MRE COM - LINHTHU - B2', 'USD', 'Asia/Manila', false, '', true, $2, NULL)`, [account, connection])
  await t.db.query(`INSERT INTO crm_domain_googleadssync (kind, slot, date_from, date_to, state, error_code, operations, rows, started_at, finished_at, account_id)
    VALUES ('backfill', NULL, '2026-11-01', '2026-11-30', 'ok', '', 0, 0, now(), now(), $1)`, [account])
  const campaign = async (id: string, name: string, usd: number) => {
    await t.db.query(`INSERT INTO crm_domain_googleadscampaignday (campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at, account_id)
      VALUES ($1, $2, 'ENABLED', $3, $4, 'USD', $5, now(), $6)`, [id, name, DAY, usd * 1_000_000, 'r'.repeat(64), account])
  }
  for (const [cid, name] of [['1', 'TULT - VIT - TOILET BRUSH - 15/11 - C1'], ['2', 'EDUX - VIT - GLOVES'], ['3', 'KHANHDN - VIT - OATS']]) {
    await campaign(cid, name, 10)
  }
  const b = {
    t, ctx, team, other, gg, lead,
    as_role(role: string) {
      const c = { ...b.ctx, role, write_teams: role === 'leader' ? [{ uuid: team }] : [] }
      t.config.transport = async () => ({ status: 200, body: structuredClone(c) })
    },
    costs: () => t.run(() => google_cost.converted(b.ctx, team, DAY, DAY, b.ctx.employees, { include_unassigned: true })),
    async alias(teamUuid: string, code: string, employee: string) {
      await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, $3, $4, $5, now())`,
        [randomUUID(), teamUuid, code, employee, lead])
    },
    async campaigns() {
      await campaign('11', 'THANHNN - VIT - CLOTHING BAG - 23/11 - C1', 10)
      await campaign('12', 'THANHTT - VIT - TOILET BRUSH - 23/11 - C1', 1)
    },
    fix: (wrong = 'THANHTT', right = 'THANHNN') => t.request('POST', FIX_URL, { team, wrong, right }),
    /** NewCodeRowTests.gg_report */
    async gg_report(): Promise<any> {
      fx.sheet = () => ({ groups: { employee_uuid: [], employee_date: [] } })
      fx.sales = true; fx.history = true
      try {
        return await t.run(() => cpqc._report_cpqc({ team, from: DAY, to: DAY, unit: 'GG' }, { ...b.ctx, role: 'leader' }))
      } finally { fx.sheet = null; fx.sales = false; fx.history = false }
    },
    async rows(): Promise<Record<string, any>> {
      return Object.fromEntries((await b.gg_report()).groups.employee_uuid.map((p: any) => [p.name, p]))
    },
    async count(table: string) { return (await t.db.query(`SELECT 1 FROM ${table}`)).rows.length },
  }
  b.as_role('leader')
  return b
}

describe('CodeFixReportTests', () => {
  let b: Awaited<ReturnType<typeof base>>
  beforeEach(async () => { b = await base() })

  // Stale in the prod image too (ADR-0128): no "Nhân sự mới · THANHNN" row and no fixed_from on the report.
  it.skip('test_fixing_a_typo_merges_its_row_into_the_right_code_and_keeps_the_total', async () => {
    await b.campaigns()
    const before = (await b.gg_report()).metrics.ad_cost
    const r = await b.fix()
    expect(r.status).toBe(201)
    expect(r.json.fixes.map((f: any) => [f.wrong, f.right])).toEqual([['THANHTT', 'THANHNN']])
    const rows = await b.rows()
    expect(rows).not.toHaveProperty('Nhân sự mới · THANHTT')
    expect(dec(rows['Nhân sự mới · THANHNN'].ad_cost).eq(USD.mul(11))).toBe(true)
    expect(rows['Nhân sự mới · THANHNN'].fixed_from).toEqual(['THANHTT'])
    expect((await b.gg_report()).metrics.ad_cost).toEqual(before)
    expect((await b.t.db.query(`SELECT 1 FROM crm_domain_audit WHERE action = 'ads_code_fixed'`)).rows.length).toBeGreaterThan(0)
  })

  // Prod behaviour (variant): the fix is stored and audited; the typo's cost stays in the Team's one "Chưa nhận diện"
  // row with the other unknown codes, and the Team total does not move.
  it('test_fixing_a_typo_merges_its_row_into_the_right_code_and_keeps_the_total (prod: ADR-0128 one Chưa nhận diện row)', async () => {
    await b.campaigns()
    const before = (await b.gg_report()).metrics.ad_cost
    const r = await b.fix()
    expect(r.status, r.text).toBe(201)
    expect(r.json.fixes.map((f: any) => [f.wrong, f.right])).toEqual([['THANHTT', 'THANHNN']])
    const result = await b.gg_report()
    const rows = Object.fromEntries(result.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(Object.keys(rows).filter(n => n.startsWith('Nhân sự mới'))).toEqual([])
    expect(rows[cpqc.UNRECOGNIZED].employee_uuid).toBeNull()
    expect(dec(rows[cpqc.UNRECOGNIZED].ad_cost).eq(USD.mul(41))).toBe(true) // TULT + EDUX + KHANHDN + THANHNN + THANHTT
    expect(result.metrics.ad_cost).toEqual(before)
    expect((await b.t.db.query(`SELECT 1 FROM crm_domain_audit WHERE action = 'ads_code_fixed'`)).rows.length).toBe(1)
  })

  // Stale in the prod image too (ADR-0128): the endpoint has no "Nhân sự mới · THANHNN" row with fixed_from.
  it.skip('test_the_fixed_row_reaches_the_web_response_with_its_typo', async () => {
    await b.campaigns(); await b.fix()
    fx.sheet = () => ({ groups: { employee_uuid: [], employee_date: [] } })
    const r = await b.t.request('GET', `/api/v1/crm/reports/?report_source=facebook_sheet&team=${b.team}&unit=GG&from=${DAY}&to=${DAY}`)
    expect(r.status).toBe(200)
    const people = Object.fromEntries(r.json.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(people['Nhân sự mới · THANHNN'].fixed_from).toEqual(['THANHTT'])
    expect(people).not.toHaveProperty('Nhân sự mới · THANHTT')
    expect(person_refs([people['Nhân sự mới · THANHNN']])[0].fixed_from).toEqual(['THANHTT'])
  })

  // Prod behaviour (variant): through the real report endpoint (sales and history steps not patched), the typo has no
  // row of its own, the cost is in "Chưa nhận diện", and person_refs still carries fixed_from when a row has it.
  it('test_the_fixed_row_reaches_the_web_response_with_its_typo (prod: ADR-0128 one Chưa nhận diện row)', async () => {
    await b.campaigns(); await b.fix()
    fx.sheet = () => ({ groups: { employee_uuid: [], employee_date: [] } })
    const r = await b.t.request('GET', `/api/v1/crm/reports/?report_source=facebook_sheet&team=${b.team}&unit=GG&from=${DAY}&to=${DAY}`)
    expect(r.status, r.text).toBe(200)
    const people = Object.fromEntries(r.json.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(people).not.toHaveProperty('Nhân sự mới · THANHTT')
    expect(people).not.toHaveProperty('Nhân sự mới · THANHNN')
    expect(dec(people[cpqc.UNRECOGNIZED].ad_cost).eq(USD.mul(41))).toBe(true)
    const row = { key: 'k', team_uuid: b.team, employee_uuid: null, name: 'x', employee_code: '', fixed_from: ['THANHTT'] }
    expect(person_refs([row])[0].fixed_from).toEqual(['THANHTT'])
  })

  it('test_mapping_the_right_code_later_takes_the_typo_too', async () => {
    await b.campaigns(); await b.fix()
    await b.alias(b.team, 'THANHNN', b.gg)
    const [costs] = await b.costs()
    expect(dec(costs.get(cell(b.gg))!.ad_cost).eq(USD.mul(11))).toBe(true)
    const owners = new Map(await b.t.run(() => cpqc.team_code_owners(b.team)))
    expect(owners.get('THANHTT')).toBe(b.gg) // Facebook code table too
  })

  // Stale in the prod image too (ADR-0128): self.rows() never has "Nhân sự mới · THANHTT".
  it.skip('test_undo_brings_the_row_back', async () => {
    await b.campaigns()
    const fix = (await b.fix()).json.fixes[0]
    const r = await b.t.request('DELETE', FIX_URL + fix.uuid + '/')
    expect(r.status).toBe(200)
    expect(r.json.fixes).toEqual([])
    expect(await b.rows()).toHaveProperty('Nhân sự mới · THANHTT')
  })

  // Prod behaviour (variant): undo removes the fix; THANHTT is again its own unknown code (not THANHNN) in the GG
  // costs, so mapping THANHNN later no longer takes the typo; the report keeps the cost in "Chưa nhận diện".
  it('test_undo_brings_the_row_back (prod: ADR-0128 one Chưa nhận diện row)', async () => {
    await b.campaigns()
    const fix = (await b.fix()).json.fixes[0]
    const r = await b.t.request('DELETE', FIX_URL + fix.uuid + '/')
    expect(r.status, r.text).toBe(200)
    expect(r.json.fixes).toEqual([])
    expect(await b.count('crm_domain_adscodefix')).toBe(0)
    const [, , , traces] = await b.costs()
    expect(traces.get(cell(UNASSIGNED))!.map((x: any) => x.unknown_code)).toContain('THANHTT')
    await b.alias(b.team, 'THANHNN', b.gg)
    const [costs] = await b.costs()
    expect(dec(costs.get(cell(b.gg))!.ad_cost).eq(USD.mul(10))).toBe(true)
    expect(dec((await b.rows())[cpqc.UNRECOGNIZED].ad_cost).eq(USD.mul(31))).toBe(true)
  })

  it('test_a_chain_is_flattened_and_a_loop_is_refused', async () => {
    expect((await b.fix('THANHT', 'THANHTT')).status).toBe(201)
    expect((await b.fix('THANHTT', 'THANHNN')).status).toBe(201)
    const rows = (await b.t.db.query('SELECT wrong, "right" FROM crm_domain_adscodefix')).rows
    expect(Object.fromEntries(rows.map((r: any) => [r.wrong, r.right]))).toEqual({ THANHT: 'THANHNN', THANHTT: 'THANHNN' })
    const r = await b.fix('THANHNN', 'THANHT')
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.json)).toContain('vòng')
  })

  it('test_bad_input_and_a_code_that_already_has_a_person_are_refused', async () => {
    await b.alias(b.team, 'TULT', b.gg)
    for (const [wrong, right] of [['THANH TT', 'THANHNN'], ['THANHNN', 'THANHNN'], ['TULT', 'THANHNN']]) {
      expect((await b.fix(wrong, right)).status, `${wrong} -> ${right}`).toBe(400)
    }
    expect(JSON.stringify((await b.fix('TULT', 'THANHNN')).json)).toContain('TULT')
    expect(await b.count('crm_domain_adscodefix')).toBe(0)
  })

  it('test_ads_staff_and_another_team_cannot_fix', async () => {
    b.as_role('ads')
    expect([403, 404]).toContain((await b.fix()).status)
    const r = await b.t.request('POST', FIX_URL, { team: b.other, wrong: 'THANHTT', right: 'THANHNN' })
    expect([403, 404]).toContain(r.status)
    expect(await b.count('crm_domain_adscodefix')).toBe(0)
  })
})

describe('CodeFixOrderTests', () => {
  const RECEIVE = '/api/v1/crm/webcake-test/receive/'
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  /** WebhookTests.setUp + AttributionTests.setUp */
  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'ads-code-fix-'))
    const blacklist = join(dir, 'phone-blacklist.json'), testConfig = join(dir, 'webcake-test.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
    const { WebcakeTestReceiveView } = await import('./webcake_test.js')
    const t = await crmTestApp([(app: App) => { app.mount(RECEIVE, WebcakeTestReceiveView) }],
      { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEST_CONFIG: testConfig } } })
    const page = randomUUID(), employee = randomUUID(), team = randomUUID()
    const c: Record<string, any> = {
      enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
        enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
        organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team, location: `https://example.com/preview/${page}/`,
        report_binding: { employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
          price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' },
      },
    }
    const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employee_uuid: randomUUID(), write_teams: [{ uuid: team }],
      employees: [{ uuid: employee, team_uuid: team, name: 'Person A', code: 'AAA', webcake_eligible: true },
        { uuid: randomUUID(), team_uuid: team, name: 'Person B', code: 'BBB', webcake_eligible: true }] }
    const payload: Record<string, any> = { display_id: 3, inserted_at: new Date().toISOString().replace('Z', '+00:00'), location: c.report_webhook.location,
      full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0 }
    const { create } = await import('./models.js')
    await t.run(async () => {
      const connection = await create('CampaignConnection', { team_uuid: team })
      await create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_12', name: 'Test account', currency: 'USD', timezone: 'UTC' })
    })
    const writeConfig = () => writeFileSync(testConfig, JSON.stringify({ amount: '1', currency: 'VND', ...c }), 'utf8')
    const send = (changes: Record<string, any>) => { writeConfig(); return t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + c.token }) }
    const process = async () => {
      writeConfig()
      fx.authorize = async () => structuredClone(ctx)
      const { process_pending } = await import('./webcake_webhook.js')
      await t.run(() => process_pending(c))
    }
    /** AttributionTests.receipt */
    const receipt = async (display: number, { radio = 'AAA', ad = true } = {}) => {
      await send({ display_id: display, phone_number: '09000' + String(display).padStart(5, '0') })
      const row = (await t.db.query<any>('SELECT * FROM crm_domain_webcakewebhookinbox WHERE display_id = $1', [String(display)])).rows[0]
      row.payload.fields = { radio_input_3: radio }
      if (ad) row.payload.location += '?utm_content=123&utm_id=456'
      const { digest } = await import('./webcake_webhook.js')
      await t.db.query('UPDATE crm_domain_webcakewebhookinbox SET payload = $2, payload_hash = $3, attribution = $4 WHERE uuid = $1',
        [row.uuid, JSON.stringify(row.payload), await digest(row.payload), JSON.stringify({ version: 1 })])
    }
    return { t, c, ctx, receipt, process }
  }

  it('test_a_typo_on_the_form_goes_to_the_right_person', async () => {
    const s = await setUp()
    const team = s.c.report_webhook.team_uuid
    await s.t.db.query(`INSERT INTO crm_domain_adscodefix (uuid, team_uuid, wrong, "right", created_by, created_at) VALUES ($1, $2, 'BBX', 'BBB', $3, now())`,
      [randomUUID(), team, randomUUID()])
    await s.receipt(801, { radio: 'BBX', ad: false }); await s.process()
    const row = (await s.t.db.query<any>(`SELECT state, reason FROM crm_domain_webcakewebhookinbox WHERE display_id = '801'`)).rows[0]
    expect(row.state, row.reason).toBe('accepted')
    const orders = (await s.t.db.query<any>('SELECT employee_uuid::text AS employee_uuid FROM crm_domain_order')).rows
    expect(orders.length).toBe(1)
    expect(orders[0].employee_uuid).toBe(s.ctx.employees[1].uuid)
  })
})
