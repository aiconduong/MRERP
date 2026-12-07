// manual_ad_cost.py has no Python tests in the prod image; these check the ported rules of ADR-0112
// (who may add/edit/delete, amount/rate rules, JSON shape, apply() on a cpqc.converted() answer).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied, validationError } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

// campaigns.allowed_team as in campaigns.py (identifier() + Team scope), so the rules here do not depend on that port.
vi.mock('./campaigns.js', () => ({
  allowed_team: (ctx: any, value: unknown) => {
    const v = String(value)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw validationError('UUID không hợp lệ.')
    if (!ctx.teams.some((t: any) => t.uuid === v.toLowerCase())) throw permissionDenied('Team ngoài phạm vi được cấp.')
    return v.toLowerCase()
  },
}))

const { ManualAdCostView, ManualAdCostsView, apply, cell_key, _amount } = await import('./manual_ad_cost.js')

function register(app: App) {
  app.mount('/api/v1/crm/ads/manual-costs/', ManualAdCostsView)
  app.mount('/api/v1/crm/ads/manual-costs/<uuid:uuid>/', ManualAdCostView)
}

describe('ManualAdCost', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, leader: string, ads: string
  const URL_ = '/api/v1/crm/ads/manual-costs/'

  beforeEach(async () => {
    t = await crmTestApp([register])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    team = randomUUID(); leader = randomUUID(); ads = randomUUID()
    const teams = [{ uuid: team, code: 'T01', name: 'Team' }]
    const employees = [{ uuid: leader, code: 'B', name: 'Leader', team_uuid: team }, { uuid: ads, code: 'A', name: 'Ads', team_uuid: team }]
    ctx = { role: 'leader', employee_uuid: leader, team_uuid: team, teams, write_teams: teams, employees, performance_employees: employees }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  })

  it('leader adds for anyone; JSON keeps the typed amount like the Python object', async () => {
    const r = await t.request('POST', URL_, { team, employee_uuid: ads, date: '2026-12-10', product: '  Sách   mẫu ', amount: '1500000.5', note: 'khác', account_label: 'TK 1' })
    expect(r.status).toBe(201)
    expect(r.json).toMatchObject({ team_uuid: team, employee_uuid: ads, date: '2026-12-10', product: 'Sách mẫu', amount: '1500000.5', currency: 'VND', rate: '1', amount_vnd: '1500000', note: 'KHÁC', account_label: 'TK 1', created_by: leader, version: 1 })
    expect(Object.keys(r.json)).toEqual(['uuid', 'team_uuid', 'employee_uuid', 'date', 'product', 'amount', 'currency', 'rate', 'amount_vnd', 'note', 'account_label', 'created_by', 'version'])
    const audit = (await t.db.query(`SELECT action, after FROM crm_domain_audit`)).rows[0]
    expect(audit.action).toBe('manual_ad_cost.created')
    // An edit reads the stored row (DB scale) and bumps the version.
    const p = await t.request('PATCH', `${URL_}${r.json.uuid}/`, { version: 1, product: 'Khác' })
    expect(p.status).toBe(200)
    expect(p.json).toMatchObject({ product: 'Khác', amount: '1500000.50', rate: '1', amount_vnd: '1500000', version: 2 })
    expect((await t.request('PATCH', `${URL_}${r.json.uuid}/`, { version: 1, product: 'X' })).json).toEqual({ detail: 'version: Dòng vừa được người khác sửa. Tải lại bảng.' })
    expect((await t.request('DELETE', `${URL_}${r.json.uuid}/`)).status).toBe(204)
    expect((await t.request('DELETE', `${URL_}${r.json.uuid}/`)).status).toBe(404)
  })

  it('ads staff only for themselves and only their rows', async () => {
    const r = await t.request('POST', URL_, { team, employee_uuid: ads, date: '2026-12-10', product: 'P', amount: 100 })
    ctx.role = 'ads'; ctx.employee_uuid = ads
    const view = await t.request('GET', `${URL_}?team=${team}`)
    expect(view.json).toEqual({ can_add: true, level: 'own', notes: ['AGENCY', 'TIKTOK', 'GOOGLE', 'KHÁC'], currencies: ['PHP', 'USD', 'VND'], people: [{ uuid: ads, code: 'A', name: 'Ads' }] })
    expect((await t.request('POST', URL_, { team, employee_uuid: leader, date: '2026-12-10', product: 'P', amount: 100 })).json).toEqual({ detail: 'Bạn chỉ thêm chi phí cho chính mình.' })
    expect((await t.request('PATCH', `${URL_}${r.json.uuid}/`, { product: 'Q' })).json).toEqual({ detail: 'Bạn chỉ sửa, xóa dòng do mình tạo.' })
    ctx.role = 'viewer'
    expect((await t.request('GET', `${URL_}?team=${team}`)).json).toMatchObject({ can_add: false, level: null, people: [] })
  })

  it('validation messages', async () => {
    const post = (body: Record<string, unknown>) => t.request('POST', URL_, { team, employee_uuid: ads, date: '2026-12-10', product: 'P', amount: '10', ...body })
    expect((await post({ amount: 'abc' })).json).toEqual({ detail: 'amount: Nhập số tiền.' })
    expect((await post({ amount: '1.001' })).json).toEqual({ detail: 'amount: Số tiền phải lớn hơn 0, tối đa 2 số lẻ.' })
    expect((await post({ amount: '0' })).status).toBe(400)
    expect((await post({ date: '2026-12-16' })).json).toEqual({ detail: 'date: Không nhập chi phí cho ngày chưa tới.' })
    expect((await post({ date: 'x' })).json).toEqual({ detail: 'date: Chọn ngày.' })
    expect((await post({ product: '   ' })).json).toEqual({ detail: 'product: Nhập sản phẩm.' })
    expect((await post({ note: 'abc' })).json).toEqual({ detail: 'note: Chọn ghi chú.' })
    expect((await post({ currency: 'thb' })).json).toEqual({ detail: 'currency: Chưa có tỷ giá THB tháng 12/2026. CEO/Kế toán nhập ở ô tỷ giá tháng.' })
    expect((await post({ employee_uuid: randomUUID() })).json).toEqual({ detail: 'employee_uuid: Chọn nhân sự đang làm việc trong Team.' })
    expect(_amount('1 000').toString()).toBe('1000')
  })

  it('apply adds typed rows to the converted cells and traces', async () => {
    await t.request('POST', URL_, { team, employee_uuid: ads, date: '2026-12-10', product: 'P', amount: '100.5' })
    const key = cell_key(ads, '2026-12-10')
    const answer: [any, any, any, any] = [new Map([[key, { ad_cost: '12.345678', cost_complete: true }]]), [], 'sig', new Map()]
    const [result, issues, signature, traces] = await t.run(() => apply(team, '2026-12-01', '2026-12-31', [{ uuid: ads }], answer, true, null))
    expect(result.get(key)).toEqual({ ad_cost: '112.345678', cost_complete: true, manual_ad_cost: '100.00' })
    expect([issues, signature]).toEqual([[], 'sig'])
    expect(traces.get(key)[0]).toMatchObject({ manual: true, name: 'Nhập tay · P', amount: '100.00', spend: '100.50', currency: 'VND', rate: '1.000000', basis: 'manual' })
    expect(await t.run(() => apply(team, '2026-12-01', '2026-12-31', [{ uuid: ads }], answer, true, 'acc'))).toBe(answer)
  })
})
