// User 16/12/2026: Mục tiêu tuần / tháng per person (Báo cáo chi phí). Leader/CEO of the Team set; others read their own.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied, validationError } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'

vi.mock('./campaigns.js', () => ({
  allowed_team: (ctx: any, value: unknown) => {
    const v = String(value)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw validationError('UUID không hợp lệ.')
    if (!ctx.teams.some((t: any) => t.uuid === v.toLowerCase())) throw permissionDenied('Team ngoài phạm vi được cấp.')
    return v.toLowerCase()
  },
}))

const { PersonTargetView, weekStarts } = await import('./person_target.js')
const register = (app: App) => app.mount('/api/v1/crm/reports/person-targets/', PersonTargetView)

describe('PersonTarget', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, other: string, leader: string, staff: string, outsider: string
  const URL_ = '/api/v1/crm/reports/person-targets/'
  const put = (body: Record<string, unknown>) => t.request('PUT', URL_, { team, month: '2026-12', employee_uuid: staff, period: 'month', start: '2026-12-01', target: '300000000', version: 0, ...body })

  beforeEach(async () => {
    t = await crmTestApp([register])
    t.rt.now = () => new Date('2026-12-16T05:00:00Z')
    team = randomUUID(); other = randomUUID(); leader = randomUUID(); staff = randomUUID(); outsider = randomUUID()
    const teams = [{ uuid: team, code: 'T01', name: 'Team' }]
    const employees = [{ uuid: leader, code: 'L', name: 'Leader', team_uuid: team }, { uuid: staff, code: 'S', name: 'Staff', team_uuid: team }, { uuid: outsider, code: 'O', name: 'Other', team_uuid: other }]
    ctx = { role: 'leader', employee_uuid: leader, team_uuid: team, teams, write_teams: teams, employees, performance_employees: employees }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  })

  it('weeks are Monday–Sunday cut to the month, keyed by their first day inside it', () => {
    // 01/12/2026 is a Tuesday.
    expect(weekStarts('2026-12')).toEqual(['2026-12-01', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'])
    expect(weekStarts('2027-02')).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'])
  })

  it('leader sets, edits with version, clears; audit kept; month and week stored apart', async () => {
    let r = await put({})
    expect(r.status).toBe(200)
    expect(r.json.results).toEqual([{ employee_uuid: staff, month: { target: '300000000', version: 1 }, weeks: [] }])
    expect(r.json).toMatchObject({ month: '2026-12', days: 31, can_edit: true, team_target: null })
    expect((await put({ target: '1' })).status).toBe(409)
    r = await put({ target: '320000000', version: 1 })
    expect(r.json.results[0].month).toEqual({ target: '320000000', version: 2 })
    r = await put({ period: 'week', start: '2026-12-14', target: '80000000' })
    expect(r.json.results[0].weeks).toEqual([{ start: '2026-12-14', target: '80000000', version: 1 }])
    r = await put({ target: null, version: 2 })
    expect(r.json.results[0].month).toBeNull()
    expect((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_audit WHERE action = $1', ['person_target.update'])).rows[0].n).toBe(4)
  })

  it('rejects bad input and people outside the Team', async () => {
    expect((await put({ employee_uuid: outsider })).status).toBe(400)
    expect((await put({ start: '2026-12-02' })).status).toBe(400)
    expect((await put({ period: 'week', start: '2026-12-15' })).status).toBe(400)
    expect((await put({ period: 'day' })).status).toBe(400)
    for (const target of ['-1', '1.5', 'abc', 12.5]) expect((await put({ target })).status).toBe(400)
    expect((await put({ extra: 1 })).status).toBe(400)
    expect((await t.request('PUT', URL_, { team: other, month: '2026-12', employee_uuid: outsider, period: 'month', start: '2026-12-01', target: '1', version: 0 })).status).toBe(403)
  })

  it('staff cannot edit and read only their own targets', async () => {
    await put({})
    await put({ employee_uuid: leader })
    ctx.role = 'ads'; ctx.employee_uuid = staff; ctx.write_teams = []
    expect((await put({ target: '1', version: 1 })).status).toBe(403)
    const r = await t.request('GET', `${URL_}?team=${team}&month=2026-12`)
    expect(r.status).toBe(200)
    expect(r.json.can_edit).toBe(false)
    expect(r.json.results.map((p: any) => p.employee_uuid)).toEqual([staff])
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect((await t.request('GET', `${URL_}?team=${team}&month=2026-13`)).status).toBe(400)
  })
})
