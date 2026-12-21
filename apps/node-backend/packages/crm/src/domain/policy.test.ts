// Port of test_team_read_access.py (require_write parts; the /orders/ and /imports/ parts need the views).
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiError } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { allowed_batch, performance_scope, require_write, scope } from './policy.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const HAS_URLS = has('./urls.ts')

function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}
const denied = (fn: () => unknown) => {
  try { fn() } catch (e) { expect(e).toBeInstanceOf(ApiError); expect((e as ApiError).status).toBe(403); return }
  throw new Error('PermissionDenied not raised')
}

describe('TeamReadAccessTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let own: any, other: any
  beforeEach(async () => {
    const register = HAS_URLS ? [(await import('./urls.js' as string)).register] : []
    t = await crmTestApp(register)
    ctx = context('viewer')
    Object.assign(ctx, { team_read_access: true, can_read_contacts: true, write_teams: [] })
    ctx.teams = ctx.teams.slice(0, 1)
    t.erp.context = ctx
    own = await t.run(() => create('Order', { code: 'same-team', date: '2026-11-01', team_uuid: ctx.team_uuid, employee_uuid: randomUUID(), customer_name: 'QA customer', customer_phone: '0900000000' }))
    other = await t.run(() => create('Order', { code: 'other-team', date: '2026-11-01', team_uuid: randomUUID(), employee_uuid: randomUUID(), customer_name: 'Other customer' }))
  })
  const visibleCodes = async () => (await t.db.query(`SELECT code FROM crm_domain_order WHERE ${scope(null, ctx)} ORDER BY code`)).rows.map((r: any) => r.code)

  it('test_viewer_reads_colleague_contacts_but_not_other_team', async () => {
    expect(await visibleCodes()).toEqual(['same-team'])
    if (!HAS_URLS) return
    const response = await t.request('GET', '/api/v1/crm/orders/')
    expect(response.status).toBe(200)
    expect(response.json.count).toBe(1)
    expect(response.json.results[0].customer_phone).toBe('0900000000')
    expect((await t.request('GET', `/api/v1/crm/orders/${other.uuid}/`)).status).toBe(404)
    expect((await t.request('GET', `/api/v1/crm/orders/?team=${other.team_uuid}`)).json.count).toBe(0)
  })

  it('test_backoffice_scope_reads_both_without_write', async () => {
    ctx.teams.push({ uuid: String(other.team_uuid), name: 'Other', code: 'OTHER' })
    expect(await visibleCodes()).toEqual(['other-team', 'same-team'])
    if (HAS_URLS) expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(2)
    denied(() => require_write(ctx, 'orders'))
    if (HAS_URLS) expect((await t.request('GET', '/api/v1/crm/imports/')).status).toBe(403)
  })

  it('test_no_team_has_empty_list_and_guessed_uuid_denied', async () => {
    ctx.teams = []
    expect(await visibleCodes()).toEqual([])
    if (!HAS_URLS) return
    expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
    expect((await t.request('GET', `/api/v1/crm/orders/${own.uuid}/`)).status).toBe(404)
  })

  it('test_ads_expanded_read_preserves_legacy_write_denial', async () => {
    ctx.role = 'ads'
    if (HAS_URLS) {
      const response = await t.request('GET', `/api/v1/crm/orders/${own.uuid}/`)
      expect(response.status).toBe(200)
      expect(response.json.customer_phone).toBe('0900000000')
    }
    denied(() => require_write(ctx, 'orders'))
  })

  it.skipIf(!HAS_URLS)('test_viewer_cannot_read_source_secrets_or_cod', async () => {
    for (const url of ['/api/v1/crm/settlements/', '/api/v1/crm/facebook/status/']) {
      expect([403, 404]).toContain((await t.request('GET', url)).status)
    }
  })
})

// Not in the Python suite as its own file: the remaining policy rules.
describe('policy rules', () => {
  it('require_write, scopes and batches', () => {
    const ctx = context('leader')
    require_write(ctx, 'orders')
    denied(() => require_write(ctx, 'settlements'))
    denied(() => require_write(ctx, 'sheet_metrics'))
    denied(() => require_write({ ...ctx, scope_version: 2, teams: [] }, 'orders'))
    require_write({ ...ctx, role: 'ceo' }, 'settlements')
    denied(() => require_write({ ...ctx, role: 'accountant' }, 'performance'))
    expect(scope(null, { ...ctx, role: 'ceo' })).toBe('TRUE')
    expect(scope(null, { ...ctx, role: 'ads' }, { alias: 'o' })).toBe(`(o.team_uuid IN ('${ctx.teams[0].uuid}', '${ctx.teams[1].uuid}') AND o.employee_uuid = '${ctx.employee_uuid}' AND o.team_uuid IN ('${ctx.team_uuid}'))`)
    expect(performance_scope(null, { ...ctx, role: 'ads', team_uuid: 'x' })).toBe('FALSE')
    allowed_batch({ kind: 'orders', team_uuids: [ctx.team_uuid], actor_uuid: ctx.employee_uuid }, ctx)
    denied(() => allowed_batch({ kind: 'orders', team_uuids: [ctx.team_uuid], actor_uuid: 'someone' }, ctx))
  })
})
