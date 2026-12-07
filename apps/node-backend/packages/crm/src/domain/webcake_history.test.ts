// webcake_history tests. The Python suite has no test file of its own for this module: its tests live in
// test_webcake_rejections.py (GapPullTests / PullPauseTests), which patch webcake_history's module globals
// (history_config, revision, context, fetch, sanitized, classify, import_one); here `_hooks` is patched instead.
// webcake_manage (require_connections) is not ported yet and is replaced by a line-for-line copy of its Python.
// test_pause_keeps_place_blocks_new_pull_and_resume_goes_on runs in full in webcake_rejections.test.ts; the
// history-view half is repeated here.
// Tests below the Python ones are Node checks of the same module (no Python counterpart).
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

// webcake_manage.require_connections / can_open_connections (Python, line for line).
vi.mock('./webcake_manage.js', () => ({
  require_connections(ctx: any) {
    let ok: boolean
    if (ctx.mkt_sales_gross === true || ctx.role === 'ceo') ok = true
    else if (!['leader', 'ads', 'viewer'].includes(ctx.role)) ok = false
    else {
      const home = (ctx.teams ?? []).find((t: any) => String(t.uuid) === String(ctx.team_uuid))
      ok = !(home && String(home.code ?? '').trim().toUpperCase() === 'BACKOFFICE')
    }
    if (!ok) throw permissionDenied('Kế toán và Team BackOffice không dùng màn Cấu hình kết nối.')
  },
}))

const history = await import('./webcake_history.js')

const A = randomUUID(), B = randomUUID()
const URL_ = '/api/v1/crm/webcake/manage/history/'
const KEY = { organization_id: '144218', team_uuid: A, token: 'x'.repeat(40), enabled: true }

/** test_webcake_rejections.ctx. Python patches identity.fetch_context, so a POST keeps the Teams as given; here the
 * context goes through the real bridge, which narrows a POST to write_teams: write_teams repeats the Teams. */
function ctx(role: string, teams: string[], home: string | null = null) {
  return {
    role, employee_uuid: randomUUID(), display_name: 'QA', team_uuid: home ?? teams[0], team_read_access: true,
    teams: teams.map(t => ({ uuid: t, code: 'T' + t.slice(0, 4) })), employees: [],
    webcake_teams: teams.map(t => ({ uuid: t, name: 'Team ' + t.slice(0, 4) })),
    write_teams: teams.map(t => ({ uuid: t, code: 'T' + t.slice(0, 4) })),
  }
}

describe('GapPullTests / PullPauseTests (webcake_history parts)', () => {
  let t: CrmTestApp
  let me: Record<string, any>

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => { app.mount(URL_, history.WebcakeHistoryView) }])
    me = ctx('leader', [A])
    t.config.transport = async () => ({ status: 200, body: structuredClone(me) })
  })
  afterEach(() => { vi.restoreAllMocks() })

  /** GapPullTests.make_run */
  async function make_run(ids: string[], { state = 'done', rows = [] as string[], results = [] as unknown[], error = '' } = {}) {
    return t.run(() => create('WebcakeHistoryRun', {
      team_uuid: A, actor_uuid: randomUUID(), organization_id: '144218',
      date_from: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10), until: new Date(), credential_revision: 'r', display_ids: ids,
      state, rows: rows.map(n => ({ display_id: n })), results, import_cursor: rows.length, error_code: error,
    }))
  }
  const update = (run: any, values: Record<string, unknown>) => t.run(async () => {
    const keys = Object.keys(values)
    await t.db.query(`UPDATE crm_domain_webcakehistoryrun SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} WHERE uuid = $1`,
      [run.uuid, ...keys.map(k => ['rows', 'results', 'display_ids'].includes(k) ? JSON.stringify(values[k]) : values[k])])
  })
  const refresh = async (run: any) => (await t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]

  function patchCommon() {
    vi.spyOn(history._hooks, 'history_config').mockResolvedValue({ ...KEY })
    vi.spyOn(history._hooks, 'revision').mockReturnValue('r')
    vi.spyOn(history._hooks, 'context').mockImplementation(async () => me)
    vi.spyOn(history._hooks, 'sanitized').mockImplementation(async (r: any) => ({ ...r }))
  }

  it('test_pull_run_keeps_only_chosen_orders_and_imports_them', async () => {
    let run = await make_run(['72'], { state: 'queued' })
    await update(run, { rows: [], import_cursor: 0 })
    const raw = ['71', '72', '73'].map(n => ({ display_id: n, page_id: randomUUID(), source_id: randomUUID() }))
    patchCommon()
    vi.spyOn(history._hooks, 'fetch').mockResolvedValue([raw, 3])
    vi.spyOn(history._hooks, 'classify').mockImplementation(async (_run: any, r: any) => [{ reason: 'ready', display_id: r.display_id }, null, null])
    const imported = vi.spyOn(history._hooks, 'import_one').mockResolvedValue({ reason: 'imported' })
    await t.run(() => history.process_history())
    run = await refresh(run)
    expect(run.error_code).toBe('')
    expect([run.rows.map((r: any) => r.display_id), run.state, run.results.length]).toEqual([['72'], 'importing', 1])
    await t.run(() => history.process_history())
    run = await refresh(run)
    expect([run.state, imported.mock.calls.length]).toEqual(['done', 1])
  })

  it('test_pause_during_a_page_read_drops_that_page', async () => {
    let run = await make_run(['72'], { state: 'queued' })
    await update(run, { rows: [], import_cursor: 0 })
    patchCommon()
    vi.spyOn(history._hooks, 'fetch').mockImplementation(async () => {
      await update(run, { state: 'paused' })
      return [[{ display_id: '72', page_id: randomUUID(), source_id: randomUUID() }], 1]
    })
    vi.spyOn(history._hooks, 'classify').mockResolvedValue([{ reason: 'ready' }, null, null])
    await t.run(() => history.process_history())
    run = await refresh(run)
    expect([run.state, run.rows, run.next_page, run.error_code]).toEqual(['paused', [], 1, ''])
  })

  /** PullPauseTests.control */
  async function control(run: any, action: string) {
    vi.spyOn(history._hooks, 'history_config').mockResolvedValue({ ...KEY })
    vi.spyOn(history._hooks, 'revision').mockReturnValue('r')
    try {
      return await t.request('POST', URL_, { team_uuid: A, action, run_uuid: String(run.uuid) })
    } finally {
      vi.restoreAllMocks()
    }
  }

  it('test_pause_keeps_place_blocks_new_pull_and_resume_goes_on (history view part)', async () => {
    let run = await make_run(['101'], { state: 'scanning', rows: ['99'] })
    await update(run, { import_cursor: 0 })
    const r = await control(run, 'pause')
    expect([r.status, r.json.state], r.text).toEqual([200, 'paused'])
    expect(await t.run(() => history.process_history())).toBe(false) // the worker skips a paused run
    expect((await control(run, 'pause')).status).toBe(400)
    expect((await control(run, 'resume')).json.state).toBe('scanning')
    await update(run, { state: 'paused', rows: [{ display_id: '101' }], results: [{ reason: 'ready' }] })
    expect((await control(run, 'resume')).json.state).toBe('importing')
    me = ctx('leader', [B])
    expect((await control(run, 'pause')).status).toBe(403)
    run = await refresh(run)
    expect(run.state).toBe('importing')
  })
  // The whole Python test (with the "Nhật ký nhận đơn" GET and pull halves) runs in webcake_rejections.test.ts
  // (PullPauseTests), where test_webcake_rejections.py's GapPullTests fixtures live.
})

describe('webcake_history (Node checks)', () => {
  let t: CrmTestApp
  let dir = ''
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wc-history-'))
    t = await crmTestApp([(app: App) => { app.mount(URL_, history.WebcakeHistoryView) }])
  })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks() })

  function key(content: unknown) {
    const file = join(dir, 'config.json')
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
    t.config.extra.WEBCAKE_HISTORY_CONFIG = file
  }

  it('history_config needs an enabled Team entry, a 40-character token and a plain organization id', async () => {
    key({ connections: [{ ...KEY }] })
    expect(await t.run(() => history.history_config(A))).toEqual(KEY)
    for (const bad of [{ connections: [{ ...KEY, enabled: 1 }] }, { connections: [{ ...KEY, token: 'x'.repeat(39) }] },
      { connections: [{ ...KEY, organization_id: 'a/b' }] }, { connections: [{ ...KEY, organization_id: 5 }] }, {}, [], 'broken{']) {
      key(bad)
      await expect(t.run(() => history.history_config(A))).rejects.toMatchObject({ name: 'SyncError', message: 'history_connection_missing' })
    }
    t.config.extra.WEBCAKE_HISTORY_CONFIG = join(dir, 'missing.json')
    await expect(t.run(() => history.history_config(A))).rejects.toMatchObject({ message: 'history_connection_missing' })
  })

  it('fetch asks Webcake for one page of the period with the read key and maps refusals', async () => {
    const calls: { url: string; headers: any; method: string }[] = []
    let answer: Response = new Response(JSON.stringify({ success: true, form_data: { data: [{ id: 1 }], total_entries: 1 } }))
    t.rt.fetch = (async (url: string, init: any) => { calls.push({ url, headers: init.headers, method: init.method }); return answer }) as any
    const run = { next_page: 2, date_from: '2026-12-01', until: '2026-12-07 03:04:05.123456+00' }
    expect(await t.run(() => history.fetch(run, KEY))).toEqual([[{ id: 1 }], 1])
    expect(calls[0].url).toBe('https://api.webcake.io/api/v1/form_data/all?page=2&limit=25&time=date_range&status=all'
      + '&start_time=2026-11-30T17%3A00%3A00%2B00%3A00&end_time=2026-12-07T03%3A04%3A05.123456%2B00%3A00')
    expect([calls[0].method, calls[0].headers]).toEqual(['GET', { Authorization: 'Bearer ' + KEY.token, 'x-org-id': '144218', Accept: 'application/json' }])
    answer = new Response('{}', { status: 401 })
    await expect(t.run(() => history.fetch(run, KEY))).rejects.toMatchObject({ message: 'auth_required' })
    answer = new Response('{}', { status: 500 })
    await expect(t.run(() => history.fetch(run, KEY))).rejects.toMatchObject({ message: 'upstream_unavailable' })
    answer = new Response(JSON.stringify({ form_data: { data: [], total_entries: 10001 } }))
    await expect(t.run(() => history.fetch(run, KEY))).rejects.toMatchObject({ message: 'invalid_response' })
  })

  it('list_pages reads every page of the workspace and keeps unknown counts as -1', async () => {
    const p1 = randomUUID(), p2 = randomUUID()
    const pages = [[{ id: p1, total_submissions: 3 }], [{ id: p2.toUpperCase(), total_submissions: null }]]
    const urls: string[] = []
    t.rt.fetch = (async (url: string) => {
      urls.push(url)
      const page = Number(new URL(url).searchParams.get('page'))
      return new Response(JSON.stringify({ pages: { data: pages[page - 1] ?? [], total_entries: 2 } }))
    }) as any
    expect(await t.run(() => history.list_pages({ ...KEY, webcake_org_id: '999' }))).toEqual({ [p1]: 3, [p2]: -1 })
    expect(urls.length).toBe(2)
    t.rt.fetch = (async () => new Response('{}', { status: 429 })) as any
    await expect(t.run(() => history.list_pages(KEY))).rejects.toMatchObject({ message: 'rate_limited' })
  })

  it('sanitized keeps the identity of an order and payload adds it back to the details', async () => {
    const page = randomUUID(), sid = randomUUID()
    const raw = { id: sid, organization_id: '144218', page_id: page, display_id: '0072', inserted_at: '2026-12-01T04:33:24',
      total_price: '1199', currency: 'PHP', page: { name: 'Page QA' }, fields: { radio: { ads: 'QA' } } }
    const row = await t.run(() => history.sanitized(raw, KEY))
    expect(row).toEqual({ source_id: sid, page_id: page, display_id: '72', page_name: 'Page QA', created: '2026-12-01T04:33:24+00:00',
      amount: '1199', known_test: false, details: { page_id: page, display_id: '0072', inserted_at: '2026-12-01T04:33:24', total_price: '1199', currency: 'PHP', fields: { radio: { ads: 'QA' } } } })
    expect(Object.keys(await history.payload(row))).toEqual(['page_id', 'display_id', 'inserted_at', 'total_price', 'currency', 'fields', 'page_name'])
    await expect(t.run(() => history.sanitized({ ...raw, display_id: 'abc' }, KEY))).rejects.toMatchObject({ message: 'invalid_source_order' })
  })

  it('summary counts reasons in code order and shows the receipt progress of pending rows', async () => {
    const page = randomUUID()
    const run = await t.run(() => create('WebcakeHistoryRun', { team_uuid: A, actor_uuid: randomUUID(), organization_id: '144218',
      date_from: '2026-12-01', until: '2026-12-07T03:00:00Z', credential_revision: 'r', state: 'ready',
      rows: [{}, {}, {}], results: [{ reason: 'ready' }, { reason: 'existing_pending', page_id: page, display_id: '5' }, { reason: 'zzz' }] }))
    await t.run(() => create('WebcakeWebhookInbox', { organization_id: '144218', page_id: page, display_id: '5', state: 'accepted',
      attribution: { history_run: run.uuid }, last_received_at: new Date() }))
    const s = await t.run(() => history.summary(run))
    expect(s).toEqual({
      uuid: run.uuid, state: 'ready', error_code: '', date_from: '2026-12-01', until: '2026-12-07T03:00:00Z', expected: null,
      scanned: 3, processed: 0,
      counts: [{ code: 'imported', label: 'Đã bổ sung', count: 1 }, { code: 'ready', label: 'Có thể bổ sung', count: 1 }, { code: 'zzz', label: 'zzz', count: 1 }],
      can_import: true, results: [{ reason: 'ready' }, { reason: 'imported', page_id: page, display_id: '5' }, { reason: 'zzz' }], result_count: 3,
      scope: 'Các page của Team trong workspace đã kết nối; không xác nhận bao phủ toàn Team.',
    })
  })

  it('the view refuses a Team outside scope, a missing key and a bad period', async () => {
    let me: any = ctx('leader', [A])
    t.config.transport = async () => ({ status: 200, body: structuredClone(me) })
    t.rt.now = () => new Date('2026-12-07T05:00:00Z')
    key({ connections: [] })
    expect((await t.request('GET', URL_ + '?team=' + B)).status).toBe(403)
    const r = await t.request('GET', URL_ + '?team=' + A)
    expect([r.status, r.json, r.headers['cache-control']]).toEqual([200, { configured: false, run: null }, 'no-store'])
    expect((await t.request('POST', URL_, { team_uuid: A, action: 'scan' })).json).toEqual({ detail: 'Chưa kết nối quyền đọc lịch sử Webcake cho Team.' })
    key({ connections: [{ ...KEY }] })
    expect((await t.request('POST', URL_, { team_uuid: A, action: 'scan', date_from: '2026-12-01' })).json)
      .toEqual({ detail: 'non_field_errors: Chọn đủ ngày bắt đầu/kết thúc khi kiểm tra lịch sử.' })
    expect((await t.request('POST', URL_, { team_uuid: A, action: 'scan', date_from: '2026-11-01', date_to: '2026-12-02' })).json)
      .toEqual({ detail: 'non_field_errors: Kỳ lịch sử tối đa 31 ngày, không vượt ngày hiện tại.' })
    const scan = await t.request('POST', URL_, { team_uuid: A, action: 'scan', date_from: '2026-12-01', date_to: '2026-12-03' })
    expect([scan.status, scan.json.state, scan.json.date_from, scan.json.until], scan.text).toEqual([200, 'queued', '2026-12-01', '2026-12-03T23:59:59.999999+07:00'])
    expect((await t.request('POST', URL_, { team_uuid: A, action: 'scan', date_from: '2026-12-02', date_to: '2026-12-03' })).json)
      .toEqual({ detail: 'Đang có lượt lấy kỳ khác. Chờ hoàn tất trước khi tạo lượt mới.' })
    expect((await t.request('POST', URL_, { team_uuid: A, action: 'import', run_uuid: scan.json.uuid })).json)
      .toEqual({ detail: 'Cần kiểm tra đủ dữ liệu trước khi nhập.' })
    me = { ...ctx('accountant', [A]) }
    expect((await t.request('GET', URL_ + '?team=' + A)).status).toBe(403)
    const audits = (await t.db.query<any>('SELECT action FROM crm_domain_audit')).rows.map(a => a.action)
    expect(audits).toEqual(['webcake_history.scan'])
  })

  it('process_history marks a run failed with the reason code and leaves others alone', async () => {
    key({ connections: [] })
    const run = await t.run(() => create('WebcakeHistoryRun', { team_uuid: A, actor_uuid: randomUUID(), organization_id: '144218',
      date_from: '2026-12-01', until: '2026-12-07T03:00:00Z', credential_revision: 'r' }))
    expect(await t.run(() => history.process_history())).toBe(true)
    const row = (await t.db.query<any>('SELECT state, error_code FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]
    expect(row).toEqual({ state: 'failed', error_code: 'history_connection_missing' })
    expect(await t.run(() => history.process_history())).toBe(false)
  })
})
