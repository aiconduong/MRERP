// Port of crm_domain/test_webcake_report_preview.py (PreviewTests on WebcakeTestTests.setUp/send/process, copied from
// webcake_test.test.ts, which has its own describe blocks).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deepcopy } from '../../../core/src/extra/crm-products-b-py.js'
import { crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'
import { apply_test_sales } from './webcake_report_preview.js'

const fx = vi.hoisted(() => ({ ctx: null as any }))
vi.mock('./automation_context.js', () => ({
  automation_context: async () => structuredClone(fx.ctx),
  team_automation: async () => structuredClone(fx.ctx),
}))

const { WebcakeTestReceiveView, process_receipt } = await import('./webcake_test.js')
const RECEIVE = '/api/v1/crm/webcake-test/receive/'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

async function setUp() {
  const ctx = context('leader')
  fx.ctx = ctx
  dir = mkdtempSync(join(tmpdir(), 'webcake-test-'))
  const config: Record<string, any> = { enabled: true, token: 'a'.repeat(48), page_id: 'qa-page', location: 'https://www.webcake.me/preview/qa-page',
    employee_uuid: ctx.employee_uuid, actor_uuid: ctx.employee_uuid, team_uuid: ctx.team_uuid,
    employee_code: 'QAADS', currency: 'VND', amount: '350000',
    verified_form_contract: { event: 'form_completed', accepted_statuses: ['synthetic-new', 'synthetic-confirmed'], version: 'qa-only' } }
  const path = join(dir, 'config.json')
  writeFileSync(path, JSON.stringify(config))
  const t = await crmTestApp([(app: App) => { app.mount(RECEIVE, WebcakeTestReceiveView) }], { config: { extra: { WEBCAKE_TEST_CONFIG: path } } })
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  const send = () => t.request('POST', RECEIVE, { display_id: 3, inserted_at: new Date().toISOString(), location: config.location,
    status: 'synthetic-new', full_name: 'Synthetic QA', phone_number: '0900000001' }, { authorization: 'Bearer ' + config.token })
  const processOne = async () => {
    const rows = (await t.db.query<any>('SELECT uuid FROM crm_domain_webcaketestreceipt')).rows
    expect(rows.length).toBe(1)
    return t.run(() => process_receipt(rows[0].uuid, { force: true }))
  }
  /** PreviewTests.setup_report */
  const setup_report = async () => {
    expect((await send()).status).toBe(201)
    expect((await processOne()).state).toBe('accepted')
    const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
    const team = config.team_uuid, uid = config.employee_uuid
    const person = { key: team + '/' + uid, team_uuid: team, employee_uuid: uid, name: 'QAADS', employee_code: 'QAADS' }
    const base = { source: 'facebook_sheet', metrics: { value: '100', count: 2, ad_cost: '20' },
      groups: { employee_uuid: [person], employee_date: [{ ...person, date: day, value: '100', count: 2, ad_cost: '20' }] } }
    return [base, { team, employee: uid, view: 'employee_day', from: day, to: day }] as [Record<string, any>, Record<string, any>]
  }
  return { t, ctx, setup_report }
}

describe('PreviewTests', () => {
  it('test_preview_adds_once_without_mutating_base', async () => {
    const s = await setUp()
    const [base, params] = await s.setup_report(); const before = deepcopy(base)
    for (let i = 0; i < 2; i++) {
      const result: any = await s.t.run(() => apply_test_sales(base, params, s.ctx))
      expect(Number(result['metrics']['value'])).toBe(350100)
      expect(result['metrics']['count']).toBe(3)
      expect(result['metrics']['ad_cost']).toBe('20')
      expect(result['test_preview']['order_count']).toBe(1)
      expect(result['metrics']['ratio_applicable']).toBe(false)
    }
    expect(base).toEqual(before)
  })

  it('test_scope_and_filters', async () => {
    const s = await setUp(); const t = s.t
    const [base, params] = await s.setup_report()
    const status = async (p: Promise<unknown>) => { try { await p; return 0 } catch (e: any) { return e.status } }
    expect(await status(t.run(() => apply_test_sales(base, { ...params, team: 'other' }, s.ctx)))).toBe(403)
    expect(await status(t.run(() => apply_test_sales(base, params, { ...s.ctx, role: 'ads' })))).toBe(403)
    let result: any = await t.run(() => apply_test_sales(base, { ...params, employee: 'other' }, s.ctx))
    expect(result['test_preview']['order_count']).toBe(0)
    expect(result['metrics']['value']).toBe('100')
    result = await t.run(() => apply_test_sales(base, { ...params, from: '2020-01-01', to: '2020-01-01' }, s.ctx))
    expect(result['test_preview']['order_count']).toBe(0)
  })
})
