// sheet_health.py (ADR-0126) has no Python tests in the prod image. Node checks of the tab: the CRM tasks, the
// pairing of Sheet rows with CRM orders (phone + 2 minutes), the 90% totals (ADR-0075) and the cost Sheet's
// missing accounts. Modules the tab calls that are not ported yet (or need unported ones) are replaced by
// fixtures: ads_code_fix.code_targets, campaign_source.detail, google_ads (reader), webcake_history (payload is
// copied from Python), webcake_manage / webcake_teams (copied from Python).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const fx = vi.hoisted(() => ({ targets: {} as Record<string, [string, string, boolean]>, fb: null as any, reads: 0 }))

vi.mock('./ads_code_fix.js', () => ({ CODE_KEY: 'code:', code_targets: async () => fx.targets }))
vi.mock('./campaign_source.js', () => ({ detail: async () => { if (!fx.fb) throw new Error('down'); return fx.fb } }))
vi.mock('./google_ads_codes.js', () => ({ suggested: async () => ['DAT'] }))
vi.mock('./google_ads.js', () => {
  class ReaderError extends Error {
    code: string
    constructor(code: string) { super(code); this.code = code }
  }
  return {
    ReaderError, MESSAGES: { permission: 'Chưa có quyền MCC.' },
    read: async () => { fx.reads += 1; throw new ReaderError('sheet_permission') },
    sync_payload: async () => ({ last_error: 'token' }),
  }
})
vi.mock('./webcake_history.js', () => ({
  LABELS: { duplicate_auto_excluded: 'Tự loại: trùng đơn' },
  payload(row: any) {
    const d = structuredClone(row.details)
    d.inserted_at = row.created; d.display_id = row.display_id
    d.page_id = row.page_id; d.page_name = row.page_name
    return d
  },
}))
vi.mock('./webcake_manage.js', () => ({
  require_connections(ctx: any) { if (!['ceo', 'leader', 'ads', 'viewer'].includes(ctx.role)) throw permissionDenied('Kế toán và Team BackOffice không dùng màn Cấu hình kết nối.') },
}))
vi.mock('./webcake_teams.js', () => ({
  require_team(ctx: any, team: unknown, write = false) {
    const ok = (!write || ['ceo', 'leader'].includes(ctx.role)) && (ctx.teams ?? []).some((t: any) => t.uuid === String(team))
    if (!ok) throw permissionDenied('Team không thuộc phạm vi kết nối Webcake.')
  },
}))

const sh = await import('./sheet_health.js')

const URL_ = '/api/v1/crm/webcake/manage/sheets/health/'

describe('sheet_health (node port)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => app.mount(URL_, sh.SheetHealthView)])
    t.rt.now = () => new Date('2026-12-10T05:00:00Z')
    team = randomUUID()
    const teams = [{ uuid: team, code: 'EDU', name: 'EDU' }]
    ctx = { role: 'leader', employee_uuid: randomUUID(), team_uuid: team, teams, write_teams: teams, employees: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    fx.targets = {}
    fx.fb = null
    fx.reads = 0
  })

  it('small helpers keep the Python results', () => {
    expect(sh.month_of('2026-02')).toEqual(['2026-02-01', '2026-02-28'])
    expect(sh.month_of('2024-02')).toEqual(['2024-02-01', '2024-02-29'])
    expect(t.run(() => sh.month_of('2026-13'))).toEqual(['2026-12-01', '2026-12-31'])
    expect(t.run(() => sh.month_of(null))).toEqual(['2026-12-01', '2026-12-31'])
    expect(sh.mask('+63 917 111 0050')).toBe('63•••0050')
    expect(sh.mask('12345')).toBe('')
    expect(sh.money(null)).toBeNull()
    const [fb, gg] = sh.sheet_accounts([['act_123456789012345', ' 1234567890123456 ', '123-456-7890', 'x'], 'skip', [null, 12]])
    expect([[...fb], [...gg]]).toEqual([['123456789012345', '1234567890123456'], ['1234567890']])
  })

  it('compares the order Sheet with CRM orders and explains the difference', async () => {
    const page = randomUUID(), person = randomUUID(), stand_in = randomUUID()
    fx.targets = { [stand_in]: ['00000000-0000-0000-0000-000000000000', 'NEWCODE', false] }
    await t.run(async () => {
      const src = await create('WebcakeSheetSource', { team_uuid: team, spreadsheet_id: 'S'.repeat(30), gid: '0', title: 'T12 EDU', created_by: person, kind: 'orders' })
      const row = (at: string, phone: string, code = 'QA_A', option = 'Buy 1 = 699 PHP') =>
        [at, 'QA', phone, '', '', '', '', '63', option, 'USB', code, '', '']
      await sh.remember_rows(src, { title: 'T12 EDU', rows: [
        ['Thời gian'],
        row('2026-12-05 10:00:00', '639171110050'), // in CRM (30 s later), with shipping
        row('2026-12-06 09:00:00', '639171110060'), // never received
        row('2026-12-07 08:00:00', '639171110070'), // received, waiting review
        row('2026-12-10 11:45:00', '639171110080'), // 15 minutes old
        row('2026-11-30 23:00:00', '639171110090'), // other month
      ] })
      const binding = async (employee: string, key = '') => (await create('WebcakeReportBinding', {
        organization_id: 'org', page_id: page, employee_uuid: employee, team_uuid: team, date_from: '2026-12-01',
        new_orders_from: '2026-12-01T00:00:00+07:00', price_mode: 'source', currency: 'PHP', attribution_key: key,
      })).id
      const order = async (b: number, phone: string, at: string, amount: string, ship: string, n: number) => {
        const s = await create('WebcakeSourceOrder', {
          organization_id: 'org', source_id: randomUUID(), display_id: String(n), page_name: 'Page QA', source_created_at: at,
          source_updated_at: at, amount, currency: 'PHP', details: { phone_number: phone, shipping_fee: ship }, last_seen_at: at,
        })
        await create('WebcakeReportOrder', { date: at.slice(0, 10), state: 'accepted', reason: '', amount, currency: 'PHP', binding_id: b, source_id: s.id })
      }
      const mine = await binding(person)
      await order(mine, '639171110050', '2026-12-05T03:00:30Z', '699.00', '100', 1)
      await order(mine, '639171119999', '2026-12-08T03:00:00Z', '1199.00', '0', 2)
      await order(await binding(stand_in, 'code:NEWCODE'), '639171118888', '2026-12-09T03:00:00Z', '699.00', '0', 3)
      await create('WebcakeWebhookInbox', {
        organization_id: 'org', page_id: page, payload: { inserted_at: '2026-12-07 08:01:00' }, normalized_phone: '639171110070',
        state: 'pending', reason: 'unknown_or_ambiguous_ads_code', team_uuid: team, source_day: '2026-12-07', attribution: { radio_code: 'qa_x ' },
        received_at: '2026-12-07T01:01:00Z', last_received_at: '2026-12-07T01:01:00Z',
      })
    })
    const r = await t.request('GET', `${URL_}?team=${team}&month=2026-12`)
    expect(r.status, r.text).toBe(200)
    expect(r.headers['cache-control']).toBe('private, no-store')
    const data = r.json
    expect(Object.keys(data)).toEqual(['team', 'month', 'orders', 'costs', 'built_at'])
    expect(data.built_at).toBe('2026-12-10T05:00:00+00:00')
    expect(data.orders.sheet).toEqual({ read_at: '2026-12-10T05:00:00+00:00', error: '', error_text: '' })
    // The stand-in of a code nobody holds (counted, 699 PHP x 398 x 90%) and a waiting order of an unknown code.
    expect(data.orders.tasks).toEqual([{
      kind: 'unowned_codes', level: 'bad', codes: [{ code: 'NEWCODE', orders: 1, amount: '250382' }, { code: 'QA_X', orders: 1, amount: '0' }],
      orders: 2, title: '2 mã Ads chưa có nhân sự · 2 đơn chưa tính cho ai',
      steps: ['Mở hồ sơ ERP của người chạy mã.', 'Điền ô Mã Ads đúng như trên form.', 'Lưu: đơn của mã đó tự chuyển sang người này.'],
      action: { label: 'Mở hồ sơ ERP', target: 'erp_people' },
    }])
    const c = data.orders.compare
    // CRM: (699 + 100 ship + 1199 + 699) PHP x 398 = 1,073,406 VND; shown 90%.
    expect([c.crm_total, c.sheet_total, c.difference, c.crm_orders, c.sheet_orders, c.unpriced_rows]).toEqual(['966065', '0', '966065', 3, 4, 4])
    expect(c.reasons.map((x: any) => [x.kind, x.orders, x.amount])).toEqual([
      ['rate', 0, '0'], ['sheet_only', 2, '0'], ['pending', 1, '0'], ['crm_only', 2, '679864'], ['shipping', 1, '35820'], ['unpriced', 1, '250382']])
    expect(c.reasons[0].detail).toContain('(1 PHP = 398 ₫)')
    expect(c.sheet_only.map((x: any) => [x.at, x.phone, x.why])).toEqual([
      ['2026-12-10T11:45:00+07:00', '63•••0080', 'recent'], ['2026-12-07T08:00:00+07:00', '63•••0070', 'pending'],
      ['2026-12-06T09:00:00+07:00', '63•••0060', 'not_received']])
    expect(Object.keys(c.sheet_only[0])).toEqual(['at', 'phone', 'code', 'product', 'option', 'amount', 'currency', 'why', 'why_text', 'note'])
    expect(c.sheet_only_count).toBe(3)
    expect(c.crm_only).toEqual([
      { at: '2026-12-09T03:00:00+00:00', phone: '63•••8888', page: 'Page QA', amount: '699', currency: 'PHP' },
      { at: '2026-12-08T03:00:00+00:00', phone: '63•••9999', page: 'Page QA', amount: '1199', currency: 'PHP' }])
    expect(c.crm_only_count).toBe(2)
    expect(data.costs).toEqual({ sources: [], sheet: null, tasks: [], missing_accounts: null, compare: null,
      compare_note: 'Chưa so tổng CPQC: cần mẫu cột của Sheet chi phí (cột ngày, tài khoản, tiền, tỷ giá).' })
    expect(JSON.stringify(data)).not.toContain('639171110050')
  })

  it('an unreadable Sheet shows its error; cost tasks and missing accounts come from CRM data; answers are cached', async () => {
    fx.fb = {
      tokens: [{ label: 'Token 2', status: 'token_error', accounts: 3 }, { label: 'Token 1', status: 'ok' }],
      accounts: [{ account_id: 'act_1', name: 'A', access: 'missing_permission', token: 't1' }, { account_id: 'act_2', name: 'B', access: 'inactive', account_status: 2 }],
    }
    await t.run(async () => {
      await create('WebcakeSheetSource', { team_uuid: team, spreadsheet_id: 'C'.repeat(30), gid: '7', title: 'Chi phí', created_by: ctx.employee_uuid, kind: 'costs' })
      const gg = await create('GoogleAdsConnection', { team_uuid: team, source_id: 'gteam-0123456789ab', identity: 'x@y' })
      await create('GoogleAdsMcc', { connection_id: gg.uuid, mcc_id: '1112223333', name: '', state: 'permission', added_at: '2026-12-01T00:00:00Z' })
      await create('GoogleAdsAccount', { connection_id: gg.uuid, customer_id: '4445556666', name: 'Gone', currency: 'USD', timezone: 'UTC', manager: false, status: 'ENABLED', available: false })
    })
    const r = await t.request('GET', `${URL_}?team=${team}`)
    expect(r.status, r.text).toBe(200)
    expect(r.json.orders).toEqual({ sources: [], sheet: null, tasks: [], compare: null })
    const costs = r.json.costs
    expect(costs.sheet).toEqual({ read_at: null, error: 'sheet_permission', error_text: 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account.' })
    expect(costs.missing_accounts).toBeNull()
    expect(costs.tasks.map((x: any) => [x.kind, x.title])).toEqual([
      ['token', 'Token 2 Facebook lỗi · 3 tài khoản không đọc được chi phí'],
      ['fb_permission', '1 tài khoản Facebook mất quyền đọc'],
      ['fb_inactive', '1 tài khoản Facebook bị khóa hoặc tạm dừng'],
      ['mcc', 'MCC Google 1112223333 không đọc được'],
      ['gg_sync', 'Lần đọc chi phí Google gần nhất bị lỗi'],
      ['unassigned_cost', '1 mã trên tên chiến dịch Google chưa có người'],
    ])
    expect(costs.tasks[1].accounts).toEqual([{ id: 'act_1', name: 'A', token: 't1' }])
    expect(costs.tasks[3].detail).toBe('Chưa có quyền MCC.')
    expect(costs.tasks[4].detail).toBe('token')
    // Cached for the Team, month and role: the reader is not asked again.
    const reads = fx.reads
    expect((await t.request('GET', `${URL_}?team=${team}`)).json).toEqual(r.json)
    expect(fx.reads).toBe(reads)
    // Missing accounts once the cost Sheet can be read.
    await t.run(async () => {
      const src = (await t.db.query('SELECT * FROM crm_domain_webcakesheetsource')).rows[0]
      await sh.remember_rows(src, { rows: [['act_123456789012345', '444-555-6666', '777-888-9999']] })
      expect(await sh.missing_accounts(team, [['act_123456789012345', '444-555-6666', '777-888-9999']])).toEqual([
        { id: 'act_123456789012345', platform: 'Facebook', why: 'not_added', why_text: 'Chưa thêm vào CRM' },
        { id: '444-555-6666', name: 'Gone', platform: 'Google', why: 'removed', why_text: 'MCC không còn thấy tài khoản này' },
        { id: '777-888-9999', platform: 'Google', why: 'not_seen', why_text: 'MCC của Team không thấy tài khoản này' },
      ])
    })
  })

  it('only Leaders and the CEO of the Team open the tab', async () => {
    ctx.role = 'ads'
    expect((await t.request('GET', `${URL_}?team=${team}`)).status).toBe(403)
    ctx.role = 'leader'
    expect((await t.request('GET', `${URL_}?team=${randomUUID()}`)).status).toBe(403)
  })
})
