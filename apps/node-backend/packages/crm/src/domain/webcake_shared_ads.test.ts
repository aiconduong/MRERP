// Port of crm_domain/test_webcake_shared_ads.py (SharedAdsPilotTests, SharedTeamTests, SharedTeamConcurrentTests).
//
// WebhookTests.setUp is repeated here (vi.mock must sit in the test file): Python patches webcake_test.config to
// return self.c, here self.c is written to the file webcake_test reads (WEBCAKE_TEST_CONFIG) before every delivery or
// processing, with the `amount` / `currency` keys its validation needs. Python patches webcake_sync.authorize; here
// ERP's automation context (team_automation, which authorize calls) answers with self.ctx.
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const state = vi.hoisted(() => ({ authorize: null as null | (() => Promise<any>) }))

vi.mock('./automation_context.js', async importOriginal => {
  const original: any = await importOriginal()
  return { ...original, team_automation: async () => state.authorize!() }
})

const webhook = await import('./webcake_webhook.js')
const { WebcakeTestReceiveView } = await import('./webcake_test.js')
const { import_existing, key_digest } = await import('./webcake_dynamic.js')

const RECEIVE = '/api/v1/crm/webcake-test/receive/'

interface Case {
  t: CrmTestApp
  dir: string
  c: Record<string, any>
  ctx: Record<string, any>
  payload: Record<string, any>
  first: Record<string, any>
  second: Record<string, any>
  pages: string[]
  pilot: Record<string, any>
  send(changes?: Record<string, any>): Promise<{ status: number; json: any }>
  process(): Promise<void>
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>
  saveConnection(row: Record<string, any>): Promise<void>
}

/** WebhookTests.setUp + SharedAdsPilotTests.setUp */
async function setUp(): Promise<Case> {
  const dir = mkdtempSync(join(tmpdir(), 'webcake-shared-'))
  const blacklist = join(dir, 'phone-blacklist.json')
  writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
  const testConfig = join(dir, 'webcake-test.json')
  const t = await crmTestApp([(app: App) => { app.mount(RECEIVE, WebcakeTestReceiveView) }],
    { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEST_CONFIG: testConfig, CRM_ENV: 'test' } } })
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  const page = randomUUID(), employee = randomUUID(), team = randomUUID()
  const c: Record<string, any> = {
    enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
      location: `https://example.com/preview/${page}/`,
      report_binding: {
        employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
        price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z',
      },
    },
  }
  const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
  const payload: Record<string, any> = {
    display_id: 3, inserted_at: new Date().toISOString().replace('Z', '+00:00'), location: c.report_webhook.location,
    full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0,
  }
  state.authorize = async () => ctx
  await t.run(() => import_existing(c))
  c.dynamic_webhook_connections = true
  const connections = (await t.db.query('SELECT * FROM crm_domain_webcakeemployeeconnection')).rows
  expect(connections.length).toBe(1)
  const first = connections[0]
  const policy = structuredClone(first.policy)
  const second_employee = randomUUID()
  Object.assign(policy.report_binding, { employee_uuid: second_employee, employee_code: 'DIEPEDU' })
  const second = await t.run(() => create('WebcakeEmployeeConnection', {
    key_digest: key_digest('second-'.repeat(10)), employee_uuid: second_employee, team_uuid: first.team_uuid,
    organization_id: first.organization_id, policy,
  }))
  ctx.employees.push({ uuid: second_employee, team_uuid: String(first.team_uuid) })
  const pages = [randomUUID(), randomUUID()]
  c.token = 'shared-test-'.repeat(8)
  const pilot: Record<string, any> = {
    enabled: true, key_digest: key_digest(c.token), anchor_connection: String(first.uuid), organization_id: first.organization_id,
    team_uuid: String(first.team_uuid), test_page_ids: pages,
    members: ([['LINHTX', first], ['DIEPEDU', second]] as const).map(([code, row]) => ({
      ads_code: code, connection_id: String(row.uuid), employee_uuid: String(row.employee_uuid),
    })),
  }
  c.shared_ads_pilots = [pilot]
  Object.assign(payload, {
    location: `https://www.webcake.me/preview/${pages[0]}/`, product: 'Synthetic book', currency: 'VND', fields: { radio: { ads: 'LINHTX' } },
  })
  const self: Case = {
    t, dir, c, ctx, payload, first, second, pages, pilot,
    async send(changes = {}) {
      writeFileSync(testConfig, JSON.stringify({ amount: '1', currency: 'VND', ...self.c }), 'utf8')
      return t.request('POST', RECEIVE, { ...self.payload, ...changes }, { authorization: 'Bearer ' + self.c.token })
    },
    async process() {
      writeFileSync(testConfig, JSON.stringify({ amount: '1', currency: 'VND', ...self.c }), 'utf8')
      state.authorize = async () => self.ctx
      await t.run(() => webhook.process_pending(self.c))
    },
    async q(sql, params = []) {
      return (await t.db.query(sql, params)).rows as any[]
    },
    async saveConnection(row) {
      await t.db.query('UPDATE crm_domain_webcakeemployeeconnection SET enabled = $1, team_uuid = $2, policy = $3 WHERE uuid = $4',
        [row.enabled, row.team_uuid, JSON.stringify(row.policy), row.uuid])
    },
  }
  return self
}

const count = async (s: Case, sql: string, params: unknown[] = []) => (await s.q(sql, params)).length
const sum = (rows: any[]) => rows.reduce((total, r) => total + Number(r.amount), 0)

describe('SharedAdsPilotTests', () => {
  let s: Case
  beforeEach(async () => { s = await setUp() })
  afterEach(() => { rmSync(s.dir, { recursive: true, force: true }) })

  it('test_one_key_two_people_and_replay_one_order_each', async () => {
    for (let i = 0; i < 3; i++) {
      expect([200, 202]).toContain((await s.send()).status); await s.process()
      expect([200, 202]).toContain((await s.send({
        location: `https://www.webcake.me/preview/${s.pages[1]}/`, phone_number: '0900000002', fields: { radio: { ads: 'DIEPEDU' } },
      })).status)
      await s.process()
    }
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(2)
    const reports = await s.q('SELECT * FROM crm_domain_webcakereportorder')
    expect(reports.length).toBe(2)
    expect(new Set((await s.q('SELECT employee_uuid FROM crm_domain_webcakewebhookinbox')).map(r => String(r.employee_uuid))))
      .toEqual(new Set([String(s.first.employee_uuid), String(s.second.employee_uuid)]))
    expect(sum(reports)).toBe(20000)
    expect(await count(s, "SELECT * FROM crm_domain_audit WHERE action = 'webcake_webhook.received' AND after ->> 'transport_mode' = 'shared_ads_pilot'")).toBe(6)
  })

  it('test_missing_unknown_and_contact_code_never_fall_back', async () => {
    for (const [fields, reason] of [[{}, 'missing_ads_code'], [{ name: 'LINHTX' }, 'missing_ads_code'],
      [{ radio: { ads: 'OTHER' } }, 'unknown_or_ambiguous_ads_code']] as const) {
      expect((await s.send({ fields })).json.reason).toBe(reason)
    }
    expect(await count(s, 'SELECT * FROM crm_domain_webcakewebhookinbox')).toBe(0)
  })

  it('test_page_conflict_and_page_outside_pilot', async () => {
    await s.send(); await s.process()
    expect((await s.send({ fields: { radio: { ads: 'DIEPEDU' } } })).json.reason).toBe('page_owner_conflict')
    expect((await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` })).json.reason).toBe('ads_pilot_page_out_of_scope')
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(1)
  })

  it('test_disabled_outside_team_and_ambiguous_member', async () => {
    s.second.enabled = false; await s.saveConnection(s.second)
    expect((await s.send({ fields: { radio: { ads: 'DIEPEDU' } } })).json.reason).toBe('ads_owner_unavailable')
    s.second.enabled = true; s.second.team_uuid = randomUUID(); await s.saveConnection(s.second)
    expect((await s.send({ fields: { radio: { ads: 'DIEPEDU' } } })).json.reason).toBe('ads_owner_unavailable')
    s.pilot.members.push(structuredClone(s.pilot.members[0]))
    expect((await s.send()).json.reason).toBe('unknown_or_ambiguous_ads_code')
  })

  it('test_production_wrong_key_and_revoked_employee', async () => {
    s.t.config.extra.CRM_ENV = 'production'
    expect((await s.send()).status).toBe(401)
    s.t.config.extra.CRM_ENV = 'test'
    await s.send(); s.ctx.employees = []; await s.process()
    expect((await s.q('SELECT * FROM crm_domain_webcakewebhookinbox'))[0].reason).toBe('permission_denied')
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(0)
    s.c.token = 'wrong-'.repeat(12)
    expect((await s.send()).status).toBe(401)
  })
})

/** SharedTeamTests.enable_team */
async function enable_team(s: Case) {
  Object.assign(s.pilot, { scope: 'team', new_employee_report_from: '2026-01-01' })
  s.first.policy.report_binding.employee_code = 'LINHTX'
  await s.saveConnection(s.first)
  for (const employee of s.ctx.employees) employee.webcake_eligible = true
}

describe('SharedTeamTests', () => {
  let s: Case
  beforeEach(async () => { s = await setUp() })
  afterEach(() => { rmSync(s.dir, { recursive: true, force: true }) })

  it('test_many_people_many_new_pages_one_key', async () => {
    await enable_team(s)
    for (let person_index = 0; person_index < 8; person_index++) {
      const employee = randomUUID()
      const code = 'QAADS' + person_index
      s.ctx.employees.push({ uuid: employee, team_uuid: String(s.first.team_uuid), webcake_eligible: true })
      await s.t.run(() => create('CampaignRecognition', {
        account_id: 'qa', campaign_id: code, history: [{ employee_code: code, employee_uuid: employee, team_uuid: String(s.first.team_uuid) }],
      }))
      for (let page_index = 0; page_index < 3; page_index++) {
        const page = randomUUID()
        for (let i = 0; i < 2; i++) {
          const response = await s.send({
            display_id: 1, location: `https://www.webcake.me/preview/${page}/`,
            phone_number: `09000${String(person_index).padStart(2, '0')}${String(page_index).padStart(3, '0')}`, fields: { radio: { ads: code } },
          })
          expect([200, 202]).toContain(response.status)
          await s.process()
        }
      }
      expect(await count(s, 'SELECT * FROM crm_domain_order WHERE employee_uuid = $1', [employee])).toBe(3)
    }
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(24)
    expect(await count(s, 'SELECT * FROM crm_domain_webcakewebhookinbox')).toBe(24)
    expect(sum(await s.q('SELECT amount FROM crm_domain_webcakereportorder'))).toBe(240000)
  }, 120_000)

  it('test_existing_identity_and_old_credential_preserved', async () => {
    await enable_team(s)
    const [digest, policy] = [s.first.key_digest, structuredClone(s.first.policy)]
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` }); await s.process()
    const first = (await s.q('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1', [s.first.uuid]))[0]
    expect([first.key_digest, first.policy]).toEqual([digest, policy])
    const orders = await s.q('SELECT * FROM crm_domain_order')
    expect(orders.length).toBe(1)
    expect(orders[0].employee_uuid).toBe(s.first.employee_uuid)
  })

  it('test_conflicting_alias_and_outside_team_hold', async () => {
    await enable_team(s)
    await s.t.run(() => create('CampaignRecognition', {
      account_id: 'qa', campaign_id: 'conflict', history: [{ employee_code: 'LINHTX', employee_uuid: randomUUID(), team_uuid: String(s.first.team_uuid) }],
    }))
    expect((await s.send()).json.reason).toBe('unknown_or_ambiguous_ads_code')
    await s.t.run(() => create('CampaignRecognition', {
      account_id: 'qa', campaign_id: 'outside', history: [{ employee_code: 'OUTSIDE', employee_uuid: randomUUID(), team_uuid: randomUUID() }],
    }))
    expect((await s.send({ fields: { radio: { ads: 'OUTSIDE' } } })).json.reason).toBe('ads_owner_outside_team')
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(0)
  })
})

describe('SharedTeamConcurrentTests', () => {
  let s: Case
  beforeEach(async () => { s = await setUp() })
  afterEach(() => { rmSync(s.dir, { recursive: true, force: true }) })

  // Python delivers and processes from thread pools (TransactionTestCase). PGlite has one connection, so the same
  // deliveries and worker passes run one after another here: the PHP pages, replay and money are checked, the
  // row-lock race itself is not.
  it('test_concurrent_php_pages_replay_and_workers (sequential on PGlite)', async () => {
    await enable_team(s)
    const root = join(s.dir, 'teams'); mkdirSync(root)
    const team = String(s.first.team_uuid)
    writeFileSync(join(root, 'index.json'), JSON.stringify({ teams: { [team]: 'edu.json' } }))
    writeFileSync(join(root, 'edu.json'), JSON.stringify({
      version: 1, team_uuid: team, profile: 'books_php_v1', default_currency: 'PHP', product_aliases: {},
    }))
    s.t.config.extra.WEBCAKE_TEAM_CONFIG_DIR = root
    const jobs: Record<string, any>[] = []
    for (let employee_index = 0; employee_index < 8; employee_index++) {
      const employee = randomUUID(), code = `QAADS${employee_index}`
      s.ctx.employees.push({ uuid: employee, team_uuid: team, webcake_eligible: true })
      await s.t.run(() => create('CampaignRecognition', {
        account_id: 'qa', campaign_id: code, history: [{ employee_code: code, employee_uuid: employee, team_uuid: team }],
      }))
      const combos = ['Buy 1 Book "QA A" = 699 PHP + 80 PHP Shipping COD',
        'Buy 1 Book "QA B" = 699 PHP + 80 PHP Shipping COD', 'Buy Combo 2 Books = 1199 PHP + Freeship']
      combos.forEach((combo, page_index) => {
        const job = {
          display_id: 1, location: `https://www.webcake.me/preview/${randomUUID()}/`,
          inserted_at: '2026-11-06T18:05:00Z', currency: 'PHP',
          phone_number: `09000${String(employee_index).padStart(2, '0')}${String(page_index).padStart(3, '0')}`,
          fields: { radio: { ads: code, selection: combo } },
        }
        jobs.push(job, job)
      })
    }
    const codes: number[] = []
    for (const job of jobs) codes.push((await s.send(job)).status)
    expect(codes.every(code => code === 200 || code === 202)).toBe(true)
    for (let i = 0; i < 5; i++) await s.process()
    expect(await count(s, 'SELECT * FROM crm_domain_webcakewebhookinbox')).toBe(24)
    expect(await count(s, "SELECT * FROM crm_domain_webcakewebhookinbox WHERE state = 'accepted' AND receive_count = 2")).toBe(24)
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(24)
    const reports = await s.q('SELECT amount, currency, date::text AS date FROM crm_domain_webcakereportorder')
    expect(sum(reports)).toBe(20776)
    expect(new Set(reports.map(r => r.currency))).toEqual(new Set(['PHP']))
    expect(new Set(reports.map(r => r.date))).toEqual(new Set(['2026-11-07']))
  }, 120_000)

  it('test_locked_account_cannot_publish', async () => {
    await enable_team(s)
    s.ctx.employees[0].webcake_eligible = false
    await s.send(); await s.process()
    expect((await s.q('SELECT * FROM crm_domain_webcakewebhookinbox'))[0].reason).toBe('permission_denied')
    expect(await count(s, 'SELECT * FROM crm_domain_order')).toBe(0)
  })
})
