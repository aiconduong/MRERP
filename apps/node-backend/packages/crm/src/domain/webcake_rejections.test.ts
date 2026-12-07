// Port of test_webcake_rejections.py — ADR-0105: refused Webcake deliveries are logged (summary only) and shown in
// "Nhật ký nhận đơn". Python subclasses re-run their parents' tests; each test is ported once here.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { key_digest } from './webcake_dynamic.js'
import { WebcakeHistoryView } from './webcake_history.js'
import { WebcakeTestReceiveView } from './webcake_test.js'
import { WebcakeGapPullView, WebcakeRejectionLogView, WebcakeWorkspaceView, ZONE, gap_states, import_buffer, order_gaps } from './webcake_rejections.js'
import { localDateOf } from '../../../core/src/extra/crm-webcake-c-time.js'


const A = randomUUID(), B = randomUUID()
const RECEIVE = '/api/v1/crm/webcake-test/receive/'
const LOG = '/api/v1/crm/webcake/manage/rejections/'
const PULL = '/api/v1/crm/webcake/manage/rejections/pull/'
const WORKSPACES = '/api/v1/crm/webcake/manage/workspaces/'
const HISTORY = '/api/v1/crm/webcake/manage/history/'

/**
 * The Python tests patch identity.fetch_context, so a POST keeps the context as given. Here the ERP stub goes
 * through the bridge, which narrows `teams` to `write_teams` on a POST with Team read access: write_teams carries
 * the same Teams so both paths see the same context.
 */
function ctxOf(role: string, teams: string[], home: string | null = null): Record<string, any> {
  return {
    role, employee_uuid: randomUUID(), team_uuid: home ?? teams[0], team_read_access: true,
    teams: teams.map(t => ({ uuid: t, code: 'T' + t.slice(0, 4) })), employees: [],
    webcake_teams: teams.map(t => ({ uuid: t, name: 'Team ' + t.slice(0, 4) })),
    write_teams: teams.map(t => ({ uuid: t, code: 'T' + t.slice(0, 4) })),
  }
}

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tempDir = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); dirs.push(d); return d }

async function app(extra: Record<string, string> = {}): Promise<CrmTestApp> {
  return crmTestApp([a => {
    a.mount(RECEIVE, WebcakeTestReceiveView)
    a.mount(LOG, WebcakeRejectionLogView)
    a.mount(PULL, WebcakeGapPullView)
    a.mount(WORKSPACES, WebcakeWorkspaceView)
    a.mount(HISTORY, WebcakeHistoryView)
  }], { config: { extra } })
}

const rejections = (t: CrmTestApp) => t.db.query<any>('SELECT * FROM crm_domain_webcakedeliveryrejection').then(r => r.rows)

// ---------------- BackendRefusalTests (setUp = test_webcake_webhook.WebhookTests.setUp) ----------------

async function webhookSetUp() {
  const dir = tempDir('webhook-')
  const blacklist = join(dir, 'phone-blacklist.json')
  writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }))
  const page = randomUUID(), employee = randomUUID(), team = randomUUID()
  const c = {
    enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
      location: `https://example.com/preview/${page}/`,
      report_binding: { employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
        price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } },
    // Python patches webcake_test.config to return c; the Node config() reads the file and also checks these two.
    amount: '10000', currency: 'VND',
  }
  const configFile = join(dir, 'config.json')
  writeFileSync(configFile, JSON.stringify(c))
  const t = await app({ WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEST_CONFIG: configFile })
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  t.erp.context = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
  const payload = { display_id: 3, inserted_at: new Date().toISOString(), location: c.report_webhook.location,
    full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0 }
  const send = (token: string | null = null, changes: Record<string, unknown> = {}) =>
    t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + (token ?? c.token), 'x-request-id': 'trace-1' })
  return { t, c, payload, send }
}

describe('BackendRefusalTests', () => {
  it('test_bad_key_is_logged_once_per_order_without_customer_data', async () => {
    const { t, payload, send } = await webhookSetUp()
    const page = randomUUID()
    for (let i = 0; i < 3; i++) expect((await send('wrong-'.repeat(10), { page_id: page, display_id: 55681 })).status).toBe(401)
    const all = await rejections(t)
    expect(all).toHaveLength(1)
    const row = all[0]
    expect([row.reason, row.http_status, row.attempts, row.source]).toEqual(['bad_key', 401, 3, 'backend'])
    expect([String(row.page_id), row.display_id, row.trace_id]).toEqual([page, '55681', 'trace-1'])
    expect(row.size).toBeGreaterThan(0)
    const stored = JSON.stringify(Object.values(row))
    expect(stored).not.toContain(payload.phone_number)
    expect(stored).not.toContain(payload.full_name)
    expect(stored).not.toContain('wrong-')
  })

  it('test_invalid_request_is_logged_and_answer_unchanged', async () => {
    const { t, send } = await webhookSetUp()
    expect((await send(null, { location: 'https://wrong.example/' })).status).toBe(400)
    const all = await rejections(t)
    expect(all).toHaveLength(1)
    expect(all[0].reason).toBe('invalid_request')
  })

  it('test_accepted_and_duplicate_are_not_logged', async () => {
    const { t, send } = await webhookSetUp()
    expect((await send()).status).toBe(202)
    expect((await send()).status).toBe(200)
    expect(await rejections(t)).toEqual([])
  })
})

// ---------------- LogTests ----------------

async function logSetUp() {
  const folder = tempDir('buffer-')
  const t = await app({ WEBCAKE_BUFFER_REJECTED: folder })
  const env = {
    t, folder, ctx: ctxOf('leader', [A]),
    setCtx(ctx: Record<string, any>) { env.ctx = ctx; t.erp.context = ctx },
    page: '' as string,
  }
  t.erp.context = env.ctx
  const link = await t.run(() => create('WebcakeEmployeeConnection', { key_digest: 'd'.repeat(64), organization_id: '144218', team_uuid: A, policy: {} }))
  env.page = (await t.run(() => create('WebcakeConnectedPage', { page_id: randomUUID(), connection_id: link.uuid, name: 'halo (Duplicate)', config: {} }))).page_id
  return env
}
type LogEnv = Awaited<ReturnType<typeof logSetUp>>

let seq = 0
function buffer_file(env: LogEnv, display_id: string, size = 21904, page: string | null = null) {
  const body = { received_at: Date.now() / 1000, reason: 'too_large', status: 413, size, trace: 't',
    order: { page_id: page ?? env.page, display_id, inserted_at: '2026-11-22T06:01:58' } }
  writeFileSync(join(env.folder, `${process.hrtime.bigint()}${seq++}-${display_id}.json`), JSON.stringify(body), 'utf8')
}

const get = (env: LogEnv, params: Record<string, string> = {}) =>
  env.t.request('GET', LOG + '?' + new URLSearchParams({ team: A, ...params }).toString())

/** OrderGapTests.inbox: an accepted receipt received at 03:00 UTC today + minutes. */
async function inbox(env: LogEnv, number: number, minutes: number, org = '144218') {
  const base = new Date(); base.setUTCHours(3, 0, 0, 0)
  const when = new Date(base.getTime() + minutes * 60_000)
  await env.t.run(() => create('WebcakeWebhookInbox', { organization_id: org, page_id: env.page, display_id: String(number), payload: {},
    payload_hash: String(number), config_hash: 'c', state: 'accepted', reason: '', receive_count: 1, attempts: 0,
    received_at: when, last_received_at: when, team_uuid: A, source_day: when.toISOString().slice(0, 10) }))
}

describe('LogTests', () => {
  it('test_buffer_files_are_imported_once_with_team_and_deleted', async () => {
    const env = await logSetUp()
    buffer_file(env, '55522')
    expect(await env.t.run(() => import_buffer(env.folder))).toBe(1)
    expect(readdirSync(env.folder).filter(n => n.endsWith('.json'))).toEqual([])
    const all = await rejections(env.t)
    expect(all).toHaveLength(1)
    expect([all[0].reason, all[0].size, String(all[0].team_uuid), all[0].source]).toEqual(['too_large', 21904, A, 'buffer'])
  })

  it('test_leader_sees_own_team_and_recovered_orders', async () => {
    const env = await logSetUp()
    buffer_file(env, '55522')
    buffer_file(env, '55563')
    const at = new Date()
    await env.t.run(() => create('WebcakeWebhookInbox', { organization_id: '144218', page_id: env.page, display_id: '55563', payload: {},
      payload_hash: 'h', config_hash: 'c', state: 'accepted', reason: '', receive_count: 1, attempts: 0,
      received_at: at, last_received_at: at, team_uuid: A, source_day: localDateOf(at, ZONE) }))
    const r = await get(env)
    expect(r.status).toBe(200)
    expect([r.json.rejected, r.json.missing, r.json.recovered, r.json.received]).toEqual([2, 1, 1, 1])
    const rows = Object.fromEntries(r.json.results.map((x: any) => [x.display_id, x]))
    expect(rows['55522'].recovered_at).toBeNull()
    expect(rows['55563'].recovered_by).toBe('webhook')
    expect(rows['55522'].page_name).toBe('halo (Duplicate)')
    expect(r.headers['cache-control']).toBe('no-store, private')
  })

  it('test_unknown_page_only_for_ceo_and_other_team_hidden', async () => {
    const env = await logSetUp()
    buffer_file(env, '1', 21904, randomUUID())
    expect((await get(env)).json.rejected).toBe(0)
    env.setCtx(ctxOf('ceo', [A, B]))
    expect((await get(env)).json.rejected).toBe(1)
    expect((await get(env)).json.results[0].team_known).toBe(false)
    env.setCtx(ctxOf('leader', [B]))
    expect((await get(env)).status).toBe(403)
  })

  it('test_only_ceo_and_leader', async () => {
    const env = await logSetUp()
    for (const role of ['ads', 'viewer', 'accountant']) {
      env.setCtx(ctxOf(role, [A]))
      expect((await get(env)).status, role).toBe(403)
    }
  })
})

// ---------------- OrderGapTests ----------------

describe('OrderGapTests', () => {
  it('test_missing_late_and_history_numbers', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [101, 1], [103, 3], [104, 50], [106, 6], [107, 7]]) await inbox(env, number, minutes)
    await inbox(env, 999999, 2, 'other-workspace') // another workspace never widens the range
    const at = new Date()
    await env.t.run(() => create('WebcakeSourceOrder', { organization_id: '144218', source_id: randomUUID(), display_id: '105',
      source_created_at: at, source_updated_at: at, last_seen_at: at }))
    const r = await get(env)
    expect(r.status).toBe(200)
    expect([r.json.webcake_total, r.json.webcake_received, r.json.gap_missing]).toEqual([8, 6, 1])
    const gaps = Object.fromEntries(r.json.gaps.map((g: any) => [g.display_id, g]))
    expect(new Set(Object.keys(gaps))).toEqual(new Set(['102', '104', '105']))
    expect(gaps['102'].recovered_at).toBeNull()
    expect([gaps['104'].recovered_by, gaps['105'].recovered_by]).toEqual(['webhook', 'history'])
    expect(Date.parse(gaps['102'].from)).toBeLessThan(Date.parse(gaps['102'].to))
  })

  it('test_no_numbers_no_gaps', async () => {
    const env = await logSetUp()
    const r = await get(env)
    expect([r.json.gaps, r.json.gap_missing]).toEqual([[], 0])
  })
})

// ---------------- SenderDetailTests ----------------

describe('SenderDetailTests', () => {
  async function setUp() {
    const env = await logSetUp()
    const post = (body: Record<string, unknown>, key = 'wrong-'.repeat(10)) => env.t.request('POST', RECEIVE, body, { authorization: 'Bearer ' + key })
    return { env, post }
  }

  it('test_repeats_without_order_are_one_row_and_no_secret_or_customer_value_is_kept', async () => {
    const { env, post } = await setUp()
    const body = { full_name: 'Khach Hang', phone_number: '0912345678', address: '12 Le Loi' }
    for (let i = 0; i < 3; i++) expect((await post(body)).status).toBe(401)
    const all = await rejections(env.t)
    expect(all).toHaveLength(1)
    expect([all[0].attempts, all[0].key_hint.length]).toEqual([3, 4])
    expect(all[0].fields).toEqual(['full_name', 'phone_number', 'address'])
    const kept = JSON.stringify(Object.values(all[0]))
    for (const secret of ['Khach', '0912345678', 'Le Loi', 'wrong-']) expect(kept).not.toContain(secret)
  })

  it('test_ads_code_gives_team_and_staff_and_ad_gives_campaign', async () => {
    const { env, post } = await setUp()
    await env.t.run(() => create('WebcakeAdsIdentity', { key: 'ad:777', evidence: { campaign_name: 'LUYENEDU-VIT-FROZEN-21/11' },
      expires_at: new Date(Date.now() + 86_400_000) }))
    env.ctx.employees = [{ uuid: randomUUID(), code: 'LUYENEDU', name: 'Lương Thị Luyến', team_uuid: A }]
    await post({ display_id: 55681, fields: { ads: 'luyenedu' }, location: `https://www.webcake.me/preview/${randomUUID()}/?ad_id=777&fbclid=x` })
    const row = (await get(env)).json.results[0]
    expect([row.team_name, row.ads_code, row.ads_name]).toEqual(['Team ' + A.slice(0, 4), 'LUYENEDU', 'Lương Thị Luyến'])
    expect(row.campaign).toBe('LUYENEDU-VIT-FROZEN-21/11')
    expect(row.location).not.toContain('fbclid')
  })

  it('test_key_of_deleted_configuration_is_named', async () => {
    const { env, post } = await setUp()
    const old = 'old-key-'.repeat(6)
    const anchor = (await env.t.db.query<any>('SELECT uuid FROM crm_domain_webcakeemployeeconnection')).rows[0]
    await env.t.run(() => create('WebcakeApiConfiguration', { anchor_id: anchor.uuid, scope: 'team', name: 'CRM EDU cũ',
      key_digest: key_digest(old), request_id: randomUUID(), created_by: randomUUID(), date_from: localDateOf(new Date(), ZONE), deleted_at: new Date() }))
    await post({ note: 'x' }, old)
    const row = (await get(env)).json.results[0]
    expect([row.key_config, row.team_known]).toEqual(['CRM EDU cũ (đã xóa)', true])
  })

  it('test_only_ceo_names_a_connected_workspace', async () => {
    const { env } = await setUp()
    expect((await env.t.request('PUT', WORKSPACES, { organization_id: '144218', name: 'MR Quý group' })).status).toBe(403)
    env.setCtx(ctxOf('ceo', [A]))
    expect((await env.t.request('PUT', WORKSPACES, { organization_id: '999', name: 'x' })).status).toBe(400)
    expect((await env.t.request('PUT', WORKSPACES, { organization_id: '144218', name: ' MR  Quý group ' })).status).toBe(200)
    expect((await get(env)).json.workspace).toEqual({ organization_id: '144218', name: 'MR Quý group' })
  })
})

// ---------------- GapPullTests ----------------

const KEY = { organization_id: '144218', team_uuid: A, token: 'x'.repeat(40), enabled: true }

async function gapInbox(env: LogEnv, number: number, minutes: number, { org = '144218', state = 'accepted', reason = '', trace = 't' } = {}) {
  await inbox(env, number, minutes, org)
  await env.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET state = $2, reason = $3, last_trace_id = $4 WHERE display_id = $1', [String(number), state, reason, trace])
}

async function make_run(env: LogEnv, ids: string[], { state = 'done', rows = [] as string[], results = [] as any[], error = '' } = {}) {
  return env.t.run(() => create('WebcakeHistoryRun', { team_uuid: A, actor_uuid: randomUUID(), organization_id: '144218',
    date_from: localDateOf(new Date(), ZONE), until: new Date(), credential_revision: 'r', display_ids: ids,
    state, rows: rows.map(n => ({ display_id: n })), results, import_cursor: rows.length, error_code: error }))
}

const pull = (env: LogEnv, ids: unknown[], extra: Record<string, unknown> = {}) => env.t.request('POST', PULL, { team: A, display_ids: ids, ...extra })

/** patch('crm_domain.webcake_history.<name>', ...) for the duration of fn. */
async function patched<T>(changes: Record<string, (...args: any[]) => any>, fn: () => Promise<T>): Promise<T> {
  const { _hooks } = await import('./webcake_history.js') as any
  const saved: Record<string, any> = {}
  for (const [k, v] of Object.entries(changes)) { saved[k] = _hooks[k]; _hooks[k] = v }
  try { return await fn() } finally { Object.assign(_hooks, saved) }
}

describe('GapPullTests', () => {
  it('test_each_number_says_where_it_stands', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [103, 3], [106, 6], [107, 7]]) await gapInbox(env, number, minutes)
    await gapInbox(env, 102, 60, { state: 'pending', reason: 'suspected_duplicate', trace: 'history-x' })
    const run = await make_run(env, ['104', '105'], { rows: ['104'], results: [{ reason: 'page_unmapped' }] })
    await env.t.db.query('UPDATE crm_domain_webcakehistoryrun SET expected = 40 WHERE uuid = $1', [run.uuid])
    const r = await get(env)
    const gaps = Object.fromEntries(r.json.gaps.map((g: any) => [g.display_id, g]))
    expect(Object.fromEntries(Object.entries(gaps).map(([k, g]: [string, any]) => [k, g.state])))
      .toEqual({ 101: 'missing', 102: 'held', 104: 'other_team', 105: 'not_found' })
    expect([gaps['102'].recovered_by, gaps['102'].note]).toEqual(['history', 'Nghi trùng khách/ngày'])
    expect(r.json.gap_missing).toBe(1)
    expect(r.json.pull).toEqual({ configured: false, active: false, paused: false, run: null })
  })

  it('test_running_and_failed_pulls', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [104, 4]]) await gapInbox(env, number, minutes)
    await make_run(env, ['101'], { state: 'failed', error: 'auth_required' })
    await make_run(env, ['102'], { state: 'scanning' })
    const gaps = Object.fromEntries((await get(env)).json.gaps.map((g: any) => [g.display_id, g]))
    expect([gaps['101'].state, gaps['101'].note]).toEqual(['failed', 'Khóa đọc Webcake bị từ chối'])
    expect([gaps['102'].state, gaps['103'].state]).toEqual(['pulling', 'missing'])
    expect((await get(env)).json.pull.active).toBe(true)
  })

  it('test_pull_needs_key_open_numbers_and_rights', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [103, 3]]) await gapInbox(env, number, minutes)
    expect((await pull(env, ['101'])).status).toBe(400) // no read key
    await patched({ history_config: async () => KEY }, async () => {
      expect((await get(env)).json.pull.configured).toBe(true)
      expect((await pull(env, ['100'])).status).toBe(400) // already in the CRM
      expect((await pull(env, ['abc'])).status).toBe(400)
      const r = await pull(env, ['101', '102'])
      expect(r.status).toBe(202)
      const runs = (await env.t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun')).rows
      expect(runs).toHaveLength(1)
      expect([runs[0].display_ids, runs[0].state, runs[0].organization_id]).toEqual([['101', '102'], 'queued', '144218'])
      expect((await pull(env, ['101'])).status).toBe(400) // one run at a time
      await env.t.db.query('DELETE FROM crm_domain_webcakehistoryrun')
      env.setCtx(ctxOf('ads', [A]))
      expect((await pull(env, ['101'])).status).toBe(403)
      env.setCtx(ctxOf('leader', [B]))
      expect((await pull(env, ['101'])).status).toBe(403)
    })
    expect((await env.t.db.query('SELECT 1 FROM crm_domain_webcakehistoryrun')).rows).toEqual([])
  })

  it('test_pull_run_keeps_only_chosen_orders_and_imports_them', async () => {
    const env = await logSetUp()
    const history = await import('./webcake_history.js')
    const run = await make_run(env, ['72'], { state: 'queued' })
    const raw = ['71', '72', '73'].map(n => ({ display_id: n, page_id: randomUUID(), source_id: randomUUID() }))
    let imported = 0
    await patched({
      history_config: async () => KEY, revision: () => 'r', context: async () => env.ctx, fetch: async () => [raw, 3],
      sanitized: async (r: any) => ({ ...r }), classify: async (_run: any, r: any) => [{ reason: 'ready', display_id: r.display_id }, null, null],
      import_one: async () => { imported += 1; return { reason: 'imported' } },
    }, async () => {
      await env.t.run(() => history.process_history())
      let fresh = (await env.t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]
      expect(fresh.error_code).toBe('')
      expect([fresh.rows.map((r: any) => r.display_id), fresh.state, fresh.results.length]).toEqual([['72'], 'importing', 1])
      await env.t.run(() => history.process_history())
      fresh = (await env.t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]
      expect([fresh.state, imported]).toEqual(['done', 1])
    })
  })

  it('test_key_that_sees_nothing_keeps_numbers_open', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [102, 2]]) await gapInbox(env, number, minutes)
    await make_run(env, ['101']) // expected stays empty: the key read 0 orders that day
    const gap = (await get(env)).json.gaps[0]
    expect([gap.state, gap.note]).toEqual(['failed', 'Khóa đọc không thấy đơn nào trong ngày'])
  })

  it('test_refused_order_with_a_number_can_be_read_back', async () => {
    const env = await logSetUp()
    const at = new Date()
    await env.t.run(() => create('WebcakeDeliveryRejection', { reason: 'bad_key', http_status: 401, code: 'authentication_failed', size: 8090,
      page_id: env.page, display_id: '55681', team_uuid: A, source: 'backend', attempts: 12, first_seen_at: at, last_seen_at: at }))
    await env.t.run(() => create('WebcakeDeliveryRejection', { reason: 'bad_key', http_status: 401, code: 'authentication_failed', size: 140,
      team_uuid: A, source: 'backend', attempts: 12, first_seen_at: at, last_seen_at: at })) // no number: nothing to read back
    const row = (await get(env)).json.results[0]
    expect([row.display_id, row.state, row.state_label]).toEqual(['55681', 'missing', 'Chưa vào CRM'])
    await patched({ history_config: async () => KEY }, async () => {
      expect((await pull(env, ['55681'])).status).toBe(202)
    })
    const rows = Object.fromEntries((await get(env)).json.results.map((r: any) => [r.display_id, r]))
    expect([rows['55681'].state, rows[''].state]).toEqual(['pulling', ''])
  })
})

// ---------------- PullPauseTests ----------------

describe('PullPauseTests', () => {
  const control = (env: LogEnv, run: any, action: string) => patched({ history_config: async () => KEY, revision: () => 'r' },
    () => env.t.request('POST', HISTORY, { team_uuid: A, action, run_uuid: String(run.uuid) }))
  const setRun = (env: LogEnv, run: any, fields: Record<string, unknown>) => {
    const keys = Object.keys(fields)
    return env.t.db.query(`UPDATE crm_domain_webcakehistoryrun SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE uuid = $1`,
      [run.uuid, ...keys.map(k => (typeof fields[k] === 'object' ? JSON.stringify(fields[k]) : fields[k]))])
  }

  it('test_progress_of_reading_then_importing', async () => {
    const env = await logSetUp()
    const run = await make_run(env, ['72'], { state: 'scanning', rows: ['71', '72', '73'] })
    await setRun(env, run, { expected: 9, import_cursor: 0 })
    expect({ ...(await get(env)).json.pull.run, uuid: '' }).toEqual({ uuid: '', state: 'scanning', date: run.date_from,
      count: 1, phase: 'reading', done: 3, total: 9 })
    await setRun(env, run, { state: 'importing', rows: [{ display_id: '72' }], results: [{ reason: 'ready' }] })
    const p = (await get(env)).json.pull.run
    expect({ phase: p.phase, done: p.done, total: p.total }).toEqual({ phase: 'importing', done: 0, total: 1 })
  })

  it('test_pause_keeps_place_blocks_new_pull_and_resume_goes_on', async () => {
    const env = await logSetUp()
    for (const [number, minutes] of [[100, 0], [103, 3]]) await gapInbox(env, number, minutes)
    const run = await make_run(env, ['101'], { state: 'scanning', rows: ['99'] })
    await setRun(env, run, { import_cursor: 0 })
    const r = await control(env, run, 'pause')
    expect([r.status, r.json.state]).toEqual([200, 'paused'])
    const data = (await get(env)).json
    expect([data.pull.active, data.pull.paused]).toEqual([false, true])
    expect(Object.fromEntries(data.gaps.map((g: any) => [g.display_id, g.state]))).toEqual({ 101: 'paused', 102: 'missing' })
    await patched({ history_config: async () => KEY }, async () => {
      expect((await pull(env, ['102'])).status).toBe(400) // one open run at a time, paused included
    })
    const history = await import('./webcake_history.js')
    expect(await env.t.run(() => history.process_history())).toBe(false) // the worker skips a paused run
    expect((await control(env, run, 'pause')).status).toBe(400)
    expect((await control(env, run, 'resume')).json.state).toBe('scanning')
    await setRun(env, run, { state: 'paused', rows: [{ display_id: '101' }], results: [{ reason: 'ready' }] })
    expect((await control(env, run, 'resume')).json.state).toBe('importing')
    env.setCtx(ctxOf('leader', [B]))
    expect((await control(env, run, 'pause')).status).toBe(403)
    expect((await env.t.db.query<any>('SELECT state FROM crm_domain_webcakehistoryrun')).rows.map(x => x.state)).toEqual(['importing'])
  })

  it('test_pause_during_a_page_read_drops_that_page', async () => {
    const env = await logSetUp()
    const history = await import('./webcake_history.js')
    const run = await make_run(env, ['72'], { state: 'queued' })
    await patched({
      history_config: async () => KEY, revision: () => 'r', context: async () => env.ctx,
      fetch: async () => {
        await env.t.db.query("UPDATE crm_domain_webcakehistoryrun SET state = 'paused' WHERE uuid = $1", [run.uuid])
        return [[{ display_id: '72', page_id: randomUUID(), source_id: randomUUID() }], 1]
      },
      sanitized: async (r: any) => ({ ...r }), classify: async () => [{ reason: 'ready' }, null, null],
    }, () => env.t.run(() => history.process_history()))
    const fresh = (await env.t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]
    expect([fresh.state, fresh.rows, fresh.next_page, fresh.error_code]).toEqual(['paused', [], 1, ''])
  })
})

// ---------------- Cases of other Python files that need the whole LadiPage / Sheet pipeline ----------------
// test_ladipage.py::test_ladipage_numbers_never_create_webcake_gaps and test_sheet_backfill.py::
// test_the_skipped_number_of_an_added_order_leaves_the_list stay todo in their own ports (they need sim_ladipage and
// test_webcake_sweep); the same rules are checked here on synthetic receipts.

describe('gaps on synthetic receipts', () => {
  it('order numbers that are not plain Webcake numbers (LadiPage) never create gaps', async () => {
    const env = await logSetUp()
    const at = new Date()
    for (const minute of [1, 2, 3]) {
      await env.t.run(() => create('WebcakeWebhookInbox', { organization_id: '144218', page_id: env.page, display_id: `LP-F${minute}-${randomUUID().slice(0, 8)}`,
        payload: {}, payload_hash: 'lp' + minute, config_hash: 'c', state: 'accepted', reason: '', received_at: new Date(at.getTime() + minute * 60_000),
        last_received_at: at, team_uuid: A, source_day: localDateOf(at, ZONE) }))
    }
    const gaps = await env.t.run(() => order_gaps(['144218'], new Date(at.getTime() - 3_600_000), new Date(at.getTime() + 3_600_000)))
    expect(gaps.gaps).toEqual([])
  })

  it('a skipped number whose order the Sheet added leaves the list (one Sheet order per number)', async () => {
    const env = await logSetUp()
    const at = new Date(Date.now() - 45 * 60_000)
    const day = localDateOf(at, ZONE)
    await env.t.run(() => create('WebcakeWebhookInbox', { organization_id: '144218', page_id: env.page, display_id: 'sheet-1', payload: { inserted_at: at.toISOString() },
      payload_hash: 's', config_hash: 'c', state: 'pending', reason: 'received', last_trace_id: 'sheet-abc', received_at: new Date(), last_received_at: new Date(),
      team_uuid: A, source_day: day }))
    const gaps: Record<string, any>[] = [
      { display_id: '59633', from: new Date(at.getTime() - 30_000), to: new Date(at.getTime() + 20_000), recovered_at: null, recovered_by: null },
      { display_id: '59727', from: new Date(at.getTime() + 3_600_000), to: new Date(at.getTime() + 3_780_000), recovered_at: null, recovered_by: null },
    ]
    await env.t.run(() => gap_states(gaps, ['144218'], A, day, {}))
    expect(gaps.map(g => [g.state, g.state_label])).toEqual([['sheet', 'Đã bổ sung từ Sheet'], ['missing', 'Chưa vào CRM']])
  })
})
