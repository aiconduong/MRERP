// Port of crm_domain/test_company_orders.py (CompanyOrderTests) and test_company_order_concurrency.py.
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context, source_row, upload } from './crm_sales_testing.js'

// company_orders needs campaign_identity.source_references; the block is skipped until every import resolves.
const co = await import('./company_orders.js').catch(() => null)
// Endpoints served by other modules (orders/, imports/, reports/): only when the CRM urls are ported.
const urlsPath = './urls.js'
const urls: any = await import(/* @vite-ignore */ urlsPath).catch(() => null)

const REVIEW = '/api/v1/crm/company-orders/review/'

async function setup() {
  const mount = (app: App, config: any) => {
    if (urls) urls.register(app, config)
    else {
      app.mount(REVIEW, co!.CompanyReviewView)
      app.mount(REVIEW + '<uuid:uuid>/', co!.CompanyReviewDetailView)
    }
  }
  const t = await crmTestApp([mount])
  t.config.extra.CRM_MEDIA_ROOT = mkdtempSync(join(tmpdir(), 'crm-media-'))
  t.rt.now = () => new Date('2026-11-10T03:00:00Z')
  const ctx = context()
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  const preview = async (rows: any[][], kw: { zone?: string; mapping?: any } = {}) =>
    t.run(async () => co!.preview_company(await upload(rows), kw.zone ?? 'Asia/Ho_Chi_Minh', kw.mapping ?? {}, ctx))
  const commit = (p: any) => t.run(() => co!.commit_company(p.uuid, p.version, ctx))
  /** The ERP context is re-read on every request; keep the stub pointing at the (mutated) ctx. */
  const get = (url: string) => { t.erp.context = ctx; return t.request('GET', url) }
  const post = (url: string, body: any) => { t.erp.context = ctx; return t.request('POST', url, body) }
  /**
   * Pending review rows as imports stored them before the 18/11/2026 rule (only the first duplicate counts):
   * classify() no longer yields 'pending', so the rows waiting in production are legacy ones.
   */
  const seedPending = async (rows: any[][]) => {
    const p = await preview(rows)
    const ids: string[] = []
    for (const r of p.rows) {
      const id = randomUUID()
      ids.push(id)
      await t.db.query(`INSERT INTO crm_domain_companyordersource (uuid, fingerprint, duplicate_key, row_number, team_uuid, employee_uuid, date, "row", state, version, reason, batch_id, pricing)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', 1, '', $9, $10)`,
        [id, r.fingerprint, r.duplicate_key, r.row_number, r.team_uuid, r.employee_uuid, r.date, JSON.stringify({ ...r, state: 'pending' }), p.uuid, JSON.stringify(r.pricing)])
    }
    return ids
  }
  return { t, ctx, preview, commit, get, post, seedPending }
}

const count = async (t: CrmTestApp, table: string) => Number((await t.db.query<any>(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n)
const expectStatus = async (p: Promise<unknown>, status: number) => {
  let err: any
  try { await p } catch (e) { err = e }
  expect(err?.status, String(err?.message)).toBe(status)
}

describe.skipIf(!co)('CompanyOrderTests', () => {
  it('test_headerless_draft_unknown_money_and_retry', async () => {
    const { t, preview, commit } = await setup()
    const p = await preview([source_row(), source_row({ time: 2, draft: true })])
    expect(p.counts).toEqual({ ready: 1, excluded: 1 })
    const r = await commit(p)
    expect(r.result.created).toBe(1)
    await commit(p)
    expect(await count(t, 'crm_domain_order')).toBe(1)
    const o = (await t.db.query<any>('SELECT * FROM crm_domain_order')).rows[0]
    const line = (await t.db.query<any>('SELECT * FROM crm_domain_orderline WHERE order_id = $1', [o.uuid])).rows[0]
    expect(o.value).toBeNull()
    expect(line.quantity).toBeNull()
    expect(o.delivery).toBe('Chưa có dữ liệu giao hàng')
    expect(line.unit_price).toBeNull()
    expect(o.payment).toBe('Chưa xác định')
    const q = await preview([source_row(), source_row({ time: 2, draft: true })])
    expect(q.counts).toEqual({ existing: 1, excluded: 1 })
    await commit(q)
    expect(await count(t, 'crm_domain_order')).toBe(1)
  })

  // Stale in production: since 18/11/2026 classify() keeps the first duplicate (ready) and excludes the rest,
  // so a file never yields 'pending' rows; the Python test still expects {'pending': 2}.
  it.skip('test_duplicate_group_waits_for_review', async () => {
    const { t, preview, commit, get, post } = await setup()
    const p = await preview([source_row(), source_row({ time: 2 })])
    expect(p.counts).toEqual({ pending: 2 })
    await commit(p)
    expect(await count(t, 'crm_domain_order')).toBe(0)
    const result = (await get(REVIEW)).json
    expect(result.count).toBe(2)
    const [a, b] = result.results
    const url = `${REVIEW}${a.uuid}/`
    expect((await post(url, { version: 1, action: 'keep', reason: 'Khách mua riêng' })).status).toBe(200)
    expect((await post(url, { version: 1, action: 'keep', reason: 'Lặp' })).status).toBe(409)
    expect((await post(`${REVIEW}${b.uuid}/`, { version: 1, action: 'exclude', reason: 'Trùng' })).status).toBe(200)
    expect(await count(t, 'crm_domain_order')).toBe(1)
    if (urls) expect((await get('/api/v1/crm/orders/')).json.count).toBe(1)
  })

  // Stale in production for the same reason ({'existing': 1, 'pending': 1} is now {'existing': 1, 'excluded': 1}).
  it.skip('test_overlap_and_stale_preview', async () => {
    const { t, preview, commit } = await setup()
    const p = await preview([source_row()])
    let q = await preview([source_row({ time: 2 })])
    await commit(p)
    await expectStatus(commit(q), 409)
    q = await preview([source_row(), source_row({ time: 2 })])
    expect(q.counts).toEqual({ existing: 1, pending: 1 })
    await commit(q)
    expect(await count(t, 'crm_domain_order')).toBe(1)
  })

  it('test_duplicate_group_waits_for_review (current classify, legacy pending rows)', async () => {
    const { t, preview, get, post, seedPending } = await setup()
    const p = await preview([source_row(), source_row({ time: 2 })])
    expect(p.counts).toEqual({ ready: 1, excluded: 1 })
    expect(p.rows[1].excluded_reason).toBe(co!.DUPLICATE_REASON)
    await seedPending([source_row(), source_row({ time: 2 })])
    expect(await count(t, 'crm_domain_order')).toBe(0)
    const result = (await get(REVIEW)).json
    expect(result.count).toBe(2)
    const [a, b] = result.results
    const url = `${REVIEW}${a.uuid}/`
    expect((await post(url, { version: 1, action: 'keep', reason: 'Khách mua riêng' })).status).toBe(200)
    expect((await post(url, { version: 1, action: 'keep', reason: 'Lặp' })).status).toBe(409)
    expect((await post(`${REVIEW}${b.uuid}/`, { version: 1, action: 'exclude', reason: 'Trùng' })).status).toBe(200)
    expect(await count(t, 'crm_domain_order')).toBe(1)
    if (urls) expect((await get('/api/v1/crm/orders/')).json.count).toBe(1)
  })

  it('test_overlap_and_stale_preview (current classify)', async () => {
    const { t, preview, commit } = await setup()
    const p = await preview([source_row()])
    let q = await preview([source_row({ time: 2 })])
    await commit(p)
    await expectStatus(commit(q), 409)
    q = await preview([source_row(), source_row({ time: 2 })])
    expect(q.counts).toEqual({ existing: 1, excluded: 1 })
    await commit(q)
    expect(await count(t, 'crm_domain_order')).toBe(1)
  })

  it('test_different_day_or_product_is_not_duplicate', async () => {
    const { preview } = await setup()
    const a = source_row({ time: 2 }); a[0] = new Date(Date.UTC(2026, 9, 2, 0, 2))
    const p = await preview([source_row(), a, source_row({ time: 3, product: 'Sách khác' })])
    expect(p.counts).toEqual({ ready: 3 })
  })

  it('test_mapping_source_alias_and_explicit_mapping', async () => {
    const { t, ctx, preview, commit } = await setup()
    const e = ctx.employees[0]
    await t.db.query(`INSERT INTO crm_domain_campaignrecognition (account_id, campaign_id, history, observations) VALUES ('a', 'b', $1, '[]')`,
      [JSON.stringify([{ employee_code: 'LINHTX', employee_uuid: e.uuid, team_uuid: e.team_uuid }])])
    const p = await preview([source_row({ code: 'LINHTX' })])
    expect(p.errors).toEqual([])
    let q = await preview([source_row({ code: 'UNKNOWN' })])
    expect(q.errors.length).toBeGreaterThan(0)
    await expectStatus(commit(q), 400)
    q = await preview([source_row({ code: 'UNKNOWN' })], { mapping: { UNKNOWN: e.uuid } })
    expect(q.errors).toEqual([])
  })

  it('test_scope_and_identity_revalidation', async () => {
    const { ctx, preview, commit } = await setup()
    const p = await preview([source_row()])
    ctx.employees[0].team_uuid = ctx.teams[1].uuid
    await expectStatus(commit(p), 409)
  })

  it('test_invalid_rows_prevent_partial_write', async () => {
    const { t, preview, commit } = await setup()
    const p = await preview([source_row(), source_row({ time: 2, phone: '' })])
    expect(p.errors.length).toBeGreaterThan(0)
    await expectStatus(commit(p), 400)
    expect(await count(t, 'crm_domain_order')).toBe(0)
  })

  it('test_formulas_size_and_zone', async () => {
    const { preview } = await setup()
    const r = source_row(); r.splice(20, r.length - 20, '=1+1')
    await expectStatus(preview([r]), 400)
    await expectStatus(preview([source_row()], { zone: 'Invalid/Zone' }), 400)
    const p = await preview([source_row()], { zone: 'Asia/Manila' })
    expect(p.rows[0].placed_at.endsWith('+08:00')).toBe(true)
    expect(p.rows[0].placed_at).toBe('2026-10-01T00:01:00+08:00')
  })

  it.skipIf(!urls)('test_api_upload_and_redaction', async () => {
    const { t, ctx, commit, get } = await setup()
    const file = await upload([source_row()])
    const boundary = 'qa-boundary'
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\ncompany_orders\r\n--${boundary}\r\nContent-Disposition: form-data; name="mapping"\r\n\r\n{}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="qa-company.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`), file.data,
      Buffer.from(`\r\n--${boundary}--\r\n`)])
    t.erp.context = ctx
    const r = await t.request('POST', '/api/v1/crm/imports/', body, { 'content-type': `multipart/form-data; boundary=${boundary}` })
    expect(r.status, r.text).toBe(201)
    const p = r.json
    await commit(p)
    ctx.role = 'ads'
    const o = (await get('/api/v1/crm/orders/')).json.results[0]
    expect(o).not.toHaveProperty('customer_phone')
    expect(o).not.toHaveProperty('raw')
    expect(o).not.toHaveProperty('company_source')
    expect(o.lines[0].unit_price).toBeNull()
    expect((await get(REVIEW)).status).toBe(403)
    expect((await get(`/api/v1/crm/imports/${p.uuid}/`)).status).toBe(403)
  })

  it('test_leader_outside_team', async () => {
    const { t, ctx, preview, commit, get, post } = await setup()
    await commit(await preview([source_row(), source_row({ time: 2 })]))
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(1); ctx.employees = []
    expect((await get(REVIEW)).json.count).toBe(0)
    const x = (await t.db.query<any>('SELECT uuid FROM crm_domain_companyordersource ORDER BY uuid LIMIT 1')).rows[0]
    expect((await post(`${REVIEW}${x.uuid}/`, { action: 'keep', version: 1, reason: 'x' })).status).toBe(404)
  })

  it.skipIf(!urls)('test_totals_filters_and_null_report', async () => {
    const { preview, commit, get } = await setup()
    await commit(await preview([source_row(), source_row({ time: 2, phone: '63900000002' })]))
    let r = (await get('/api/v1/crm/orders/?page_size=1')).json
    expect(r.count).toBe(2); expect(r.results).toHaveLength(1); expect(r.groups.employee[0].count).toBe(2)
    expect((await get('/api/v1/crm/orders/?product=No')).json.count).toBe(0)
    r = (await get('/api/v1/crm/reports/')).json
    expect(r.metrics.count).toBe(2); expect(r.metrics.value).toBeNull()
    expect(r.groups.employee_uuid[0].value).toBeNull()
    expect(r.groups.employee_date[0].value).toBeNull()
  })

  // Not portable: it runs migrations/0017_company_order_unknown_delivery.correct_default, a one-off Django data
  // migration over rows of the old database. Node keeps the prod schema and starts on fresh data (ADR-0143), and
  // commit_company already writes 'Chưa có dữ liệu giao hàng' (test_headerless_draft_unknown_money_and_retry).
  it.skip('test_correct_delivery_default_preserves_edited_orders (Django data migration 0017; Node starts on fresh data, ADR-0143)', () => {})

  it.skipIf(!urls)('test_customer_search_respects_role_and_team', async () => {
    const { ctx, preview, commit, get } = await setup()
    await commit(await preview([source_row()]))
    for (const role of ['ceo', 'accountant', 'leader']) {
      ctx.role = role
      for (const term of ['Khách giả', '63900000001']) {
        const response = await get(`/api/v1/crm/orders/?search=${encodeURIComponent(term)}`)
        expect(response.status).toBe(200)
        expect(response.json.count).toBe(1)
      }
    }
    ctx.role = 'ads'
    expect((await get('/api/v1/crm/orders/?search=63900000001')).json.count).toBe(0)
    expect((await get('/api/v1/crm/orders/')).json.results[0]).not.toHaveProperty('customer_phone')
    ctx.role = 'leader'; ctx.teams = []
    expect((await get(`/api/v1/crm/orders/?search=${encodeURIComponent('Khách giả')}`)).json.count).toBe(0)
  })

  it('test_review_group_ids_only_cover_visible_sources', async () => {
    const { ctx, get, seedPending } = await setup()
    await seedPending([source_row(), source_row({ time: 2 })])
    const rows = (await get(REVIEW)).json.results
    expect(rows[0].duplicate_group).toBe(rows[1].duplicate_group)
    expect(rows[0].matches[0].uuid).toBe(rows[1].uuid)
    ctx.role = 'ads'
    expect((await get(REVIEW)).status).toBe(403)
  })

  it.skipIf(!urls)('test_marketing_summary_links_and_redaction', async () => {
    const { ctx, preview, commit, get } = await setup()
    const { marketing_summary } = await import('./order_marketing.js')
    const r = source_row(); r[12] = 'https://example.test/book?utm_campaign=Campaign+QA&phone=123&fbclid=tracking'
    await commit(await preview([r]))
    ctx.role = 'ads'
    const result = (await get('/api/v1/crm/orders/')).json.results[0]
    expect(result.marketing).toEqual({ campaign_name: 'Campaign QA', landing_url: 'https://example.test/book' })
    expect(result).not.toHaveProperty('customer_name')
    expect(result).not.toHaveProperty('company_import')
    expect(result).not.toHaveProperty('raw')
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.test/book', 'not a link']) {
      expect(await marketing_summary({ landing_url: url })).toEqual({ campaign_name: null, landing_url: null })
    }
    expect((await marketing_summary({ landing_url: 'https://example.test/?utm_campaign=A&utm_campaign=B' })).campaign_name).toBeNull()
    expect((await marketing_summary({ landing_url: 'https://example.test/book' })).campaign_name).toBeNull()
  })

  it('review list rows, counts and audit of a decision', async () => {
    const { t, ctx, preview, commit, get, post, seedPending } = await setup()
    const p = await preview([source_row(), source_row({ time: 2 })])
    expect(p.kind).toBe('company_orders')
    expect(p.rows[0].pricing).toMatchObject({ amount: '1299.00', currency: 'PHP' })
    expect(p.committed_at).toBeNull()
    const c = await commit(p)
    expect(c.result.created).toBe(1)
    expect(c.committed_at).toBe('2026-11-10T03:00:00Z')
    await t.db.query('DELETE FROM crm_domain_companyordersource')
    await t.db.query('DELETE FROM crm_domain_orderline'); await t.db.query('DELETE FROM crm_domain_order')
    await seedPending([source_row(), source_row({ time: 2 })])
    const page = (await get(REVIEW + '?page=2')).json
    expect(page).toEqual({ count: 2, results: [] })
    expect((await get(REVIEW + '?page=0')).status).toBe(400)
    const first = (await get(REVIEW)).json.results[0]
    expect(Object.keys(first)).toEqual(['uuid', 'version', 'pricing', 'duplicate_group', 'row', 'matches'])
    expect((await post(`${REVIEW}${first.uuid}/`, { version: 1, action: 'keep', reason: '   ' })).status).toBe(400)
    const kept = await post(`${REVIEW}${first.uuid}/`, { version: 1, action: 'keep', reason: ' Mua riêng ' })
    expect(kept.json).toEqual({ uuid: first.uuid, state: 'accepted', version: 2 })
    const audit = (await t.db.query<any>("SELECT * FROM crm_domain_audit WHERE action = 'company_order.keep'")).rows[0]
    expect(audit.reason).toBe('Mua riêng')
    expect(audit.actor_uuid).toBe(ctx.employee_uuid)
    const order = (await t.db.query<any>('SELECT code FROM crm_domain_order')).rows[0]
    expect(order.code).toBe('WC-' + first.uuid.replace(/-/g, '').slice(0, 20).toUpperCase())
  })
})

describe.skipIf(!co)('CompanyConcurrencyTests', () => {
  // PostgreSQL row-lock races (two connections at once); PGlite has a single connection.
  it.skip('test_company_overlapping_previews', () => {})
  it.skip('test_company_same_batch_retry', () => {})
})

describe.skipIf(!co)('auto_resolve_company_orders', () => {
  it('keeps the first waiting duplicate and excludes the rest (dry run rolls back)', async () => {
    const { t, seedPending } = await setup()
    const { handle } = await import('./management/commands/auto_resolve_company_orders.js')
    await seedPending([source_row(), source_row({ time: 2 })])
    let out = ''
    const stdout = { write: (s: string) => { out += s } }
    await t.run(() => handle({ dry_run: true, stdout }))
    expect(out).toBe('groups=1 accepted=1 excluded=1\ndry run: rolled back\n')
    expect(await count(t, 'crm_domain_order')).toBe(0)
    out = ''
    await t.run(() => handle({ stdout }))
    expect(out).toBe('groups=1 accepted=1 excluded=1\n')
    const states = (await t.db.query<any>('SELECT row_number, state, reason, version FROM crm_domain_companyordersource ORDER BY row_number')).rows
    expect(states).toEqual([
      { row_number: 1, state: 'accepted', reason: 'Tự ghi nhận: đơn đầu tiên của nhóm trùng', version: 2 },
      { row_number: 2, state: 'excluded', reason: co!.DUPLICATE_REASON, version: 2 },
    ])
    expect(await count(t, 'crm_domain_order')).toBe(1)
    out = ''
    await t.run(() => handle({ stdout }))
    expect(out).toBe('groups=0 accepted=0 excluded=0\n')
  })
})
