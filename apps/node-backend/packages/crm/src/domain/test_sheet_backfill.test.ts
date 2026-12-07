// Port of crm_domain/test_sheet_backfill.py.
// ADR-0119 (user 01/12/2026): "các đơn đã nằm trong sheet nhưng CRM không nhận được (lỗi, bị từ chối, chưa gắn
// webhook) đều phải được cộng tự động doanh số và ghi nhận đơn cho nhân sự đó".
//
// The Python class borrows its setUp from test_webcake_sweep.SweepTests (not in the prod image) and patches
// sheet_backfill.read_sheet / google_source. Here the Google reader (google_ads.read) is replaced instead and the
// Team's Google key is a GoogleAdsConnection row with the same source id and service account. The Team key
// (receiver) is the Team inbox connection webcake_teams.unassigned_owner creates (no employee, team_receiver policy),
// attribution is on (WEBCAKE_ADS_ATTRIBUTION_ENABLED=1) and automation_context answers with the test ctx (Python
// patches webcake_sync.authorize). webcake_manage.require_connections and webcake_teams.require_team are replaced by
// line-for-line copies of their Python functions; webcake_reconcile.team_actor answers None. The Webcake sweep
// (webcake_sweep) is not ported: its test stays todo.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type App, permissionDenied } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const reader = vi.hoisted(() => ({ rows: [] as unknown[], fail: null as string | null, calls: [] as unknown[][], ctx: null as any }))

vi.mock('./google_ads.js', () => {
  const MESSAGES: Record<string, string> = { network: 'network', sheet_permission: 'x', invalid_data: 'x' }
  class ReaderError extends Error {
    code: string
    constructor(code: string) { super(code); this.code = code }
  }
  return {
    MESSAGES, ReaderError,
    read: async (...args: unknown[]) => {
      reader.calls.push(args)
      if (reader.fail) throw new ReaderError(reader.fail)
      return { title: 'T12 EDU', rows: reader.rows, revision: 'a'.repeat(64) }
    },
    sync_payload: async () => null,
  }
})
vi.mock('./automation_context.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, automation_context: async () => structuredClone(reader.ctx), team_automation: async () => structuredClone(reader.ctx) }
})
vi.mock('./webcake_sync.js', async (importOriginal) => ({ ...await importOriginal<any>(), authorize: async () => structuredClone(reader.ctx) }))
vi.mock('./webcake_reconcile.js', async (importOriginal) => ({ ...await importOriginal<any>(), team_actor: async () => null }))
const sb = await import('./sheet_backfill.js')
const { WebcakeTestReceiveView, _impl } = await import('./webcake_test.js')
const { key_digest } = await import('./webcake_dynamic.js')
const RECEIVE = '/api/v1/crm/webcake-test/receive/'

const SHEET = '1dSvudM6wxB7I5IcKQElebYa4TQE7De39hWU2JkgBbA8'
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit?pli=1&gid=0#gid=0`
const URL_ = 'https://www.hdglab1137.online/Usb-Sketchup?utm_source=QA_A-VIT-SKETCHUP+LIBRARY+USB-30.11'
const BASE = '/api/v1/crm/webcake/manage/'

/** dt.astimezone(ZONE).strftime('%Y-%m-%d %H:%M:%S') */
function vn(dt: Date): string {
  return new Date(dt.getTime() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')
}

describe('SheetBackfillTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string
  const sheet_url = BASE + 'sheets/'

  let owner: Record<string, any>
  let receiver: Record<string, any>
  let c: Record<string, any>
  const SHARED = 'synthetic-shared-'.repeat(4)

  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sheet-backfill-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
    t = await crmTestApp([(app: App) => {
      app.mount(BASE + 'sheets/', sb.SheetSourcesView)
      app.mount(BASE + 'sheets/<uuid:uuid>/', sb.SheetSourceView)
      app.mount(RECEIVE, WebcakeTestReceiveView)
    }], { config: { extra: { WEBCAKE_ADS_ATTRIBUTION_ENABLED: '1', CRM_ENV: 'test', WEBCAKE_BLACKLIST_PATH: blacklist } } })
    t.rt.now = () => new Date('2026-12-02T05:00:00Z')
    await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
    team = randomUUID()
    const teams = [{ uuid: team, code: 'EDU', name: 'EDU' }]
    owner = { uuid: randomUUID(), team_uuid: team, name: 'QA A', code: 'QA_A', webcake_eligible: true }
    ctx = { role: 'leader', employee_uuid: randomUUID(), display_name: 'Leader QA', team_uuid: team, teams, write_teams: teams, webcake_teams: teams,
      team_read_access: true, employees: [owner] }
    reader.ctx = ctx
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    reader.rows = []
    reader.fail = null
    reader.calls = []
    // WebhookTests' synthetic configuration (its static page is never used here) + dynamic Team keys.
    const static_page = randomUUID()
    c = { enabled: true, token: 'synthetic-'.repeat(10), dynamic_webhook_connections: true, report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'org-qa', actor_uuid: ctx.employee_uuid, team_uuid: team, location: `https://example.com/preview/${static_page}/`,
      report_binding: { employee_uuid: owner.uuid, employee_code: 'QA_A', page_id: static_page, currency: 'VND', price_mode: 'source',
        verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } } }
    _impl.config = async () => c // patch('crm_domain.webcake_test.config')
    await t.run(async () => {
      // The Team key (receiver: the Team inbox, no employee) and the Google key the Sheet is shared with.
      receiver = await create('WebcakeEmployeeConnection', { organization_id: 'org-qa', team_uuid: team, employee_uuid: null,
        key_digest: key_digest(SHARED), policy: {
          enabled: true, publish_enabled: true, verified_form_submitted: true, organization_id: 'org-qa', team_uuid: team,
          actor_uuid: ctx.employee_uuid, source_timezone: 'Asia/Ho_Chi_Minh', team_receiver: true, dynamic_page: true,
          report_binding: { employee_uuid: null, employee_code: '', currency: 'VND', price_mode: 'source',
            date_from: '2026-12-01', new_orders_from: '2026-12-01T00:00:00+07:00', reporting_enabled: true } } })
      await create('GoogleAdsConnection', { team_uuid: team, source_id: 'gteam-0123456789ab', identity: 'crm-reader@x.iam.gserviceaccount.com' })
    })
  })

  const inbox = async () => (await t.db.query<any>('SELECT * FROM crm_domain_webcakewebhookinbox ORDER BY received_at')).rows
  const source = async () => (await t.db.query<any>('SELECT * FROM crm_domain_webcakesheetsource')).rows[0]

  function row(at: Date, { phone = '639171110050', code = 'QA_A', option = 'Buy Combo 2 Books = 1199 PHP + Freeship', url = URL_ } = {}) {
    return [vn(at), 'QA Khách', phone, 'Purok 1', 'Rizal', 'Tanay', 'Sampaloc', '63', option, 'SKETCHUP LIBRARY USB', code, phone, url]
  }

  async function add_sheet() {
    const r = await t.request('POST', sheet_url, { team, link: LINK })
    expect(r.status, r.text).toBe(201)
    return (await t.db.query('SELECT * FROM crm_domain_webcakesheetsource')).rows[0]
  }

  const minutesAgo = (n: number) => new Date(t.rt.now!().getTime() - n * 60_000)

  it('test_a_sheet_order_the_crm_never_received_is_added_for_the_person_of_its_ads_code', async () => {
    const at = minutesAgo(45)
    reader.rows = [['Thời gian', 'Tên'], row(at)]
    let src = await add_sheet()
    expect([src.gid, src.title, src.rows_seen]).toEqual(['0', 'T12 EDU', 1])
    expect(await t.run(() => sb.auto_backfill())).toBe(true)
    const receipts = await inbox()
    expect(receipts.length).toBe(1)
    const receipt = receipts[0]
    expect(receipt.last_trace_id.startsWith('sheet-')).toBe(true)
    expect(receipt.payload['fields']['radio']['ads']).toBe('QA_A')
    expect(receipt.payload['company_sheet']['spreadsheet_id']).toBe(SHEET)
    expect(receipt.next_attempt_at).not.toBeNull() // then the normal webhook rules (code -> person, price)
    const page = (await t.db.query<any>('SELECT * FROM crm_domain_webcakeconnectedpage WHERE page_id = $1', [receipt.page_id])).rows[0]
    expect(page.connection_id).toBe(receiver.uuid) // joins the Team key like a new Webcake page
    src = await source()
    expect([src.added_today, src.last_error]).toEqual([1, ''])
    expect((await t.db.query("SELECT 1 FROM crm_domain_webcakehistoryrun WHERE state <> 'sheet'")).rows).toEqual([])
    // Next round: the same row is the CRM's own order now, never added twice.
    // patch('crm_domain.sheet_backfill.EVERY', timedelta(0)) -> the clock moves past EVERY (the row stays in the window).
    const later = new Date(t.rt.now!().getTime() + 11 * 60_000)
    t.rt.now = () => later
    expect(await t.run(() => sb.auto_backfill())).toBe(true)
    expect((await inbox()).length).toBe(1)
  })

  it('test_the_added_order_counts_for_the_person_with_the_price_of_the_chosen_option', async () => {
    // TRUNGHM 01/12 (#59633): combo chosen on the form = 1699 PHP, the code on the form owns the sale.
    const { process_pending } = await import('./webcake_webhook.js')
    const { payload: order_payload } = await import('./views.js')
    reader.rows = [row(minutesAgo(45), { option: 'Buy Combo: 1 SketchUp Library USB + 1 Book = 1699 PHP, Free Shipping' })]
    await add_sheet(); await t.run(() => sb.auto_backfill())
    const [receipt] = await inbox()
    await t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $2 WHERE uuid = $1', [receipt.uuid, new Date(t.rt.now!().getTime() - 1000)])
    await t.run(() => process_pending(c))
    const after = (await inbox())[0]
    expect(after.state, after.reason).toBe('accepted')
    const orders = (await t.db.query<any>('SELECT * FROM crm_domain_order')).rows
    expect(orders.length).toBe(1)
    const order = orders[0]
    expect(String(order.employee_uuid)).toBe(owner.uuid)
    const report = (await t.db.query<any>('SELECT amount FROM crm_domain_webcakereportorder WHERE order_id = $1', [order.uuid])).rows[0]
    expect(Number(report.amount)).toBe(1699)
    expect((await t.run(() => order_payload(order, ctx)))['source_platform']).toBe('Sheet')
  })

  it('test_the_skipped_number_of_an_added_order_leaves_the_list', async () => {
    const { gap_states } = await import('./webcake_rejections.js')
    const at = minutesAgo(45)
    reader.rows = [row(at)]
    await add_sheet(); await t.run(() => sb.auto_backfill())
    const [receipt] = await inbox()
    const plus = (ms: number) => new Date(at.getTime() + ms)
    const gaps: Record<string, any>[] = [
      { display_id: '59633', from: plus(-30_000), to: plus(20_000), recovered_at: null, recovered_by: null },
      { display_id: '59727', from: plus(3600_000), to: plus(3600_000 + 180_000), recovered_at: null, recovered_by: null },
    ]
    await t.run(() => gap_states(gaps, new Set([receipt.organization_id]), team, receipt.source_day, {}))
    expect(gaps.map(g => [g.state, g.state_label])).toEqual([['sheet', 'Đã bổ sung từ Sheet'], ['missing', 'Chưa vào CRM']])
  })

  it('test_an_order_webcake_already_sent_is_not_added_again', async () => {
    const page_id = randomUUID()
    const sent = { display_id: 3, inserted_at: new Date().toISOString(), location: `https://www.webcake.me/preview/${page_id}/`, page_id,
      full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: null, shipping_fee: 0, currency: 'PHP',
      fields: { radio: { ads: 'QA_A', pick: 'Buy Combo 2 Books = 1199 PHP + Freeship' } } }
    const r = await t.request('POST', RECEIVE, sent, { authorization: 'Bearer ' + SHARED })
    expect(r.status, r.text).toBe(202)
    const [got] = await inbox()
    const at = minutesAgo(45)
    got.payload['inserted_at'] = vn(at) // Webcake sends Vietnam time without a zone
    await t.db.query('UPDATE crm_domain_webcakewebhookinbox SET payload = $2::jsonb WHERE uuid = $1', [got.uuid, JSON.stringify(got.payload)])
    reader.rows = [row(new Date(at.getTime() + 1000), { phone: got.payload['phone_number'] })]
    await add_sheet(); await t.run(() => sb.auto_backfill())
    expect((await inbox()).length).toBe(1)
    const audit = (await t.db.query<any>("SELECT after FROM crm_domain_audit WHERE action = 'sheet_backfill.read'")).rows
    expect(audit.length).toBe(1)
    expect(audit[0].after['outcome']).toEqual({ in_crm: 1 })
  })

  it('test_the_last_30_minutes_wait_for_webcake', async () => {
    reader.rows = [row(minutesAgo(5))]
    await add_sheet(); await t.run(() => sb.auto_backfill())
    expect(await inbox()).toEqual([])
  })

  it('test_a_code_of_no_team_person_is_not_added', async () => {
    // Same rule as a Webcake order (THANHNN without an ERP profile stays as it is).
    reader.rows = [row(minutesAgo(45), { code: 'THANHNN' })]
    await add_sheet(); await t.run(() => sb.auto_backfill())
    expect(await inbox()).toEqual([])
  })

  it.todo('test_webcake_sweep_later_does_not_count_a_sheet_order_twice (needs webcake_sweep, not ported)')

  it('test_link_is_checked_and_only_leaders_of_the_team_add_it', async () => {
    const bad = await t.request('POST', sheet_url, { team, link: 'https://example.com/x' })
    expect(bad.status).toBe(400)
    reader.rows = [['a', 'b', 'c']]
    const layout = await t.request('POST', sheet_url, { team, link: LINK })
    expect(layout.status).toBe(400)
    expect(layout.text).toContain('mẫu cột')
    ctx.role = 'ads'
    reader.rows = [row(t.rt.now!())]
    expect((await t.request('POST', sheet_url, { team, link: LINK })).status).toBe(403)
    expect((await t.db.query('SELECT 1 FROM crm_domain_webcakesheetsource')).rows).toEqual([])
  })

  it('test_status_names_the_service_account_and_removal_keeps_orders', async () => {
    reader.rows = [row(minutesAgo(45))]
    const src = await add_sheet(); await t.run(() => sb.auto_backfill())
    const data = (await t.request('GET', `${sheet_url}?team=${team}`)).json
    expect(data['service_account']).toBe('crm-reader@x.iam.gserviceaccount.com')
    expect(data['sources'][0]['added_today']).toBe(1)
    const r = await t.request('DELETE', `${sheet_url}${src.uuid}/`)
    expect([r.status, r.json['sources']]).toEqual([200, []])
    expect((await inbox()).length).toBe(1)
  })

  it('test_a_sheet_not_shared_is_reported_on_the_row', async () => {
    reader.rows = [row(minutesAgo(45))]
    const src = await add_sheet()
    reader.fail = 'sheet_permission'
    await t.run(() => sb.auto_backfill())
    const after = (await t.db.query('SELECT last_error FROM crm_domain_webcakesheetsource WHERE uuid = $1', [src.uuid])).rows[0]
    expect(after.last_error).toBe('sheet_permission')
    const data = (await t.request('GET', `${sheet_url}?team=${team}`)).json
    expect(data.sources[0].error).toContain('Người xem')
  })
})

describe('sheet_backfill (node port checks)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string
  const sheet_url = BASE + 'sheets/'

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => {
      app.mount(sheet_url, sb.SheetSourcesView)
      app.mount(sheet_url + '<uuid:uuid>/', sb.SheetSourceView)
    }])
    t.rt.now = () => new Date('2026-12-02T05:00:00.123Z')
    team = randomUUID()
    const teams = [{ uuid: team, code: 'EDU', name: 'EDU' }]
    ctx = { role: 'ceo', employee_uuid: randomUUID(), team_uuid: team, teams, write_teams: teams, webcake_teams: teams, employees: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    reader.rows = []
    reader.fail = null
    reader.calls = []
    await t.run(() => create('GoogleAdsConnection', { team_uuid: team, source_id: 'gteam-0123456789ab', identity: 'crm-reader@x.iam.gserviceaccount.com' }))
  })

  it('parse_link reads the id and the tab and refuses other links', () => {
    expect(sb.parse_link(`  ${LINK}  `)).toEqual([SHEET, '0'])
    expect(sb.parse_link(`https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=123456`)).toEqual([SHEET, '123456'])
    expect(() => sb.parse_link('https://example.com/x')).toThrow(ApiError)
    expect(() => sb.parse_link(null)).toThrow(ApiError)
  })

  it('build gives the Webcake history shape with stable ids', () => {
    const src = { spreadsheet_id: SHEET, gid: '0', title: 'T12 EDU' }
    const r = ['2026-12-01 10:00:05', 'QA', '639171110050', 'Purok 1', 'Rizal', 'Tanay', '', '63', 'Buy 1 = 699 PHP', 'USB', 'qa_a', '', URL_]
    const item = sb.build(src, r, 'PHP')
    expect(Object.keys(item)).toEqual(['source_id', 'page_id', 'display_id', 'page_name', 'created', 'amount', 'known_test', 'details'])
    expect(item.created).toBe('2026-12-01T10:00:05+07:00')
    expect(item.page_name).toBe('Sheet · www.hdglab1137.online/Usb-Sketchup')
    expect(item.display_id).toMatch(/^sheet-[0-9a-f]{12}$/)
    expect(item.details.fields).toEqual({ radio: { radio_input_1: 'Buy 1 = 699 PHP', ads: 'QA_A', product_name: 'USB' } })
    expect(item.details.address).toBe('Purok 1, Tanay, Rizal')
    expect(item.details.location).toBe(URL_)
    expect(item.details.updated_at).toBe('2026-12-01T10:00:05+07:00')
    expect(item.details.company_sheet).toEqual({ spreadsheet_id: SHEET, gid: '0', title: 'T12 EDU' })
    expect(sb.build(src, r, 'PHP')).toEqual(item)
    const none = sb.build(src, [...r.slice(0, 12), 'http://x.test/a'], 'PHP')
    expect(none.page_name).toBe('Sheet · không có link')
    expect(none.details.location).toBe('')
  })

  it('order_rows needs the template and when() reads Vietnam time', () => {
    expect(() => sb.order_rows([['Thời gian'], []])).toThrow(ApiError)
    const ok = ['2026-12-01 10:00:05', '', '639171110050', '', '', '', '', '', '', '', 'QA_A']
    expect(sb.order_rows([['Thời gian'], ok, 'x'])).toEqual([ok])
    expect(() => sb.order_rows([ok, ['2026-12-01 10:00:05', '', 'none', '', '', '', '', '', '', '', 'QA_A'], ['2026-12-01 10:00:05']])).toThrow(ApiError)
    expect(() => sb.when('2026-13-01 10:00:00')).toThrow()
  })

  it('a blacklist tab is mirrored, guarded against an accidental clear and audited by counts only', async () => {
    reader.rows = [['639171110050'], ['09171110051'], ['9.27E+09'], ['text'], ['0917 111 0052']]
    const r = await t.request('POST', sheet_url, { team, link: LINK, kind: 'blacklist' })
    expect(r.status, r.text).toBe(201)
    expect(r.json.sources[0]).toMatchObject({ kind: 'blacklist', kind_label: 'Danh sách đen', rows_seen: 3, error: '', last_error: '' })
    const keys = async () => (await t.db.query('SELECT key FROM crm_domain_teamphoneblock ORDER BY key')).rows.map((x: any) => x.key)
    expect(await keys()).toEqual(['9171110050', '9171110051', '9171110052'])
    // Next read keeps one number only: less than half, the old list stays.
    reader.rows = [['639171110050']]
    t.rt.now = () => new Date('2026-12-02T05:20:00Z')
    expect(await t.run(() => sb.auto_blacklist())).toBe(true)
    expect(await keys()).toEqual(['9171110050', '9171110051', '9171110052'])
    const src = (await t.db.query('SELECT * FROM crm_domain_webcakesheetsource')).rows[0]
    expect(src.last_error).toBe('blacklist_guard')
    reader.rows = [['639171110050'], ['09171110051']]
    t.rt.now = () => new Date('2026-12-02T05:40:00Z')
    expect(await t.run(() => sb.auto_blacklist())).toBe(true)
    expect(await keys()).toEqual(['9171110050', '9171110051'])
    const audits = (await t.db.query(`SELECT action, after FROM crm_domain_audit ORDER BY created_at, action`)).rows
    expect(audits.map((a: any) => a.action)).toEqual(['sheet_backfill.source_saved', 'team_blacklist.synced', 'team_blacklist.guarded', 'team_blacklist.synced'])
    expect(audits[1].after).toEqual({ team_uuid: team, added: 3, removed: 0, total: 3 })
    expect(audits[3].after).toEqual({ team_uuid: team, added: 0, removed: 1, total: 2 })
    expect(audits.find((a: any) => a.action === 'team_blacklist.guarded').after).toEqual({ team_uuid: team, read: 1, kept: 3 })
    expect(JSON.stringify(audits)).not.toContain('917111')
    // Not due again within 10 minutes.
    expect(await t.run(() => sb.auto_blacklist())).toBe(false)
  })

  it('a blacklist tab without numbers in column A is refused', async () => {
    reader.rows = [['Tên'], ['x']]
    const r = await t.request('POST', sheet_url, { team, link: LINK, kind: 'blacklist' })
    expect(r.status).toBe(400)
    expect(r.json).toEqual({ code: 'blacklist_layout', detail: 'Tab danh sách đen không có số điện thoại ở cột A. Cần cột A là số điện thoại.' })
  })

  it('a cost Sheet is saved without the order template; removal answers the remaining list', async () => {
    reader.rows = [['Ngày', 'TK'], ['01/12', 'act_123456789012345'], ['', '']]
    const r = await t.request('POST', sheet_url, { team, link: LINK, kind: 'costs' })
    expect(r.status, r.text).toBe(201)
    const s = r.json.sources[0]
    expect(Object.keys(s)).toEqual(['uuid', 'kind', 'kind_label', 'spreadsheet_id', 'gid', 'title', 'enabled', 'last_ok_at', 'last_error', 'error', 'rows_seen', 'added_today', 'link'])
    expect(s).toMatchObject({ kind: 'costs', title: 'T12 EDU', rows_seen: 2, last_ok_at: '2026-12-02T05:00:00.123000Z', link: `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0` })
    expect(r.json.service_account).toBe('crm-reader@x.iam.gserviceaccount.com')
    expect(r.headers['cache-control']).toBe('no-store')
    expect((await t.request('POST', sheet_url, { team, link: LINK, kind: 'costs' })).status).toBe(200)
    const gone = await t.request('DELETE', `${sheet_url}${s.uuid}/`)
    expect([gone.status, gone.json.sources]).toEqual([200, []])
    const missing = await t.request('DELETE', `${sheet_url}${s.uuid}/`)
    expect([missing.status, missing.json]).toEqual([400, { detail: 'Không tìm thấy Sheet.' }])
  })

  it('a Team without its Webcake key is reported as no_team_key', async () => {
    reader.rows = [['2026-12-02 10:00:00', '', '639171110050', '', '', '', '', '', '', '', 'QA_A']]
    await t.request('POST', sheet_url, { team, link: LINK })
    expect(await t.run(() => sb.auto_backfill())).toBe(true)
    expect((await t.db.query('SELECT last_error FROM crm_domain_webcakesheetsource')).rows[0].last_error).toBe('no_team_key')
  })
})
