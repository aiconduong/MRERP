// Port of crm_domain/test_ladipage.py (ADR-0109: LadiPage form deliveries on the Webcake URL + Team key).
// AdapterTests target ladipage.ts directly. LadiPageReceiveTests and LadiPageTileTests run on
// sim_ladipage.LadiPageSimulation, whose setUp is test_webcake_teams.TeamReceiverTests on
// test_webcake_api_configurations.ApiConfigurationTests on test_webcake_setup.SetupTests on WebhookTests: repeated
// here (vi.mock must sit in the test file) as in webcake_setup.test.ts. force_authenticate(token=ctx) -> the session
// bridge takes ctx as is; webcake_test.config / webcake_setup.config -> _impl.config; webcake_team_mapping.team_policy
// and webcake_sync.authorize are patched as in Python.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import * as ladipage from './ladipage.js'

const fx = vi.hoisted(() => ({ c: null as any, policy: null as any, ctx: null as any }))
vi.mock('../platform/identity.js', async orig => ({ ...await orig<any>(), sessionBridge: async (ctx: any) => {
  ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
  ctx.auth = structuredClone(fx.ctx)
} }))
vi.mock('./webcake_team_mapping.js', async orig => ({ ...await orig<any>(), team_policy: async () => fx.policy }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))
vi.mock('./automation_context.js', async orig => ({ ...await orig<any>(),
  automation_context: async () => structuredClone(fx.ctx), team_automation: async () => structuredClone(fx.ctx) }))

const { _impl } = await import('./webcake_test.js')
_impl.config = async () => fx.c
const { register } = await import('./urls.js')
const { ZONE } = await import('./webcake_setup.js')
const { key_digest } = await import('./webcake_dynamic.js')
const { process_pending } = await import('./webcake_webhook.js')
const { localDateOf } = await import('../../../core/src/extra/crm-webcake-c-time.js')
const { LadiPageSimulation, URL } = await import('./sim_ladipage.js')

// sim_ladipage.PAGES
const PAGES = {
  'den-ngu': 'https://denngu.mrecom.store/den-ngu-tre-em',
  sofa: 'https://sofa-xinh.ladi.site/sofa-mini',
  sach: 'https://sach.mrecom.store/combo-sach',
}

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

interface Case {
  t: CrmTestApp
  team: string
  shared: string
  c: Record<string, any>
  ctx: Record<string, any>
  today: string
  people: Record<string, any>
  sim: InstanceType<typeof LadiPageSimulation>
  ladipage(page: string, ads: string, choice: string, phone: string, minute: number, form?: string, name?: string, utm?: string): Promise<{ status: number; json: any }>
  process(): Promise<void>
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>
  get(path: string, query?: Record<string, unknown>): Promise<{ status: number; json: any; text: string }>
}

/** WebhookTests.setUp + SetupTests.setUp + ApiConfigurationTests.setUp + TeamReceiverTests.setUp + LadiPageSimulation.setUp */
async function setUp(): Promise<Case> {
  dir = mkdtempSync(join(tmpdir(), 'ladipage-'))
  const blacklist = join(dir, 'phone-blacklist.json')
  writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
  const page = randomUUID(), employee = randomUUID(), team = randomUUID()
  const c: Record<string, any> = { enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
    enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
    organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
    location: `https://example.com/preview/${page}/`,
    report_binding: { employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
      price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } } }
  const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
  // SetupTests
  c['dynamic_webhook_connections'] = true
  c['webhook_public_url'] = 'https://qa.example/api/v1/crm/webcake-test/receive/'
  ctx['employee_uuid'] = c.report_webhook.actor_uuid
  const owner = ctx.employees[0]
  Object.assign(owner, { name: 'QA A', code: 'QA_A', webcake_eligible: true })
  fx.c = c
  fx.ctx = ctx
  fx.policy = { profile: 'books_php_v1', version: 1, default_currency: 'PHP', product_aliases: {} }
  const t = await crmTestApp([register as (app: App) => void], { config: { extra: {
    WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_CONNECTION_KEYS_DIR: join(dir, 'keys'), CRM_ENV: 'test', WEBCAKE_ADS_ATTRIBUTION_ENABLED: '1' } } })
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  const day = localDateOf(new Date(), ZONE)
  // ApiConfigurationTests
  const created = await t.request('POST', '/api/v1/crm/webcake/setup/', { action: 'create', employee_uuid: owner.uuid, date_from: day })
  expect(created.status, created.text).toBe(200)
  const [anchor] = (await t.db.query<any>('SELECT * FROM crm_domain_webcakeemployeeconnection')).rows
  const shared = 'Bearer ' + 'synthetic-shared-'.repeat(4)
  c['shared_ads_pilots'] = [{ enabled: true, scope: 'team', anchor_connection: String(anchor.uuid),
    organization_id: anchor.organization_id, team_uuid: team, new_employee_report_from: day, key_digest: key_digest(shared.slice(7)) }]
  // TeamReceiverTests
  ctx['webcake_teams'] = structuredClone(ctx['teams'])
  for (const x of ctx['webcake_teams']) x['name'] ??= 'EDU'
  ctx['teams'] = structuredClone(ctx['webcake_teams'])
  ctx['write_teams'] = structuredClone(ctx['teams'])
  ctx['team_read_access'] = true
  const q = async (sql: string, params: unknown[] = []) => (await t.db.query(sql, params)).rows as any[]
  // LadiPageSimulation
  const sim = new LadiPageSimulation({
    team, shared, c, ctx,
    post: (url, body, headers) => t.request('POST', url, body, headers),
    process: async () => { for (let i = 0; i < 3; i++) await t.run(() => process_pending(c)) },
    query: q,
  })
  const qs = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString()
  return {
    t, team, shared, c, ctx, today: sim.today, people: sim.people, sim,
    ladipage: (...a) => sim.ladipage(...a),
    process: () => sim.process(),
    q,
    get: (path, query = {}) => t.request('GET', Object.keys(query).length ? `${path}?${qs(query)}` : path),
  }
}

describe('LadiPageReceiveTests', () => {
  let s: Case
  beforeEach(async () => { s = await setUp() })

  const accepted = () => s.q(`SELECT o.amount, o.currency, b.employee_uuid, src.details FROM crm_domain_webcakereportorder o
    JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id JOIN crm_domain_webcakesourceorder src ON src.id = o.source_id
    WHERE o.state = 'accepted'`)

  it('keeps the address of a LadiPage order, and a re-read of an older one without it is not a conflict', async () => {
    expect((await s.ladipage('sach', 'QA_A', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 5)).status).toBe(202)
    await s.process()
    const row = async () => (await s.q('SELECT payload, reason, state, receive_count FROM crm_domain_webcakewebhookinbox'))[0]
    expect((await row()).payload.address).toBe('Số 1, Quận 1')
    await s.q("UPDATE crm_domain_webcakewebhookinbox SET payload = payload - 'address'")
    expect((await s.ladipage('sach', 'QA_A', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 5)).status).toBeLessThan(300)
    const again = await row()
    expect([again.receive_count, again.reason === 'content_conflict']).toEqual([2, false])
  })

  it('joins the area parts of a LadiPage address in order', () => {
    const [p] = ladipage.to_webcake({ link: PAGES.sofa, ladi_form_id: 'F', province: 'Selangor', address: '12 Jalan A', city: 'Klang', zip: '41000' })
    expect(p!.address).toBe('12 Jalan A, Klang, Selangor, 41000')
    const [none] = ladipage.to_webcake({ link: PAGES.sofa, ladi_form_id: 'F' })
    expect('address' in none!).toBe(false)
  })

  it('test_allowed_order_goes_to_the_code_owner_of_that_page', async () => {
    expect((await s.ladipage('sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000005', 5)).status).toBe(202)
    await s.process()
    const orders = await accepted()
    expect(orders.length).toBe(1)
    const order = orders[0]
    expect([String(order.employee_uuid), PyDecimal.of(order.amount).eq(PyDecimal.of('899')), order.currency]).toEqual([s.people['TULT'].uuid, true, 'PHP'])
    expect(order.details['source_platform']).toBe('ladipage')
  })

  it('test_wrong_or_missing_key_is_refused_and_nothing_is_stored', async () => {
    const body = { link: PAGES.sofa, message_time: '26/11/2026 10:00:00', ladi_form_id: 'F', phone: '09171000001' }
    for (const header of [{}, { authorization: 'Bearer ' + 'wrong-key-'.repeat(5) }] as Record<string, string>[]) {
      expect((await s.t.request('POST', URL, body, header)).status).toBe(401)
    }
    expect(await s.q('SELECT 1 FROM crm_domain_webcakewebhookinbox')).toEqual([])
  })

  it('test_resend_of_the_same_submission_counts_once_and_urlencoded_works', async () => {
    for (const form of ['form', 'form', 'json']) {
      await s.ladipage('den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2, form)
    }
    await s.process()
    expect((await s.q('SELECT 1 FROM crm_domain_webcakewebhookinbox')).length).toBe(1)
    expect((await accepted()).length).toBe(1)
  })

  it('test_utm_links_are_one_page_and_platform_comes_from_the_click', async () => {
    await s.ladipage('den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1, 'json', 'Khách', 'gclid=g1')
    await s.ladipage('den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3, 'json', 'Khách', 'fbclid=f1')
    const rows = await s.q('SELECT page_id, platform FROM crm_domain_webcakewebhookinbox ORDER BY received_at')
    expect(new Set(rows.map(r => r.page_id)).size).toBe(1)
    expect(rows.map(r => r.platform)).toEqual(['google', 'facebook'])
  })

  it('test_customer_fields_are_never_read_as_an_ads_code', async () => {
    const r = await s.ladipage('sofa', '', 'Buy 1 = 899 PHP + Free shipping', '09171000009', 9, 'json', 'TULT')
    expect(r.status).toBe(202)
    await s.process()
    const rows = await s.q('SELECT reason FROM crm_domain_webcakewebhookinbox')
    expect(rows.map(x => x.reason)).toEqual(['ads_code_missing_excluded'])
  })

  it('test_missing_link_is_rejected_with_a_code', async () => {
    const r = await s.t.request('POST', URL, { ladi_form_id: 'F', phone: '09171000001', message_time: 'x' }, { authorization: s.shared })
    expect(r.status).toBe(400)
    expect(r.text).toContain('ladipage_missing_link')
  })

  it('test_ladipage_numbers_never_create_webcake_gaps', async () => {
    const { order_gaps } = await import('./webcake_rejections.js')
    for (const minute of [1, 2, 3]) {
      await s.ladipage('sach', 'LINHTX', 'Buy 1 Book = 499 PHP + 80 PHP Shipping', `0917100002${minute}`, minute)
    }
    const now = Date.now()
    const [first] = await s.q('SELECT organization_id FROM crm_domain_webcakewebhookinbox ORDER BY uuid LIMIT 1')
    const gaps = await s.t.run(() => order_gaps([first.organization_id], new Date(now - 3600_000), new Date(now + 3600_000)))
    expect(gaps['gaps']).toEqual([])
  })
})

describe('AdapterTests', () => {
  it('test_order_number_is_stable_19_digits_and_time_is_read', () => {
    const [a] = ladipage.to_webcake({ link: PAGES.sach + '?utm_source=x', message_time: '26/11/2026 10:05:00', ladi_form_id: 'F1', phone: '0917 100 001', name: 'A' })
    const [b] = ladipage.to_webcake({ link: PAGES.sach, message_time: '26/11/2026 10:05:00', ladi_form_id: 'F1', phone: '0917100001', name: 'A' })
    expect(a!.display_id).toBe(b!.display_id)
    expect([a!.display_id.length, a!.display_id[0]]).toEqual([19, '9'])
    expect(a!.page_id).toBe(b!.page_id)
    expect(a!.inserted_at.startsWith('2026-11-26T10:05:00+07:00')).toBe(true)
  })

  it('test_currency_is_taken_from_the_priced_choice_only_when_clear', () => {
    const [one] = ladipage.to_webcake({ link: PAGES.sofa, ladi_form_id: 'F', goi: 'Buy 1 = RM59 + Free shipping' })
    const [two] = ladipage.to_webcake({ link: PAGES.sofa, ladi_form_id: 'F', a: 'Buy 1 = RM59 + Free shipping', b: 'Buy 2 = 999 PHP + Free shipping' })
    expect(one!.currency).toBe('MYR')
    expect('currency' in two!).toBe(false)
  })

  it('test_shape_lists_names_never_values', () => {
    const names = ladipage.shape({ phone: '0917100001', name: 'Khách A', link: PAGES.sofa })
    expect(names).toEqual(['link', 'name', 'phone'])
    expect(String(names)).not.toContain('0917100001')
  })

  it('test_webcake_delivery_is_never_taken_for_ladipage', () => {
    expect(ladipage.is_ladipage({ display_id: 57120, link: 'x', message_time: 'y' })).toBe(false)
    expect(ladipage.is_ladipage({ ladi_form_id: 'F', link: PAGES.sofa })).toBe(true)
  })
})

describe('LadiPageTileTests', () => {
  // ADR-0109: the LadiPage tile of Cấu hình kết nối → Doanh số (orders and sales per page, per person).
  const path = '/api/v1/crm/webcake/manage/ladipage/'
  let s: Case
  beforeEach(async () => { s = await setUp() })

  async function fill() {
    for (const [page, ads, choice, phone, minute] of [
      ['den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1],
      ['den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2],
      ['den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3],
      ['sofa', 'TULT', 'Combo 3 = 1599 PHP + 80 PHP Shipping', '09171000004', 4]] as [string, string, string, string, number][]) {
      await s.ladipage(page, ads, choice, phone, minute)
    }
    await s.process()
  }

  const tile = (q: Record<string, unknown> = {}) => s.get(path, { team: s.team, date: s.today, ...q })

  it('test_orders_and_sales_per_page_per_person_with_rate_and_display', async () => {
    await fill()
    const r = await tile()
    expect(r.status, r.text).toBe(200)
    expect(r.json['orders']).toBe(4)
    const vnd = (php: number) => PyDecimal.of(String(php)).mul('398').mul('0.9').quantize('1').toFixedPy()
    const pages = Object.fromEntries(r.json['pages'].map((p: any) => [p['host'], p]))
    const den = pages['denngu.mrecom.store']
    expect([den['orders'], den['sales'], den['path'], den['state']]).toEqual([3, vnd(2297), '/den-ngu-tre-em', 'active'])
    expect(Object.fromEntries(den['people'].map((e: any) => [e['code'], [e['orders'], e['sales']]])))
      .toEqual({ LINHTX: [2, vnd(1698)], DUONG: [1, vnd(599)] })
    expect(pages['sofa-xinh.ladi.site']['people'][0]['sales']).toBe(vnd(1679)) // 1599 + 80 shipping
    expect(r.json['sales']).toBe(vnd(2297 + 1679))
    for (const secret of ['0917100000', 'Khách', 'Số 1, Quận 1']) expect(r.text).not.toContain(secret)
  })

  it('test_ladipage_pages_never_join_the_webcake_tree_or_counts', async () => {
    await fill()
    const listing = await s.get('/api/v1/crm/webcake/manage/')
    expect(listing.status, listing.text).toBe(200)
    const team = listing.json['teams'].find((x: any) => x['uuid'] === s.team)
    expect(team['ladipage_pages']).toBe(2)
    expect(team['pages']).toBe(0)
    const pages = await s.get('/api/v1/crm/webcake/manage/pages/', { team: s.team })
    expect(pages.json['count']).toBe(0)
  })

  it('test_other_team_is_refused_and_bad_date_is_a_400', async () => {
    expect((await tile({ team: randomUUID() })).status).toBe(403)
    expect((await tile({ date: '26/11' })).status).toBe(400)
  })

  it('test_a_page_without_orders_for_three_days_is_quiet', async () => {
    await fill()
    await s.t.db.query('UPDATE crm_domain_webcakesourceorder SET source_created_at = $1', [new Date(Date.now() - 5 * 86_400_000)])
    const r = await tile()
    expect(new Set(r.json['pages'].map((p: any) => p['state']))).toEqual(new Set(['quiet']))
  })
})

// Not in the Python suite: values checked against CPython 3.12 for the adapter's building blocks.
describe('ladipage adapter details', () => {
  it('page key drops query, fragment, user info and trailing slashes', () => {
    expect(ladipage.page_key('https://User@Sach.MRECOM.store//combo-sach//?utm=1#x')).toEqual(['sach.mrecom.store/combo-sach', 'https://sach.mrecom.store/combo-sach'])
    expect(ladipage.page_key('ftp://x/y')).toEqual([null, null])
    expect(ladipage.page_key(null)).toEqual([null, null])
  })

  it('order time reads epochs, ISO and the LadiPage formats; a future clock is not trusted', () => {
    const received = new Date('2026-11-26T04:00:00Z')
    const [epoch, ok] = ladipage.order_time('1764122700', received)
    expect(ok).toBe(true)
    expect(epoch.offset).toBe(420)
    const [iso] = ladipage.order_time('2026-11-26T02:00:00Z', received)
    expect([iso.h, iso.offset]).toEqual([2, 0])
    const [hm, ok2] = ladipage.order_time('10:05 26/11/2026', received)
    expect([hm.h, hm.mi, hm.offset, ok2]).toEqual([10, 5, 420, true])
    const [, future] = ladipage.order_time('2026-11-27 10:00:00', received)
    expect(future).toBe(false)
    const [, bad] = ladipage.order_time('31/02/2026 10:00:00', received)
    expect(bad).toBe(false)
  })

  it('page id is uuid5 of the URL namespace', () => {
    expect(ladipage.uuid5_url('python.org')).toBe('7af94e2b-4dd9-50f0-9c9a-8a48519bdef0')
    expect(ladipage.uuid5_url('ladipage:sach.mrecom.store/combo-sach')).toBe('b95917ed-bd49-5f94-9ae8-4ed4bad0af7d')
  })

  it('order number is the sha256 number of CPython', () => {
    expect(ladipage.order_number('F1', 'sach.mrecom.store/combo-sach', '0917 100 001', '26/11/2026 10:05:00')).toBe('9243644425075146980')
    expect(ladipage.order_number('', 'k', null, '2026-11-26T03:00')).toBe('9113085006883819352')
    const [p] = ladipage.to_webcake({ link: 'sach.mrecom.store', ladi_form_id: 'F' })
    expect(p).toBeNull()
  })
})

// sim_ladipage.LadiPageSimulation.test_simulation (Python runs it on purpose only; same fixture as above).
// Its "8 orders" dates from 26/11; since ADR-0122 (02/12) prod webcake_order_attribution counts the code MINH that
// names nobody of the Team for the Team under the code, so prod gives 9: the resend, the empty code and the fake
// phone still never count.
describe('LadiPageSimulation', () => {
  it('test_simulation (prod rules since ADR-0122)', async () => {
    const s = await setUp()
    const { total, rows } = await s.sim.test_simulation()
    expect(total, JSON.stringify(rows)).toBe(9)
    expect(rows.map(r => r[1]).sort()).toEqual([...Array(9).fill('form_submitted'), 'ads_code_missing_excluded', 'invalid_phone_auto_excluded'].sort())
    const minh = await s.q("SELECT reason FROM crm_domain_webcakewebhookinbox WHERE payload->'fields'->'radio'->>'ads' = 'MINH'")
    expect(minh.map(r => r.reason)).toEqual(['form_submitted'])
  })
})
