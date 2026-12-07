// Not in the Python suite as its own file: the grouped review (webcake_review_groups) on synthetic receipts.
// The Python cases that reach these views go through the whole webhook pipeline (test_webcake_order_attribution.py,
// ported with webcake_order_attribution) or need crm_domain/urls.py (test_history_access.py); the date-sort case of
// test_history_access is repeated here with the views mounted directly. Customer data is synthetic.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { WebcakeReviewBatchView, WebcakeReviewGroupsView, WebcakeReviewHistoryView, flags, group_key, token, writable } from './webcake_review_groups.js'

const GROUPS = '/api/v1/crm/webcake/review/groups/'
const BATCH = '/api/v1/crm/webcake/review/batch/'
const HISTORY = '/api/v1/crm/webcake/review/history/'

describe('webcake_review_groups', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, page: string, a: string, b: string

  beforeEach(async () => {
    t = await crmTestApp([app => {
      app.mount(GROUPS, WebcakeReviewGroupsView)
      app.mount(BATCH, WebcakeReviewBatchView)
      app.mount(HISTORY, WebcakeReviewHistoryView)
    }])
    t.rt.now = () => new Date('2026-11-14T03:00:00Z')
    team = randomUUID(); page = randomUUID(); a = randomUUID(); b = randomUUID()
    ctx = {
      role: 'leader', employee_uuid: randomUUID(), team_uuid: team, teams: [{ uuid: team, code: 'T01', name: 'Team QA' }], write_teams: [{ uuid: team }],
      employees: [{ uuid: a, team_uuid: team, name: 'Person A', code: 'AAA' }, { uuid: b, team_uuid: team, name: 'Person B', code: 'BBB' }],
    }
    t.erp.context = ctx
    await t.run(() => create('WebcakeEmployeeConnection', { key_digest: 'k'.repeat(64), organization_id: 'qa', team_uuid: team }))
      .then(link => t.run(() => create('WebcakeConnectedPage', { page_id: page, connection_id: link.uuid, name: 'Page QA' })))
  })

  async function receipt(display: number, over: Record<string, any> = {}) {
    return t.run(() => create('WebcakeWebhookInbox', {
      organization_id: 'qa', page_id: page, display_id: String(display), payload_hash: 'h' + display, config_hash: 'c',
      last_received_at: new Date('2026-11-10T02:00:00Z'), received_at: new Date(`2026-11-10T02:00:${String(display % 60).padStart(2, '0')}Z`),
      payload: { inserted_at: `2026-11-10T09:00:${String(display % 60).padStart(2, '0')}+07:00`, full_name: 'Synthetic ' + display, phone_number: '0900000' + String(display).padStart(3, '0'),
        location: `https://example.com/preview/${page}/?fbclid=abcdef123456789`, total_price: 10000, currency: 'VND' },
      team_uuid: team, employee_uuid: a, source_day: '2026-11-10', state: 'pending', reason: 'ads_mismatch',
      attribution: { flags: ['ads_mismatch'], ads: { uuid: a, campaign_id: '456' }, radio: { uuid: b } }, product: 'Book QA',
      ...over,
    }))
  }

  const body = (g: any, extra: Record<string, any> = {}) => ({
    request_id: randomUUID(), group_key: g.key, rows: g.rows.map((r: any) => ({ uuid: r.uuid, version: r.version, token: r.token })),
    action: 'keep', employee_uuid: b, reason: 'Đã đối chiếu nguồn', ...extra,
  })

  it('groups one page, day and Ads conflict with its candidate employees', async () => {
    await receipt(101); await receipt(102)
    await receipt(103, { attribution: { flags: ['ads_mismatch'], ads: { uuid: b, campaign_id: '456' }, radio: { uuid: a } } })
    const r = await t.request('GET', GROUPS)
    expect(r.status).toBe(200)
    expect(r.json.count).toBe(2)
    expect(r.json.order_count).toBe(3)
    expect(r.json.day_totals).toEqual({ '2026-11-10': { groups: 2, orders: 3 } })
    const g = r.json.results.find((x: any) => x.rows.length === 2)
    expect(Object.keys(g)).toEqual(['key', 'team_uuid', 'page_id', 'page_name', 'date', 'flags', 'rows', 'employees'])
    expect([g.team_uuid, g.page_id, g.page_name, g.date, g.flags]).toEqual([team, page, 'Page QA', '2026-11-10', ['ads_mismatch']])
    expect(g.employees).toEqual([a, b].sort().map(u => ({ uuid: u, name: u === a ? 'Person A' : 'Person B', code: u === a ? 'AAA' : 'BBB' })))
    // Newest order first inside a group.
    expect(g.rows.map((x: any) => x.display_id)).toEqual(['102', '101'])
    expect(Object.keys(g.rows[0])).toEqual(['uuid', 'display_id', 'version', 'token', 'name', 'phone', 'address', 'product', 'combo', 'created_at',
      'amount', 'shipping', 'currency', 'evidence', 'matches', 'link'])
    expect(g.rows[0]).toMatchObject({ version: 1, name: 'Synthetic 102', product: 'Book QA', combo: null, amount: 10000, shipping: null, currency: 'VND', matches: [] })
    expect(g.rows[0].link).toBe(`https://example.com/preview/${page}/?fbclid=abcdef123456789`)
    // Filters run over the whole group text; label filters by flag.
    expect((await t.request('GET', GROUPS + '?search=SYNTHETIC%20103')).json.count).toBe(1)
    expect((await t.request('GET', GROUPS + '?label=suspected_duplicate')).json.count).toBe(0)
    expect((await t.request('GET', GROUPS + '?page=x')).status).toBe(400)
  })

  it('test_review_business_date_sort_before_pagination (test_history_access.py, views mounted directly)', async () => {
    for (let i = 0; i < 22; i++) {
      const day = `2026-11-${String(i + 1).padStart(2, '0')}`
      const row = await t.run(() => create('WebcakeWebhookInbox', { organization_id: 'qa', page_id: randomUUID(), display_id: String(i), payload_hash: String(i),
        config_hash: 'qa', last_received_at: new Date('2026-11-01T00:00:00Z'), payload: { inserted_at: `${day}T08:00:00+07:00` }, team_uuid: team,
        employee_uuid: ctx.employee_uuid, source_day: day, state: 'pending', reason: 'ads_mismatch', attribution: { flags: ['ads_mismatch'] } }))
      expect(group_key(row)).toBeTruthy()
    }
    const first = await t.request('GET', GROUPS)
    expect(first.status).toBe(200)
    expect(first.json.results.map((r: any) => r.date)).toEqual(Array.from({ length: 20 }, (_, k) => `2026-11-${String(22 - k).padStart(2, '0')}`))
    expect(first.json.day_totals['2026-11-22']).toEqual({ groups: 1, orders: 1 })
    const second = await t.request('GET', GROUPS + '?page=2')
    expect(second.json.results.map((r: any) => r.date)).toEqual(['2026-11-02', '2026-11-01'])
  })

  it('keep records the chosen employee once, is idempotent and audited', async () => {
    await receipt(101); await receipt(102)
    const g = (await t.request('GET', GROUPS)).json.results[0]
    const b1 = body(g)
    const r = await t.request('POST', BATCH, b1)
    expect([r.status, r.json]).toEqual([200, { request_id: b1.request_id, count: 2, state: 'queued' }])
    expect((await t.request('POST', BATCH, b1)).json).toEqual(r.json)
    expect((await t.request('POST', BATCH, { ...b1, reason: 'other' })).status).toBe(409)
    const rows = (await t.db.query<any>('SELECT * FROM crm_domain_webcakewebhookinbox ORDER BY display_id')).rows
    for (const row of rows) {
      expect([row.reason, row.review_version, row.attribution_decision.employee_uuid, row.attribution_decision.batch_id]).toEqual(['review_approved', 2, b, b1.request_id])
      expect(row.next_attempt_at).not.toBeNull()
    }
    expect((await t.request('GET', GROUPS)).json.results).toEqual([])
    const history = await t.request('GET', HISTORY)
    expect(history.status).toBe(200)
    expect(history.json.results).toHaveLength(2)
    const h = history.json.results[0]
    expect(Object.keys(h)).toEqual(['uuid', 'display_id', 'created_at', 'actor_uuid', 'reason', 'after', 'order', 'kept'])
    expect([h.actor_uuid, h.reason, h.after, h.kept]).toEqual([ctx.employee_uuid, 'Đã đối chiếu nguồn',
      { batch_id: b1.request_id, decision: 'keep', version: 2, employee_uuid: b }, null])
    expect(h.order).toMatchObject({ page_name: '', name: expect.stringMatching(/^Synthetic 10[12]$/), phone: expect.stringMatching(/^0900000/), click: 'fbclid abcdef…789' })
    expect((await t.request('GET', HISTORY + '?search=%23101')).json.results.map((x: any) => x.display_id)).toEqual(['101'])
  })

  it('stale rows, wrong employee and wrong action are refused without changes', async () => {
    await receipt(101); await receipt(102)
    const g = (await t.request('GET', GROUPS)).json.results[0]
    await t.db.query("UPDATE crm_domain_webcakewebhookinbox SET review_version = 200 WHERE display_id = '102'")
    expect((await t.request('POST', BATCH, body(g))).status).toBe(409)
    await t.db.query("UPDATE crm_domain_webcakewebhookinbox SET review_version = 1 WHERE display_id = '102'")
    const wrong = await t.request('POST', BATCH, body(g, { employee_uuid: randomUUID() }))
    expect([wrong.status, wrong.json]).toEqual([400, { detail: 'Chọn nhân sự theo căn cứ đối chiếu.' }])
    const exclude = await t.request('POST', BATCH, body(g, { action: 'exclude' }))
    expect([exclude.status, exclude.json]).toEqual([400, { detail: 'Chỉ loại trùng các đơn nghi trùng.' }])
    expect((await t.request('POST', BATCH, body(g, { group_key: 'x' }))).status).toBe(409)
    expect((await t.request('POST', BATCH, body(g, { reason: ' ' }))).json).toEqual({ detail: 'Chọn quyết định và nhập lý do.' })
    for (const bad of [{}, { ...body(g), rows: [] }, { ...body(g), request_id: 'x' }, { ...body(g), rows: [...body(g).rows, body(g).rows[0]] }, [1]]) {
      const r = await t.request('POST', BATCH, bad)
      expect([r.status, r.json]).toEqual([400, { detail: 'Lượt duyệt không hợp lệ (tối đa 500 đơn).' }])
    }
    const audits = (await t.db.query<any>('SELECT count(*)::int AS n FROM crm_domain_audit')).rows[0].n
    expect(audits).toBe(0)
    expect((await t.db.query<any>("SELECT count(*)::int AS n FROM crm_domain_webcakewebhookinbox WHERE attribution_decision = '{}'::jsonb")).rows[0].n).toBe(2)
  })

  it('suspected duplicates show the other order and can be excluded together', async () => {
    const dup = { reason: 'suspected_duplicate', duplicate_group: 'g'.repeat(64), normalized_phone: '900000001', attribution: {} }
    await receipt(101, dup); await receipt(102, dup)
    const g = (await t.request('GET', GROUPS)).json.results[0]
    expect(g.flags).toEqual(['suspected_duplicate'])
    expect(g.employees).toEqual([])
    expect(g.rows[0].matches).toHaveLength(1)
    expect(Object.keys(g.rows[0].matches[0])).toEqual(['uuid', 'display_id', 'name', 'phone', 'address', 'created_at', 'product', 'combo', 'amount', 'shipping', 'currency', 'state'])
    const r = await t.request('POST', BATCH, body(g, { action: 'exclude', employee_uuid: null }))
    expect(r.json).toMatchObject({ count: 2, state: 'excluded' })
    const rows = (await t.db.query<any>('SELECT state, reason, review_decision, next_attempt_at FROM crm_domain_webcakewebhookinbox')).rows
    expect(rows).toEqual([1, 2].map(() => ({ state: 'excluded', reason: 'duplicate_rejected', review_decision: 'exclude', next_attempt_at: null })))
  })

  it('scope: other Teams are unseen and refused; Ads staff cannot open the screen', async () => {
    await receipt(101)
    const g = (await t.request('GET', GROUPS)).json.results[0]
    const b1 = body(g)
    Object.assign(ctx, { teams: [], write_teams: [] })
    expect((await t.request('GET', GROUPS)).json.results).toEqual([])
    const denied = await t.request('POST', BATCH, b1)
    expect([denied.status, denied.json]).toEqual([403, { detail: 'Có đơn ngoài phạm vi xử lý.' }])
    Object.assign(ctx, { role: 'ads', teams: [{ uuid: team }], write_teams: [{ uuid: team }] })
    expect((await t.request('GET', GROUPS)).status).toBe(403)
    expect((await t.request('GET', HISTORY)).status).toBe(403)
  })

  it('flags, group_key and token follow the evidence', async () => {
    const row = await receipt(101)
    expect(flags({ attribution: { flags: ['x', 'ads_mismatch'] }, reason: 'suspected_duplicate' })).toEqual(['ads_mismatch', 'suspected_duplicate'])
    const key = group_key(row)
    expect(group_key({ ...row, attribution: { ...row.attribution, ads: { uuid: b } } })).not.toBe(key)
    const before = await t.run(() => token(row))
    expect(await t.run(() => token({ ...row, review_version: 2 }))).not.toBe(before)
    const scope = await t.run(() => writable(ctx))
    expect(scope).toContain(`team_uuid IN ('${team}'::uuid)`)
  })
})
