// Node checks of webcake_history_attribution (the Python suite has no test file for this module; webcake_history and
// sales_reconciliation exercise it through their own flows).
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { materialize, resolve } from './webcake_history_attribution.js'

const ORG = 'synthetic'

async function setUp() {
  const t = await crmTestApp([])
  const team = randomUUID(), employee = randomUUID(), actor = randomUUID()
  const receiverPolicy = {
    enabled: true, publish_enabled: true, verified_form_submitted: true, organization_id: ORG, team_uuid: team, actor_uuid: actor,
    source_timezone: 'Asia/Ho_Chi_Minh', team_receiver: true, dynamic_page: true, api_configurations: ['x'],
    report_binding: { employee_uuid: null, employee_code: '', currency: 'VND', price_mode: 'source', date_from: '2026-01-01',
      new_orders_from: '2026-01-01T00:00:00+07:00', reporting_enabled: true },
  }
  const receiver = await t.run(() => create('WebcakeEmployeeConnection', {
    organization_id: ORG, team_uuid: team, employee_uuid: null, key_digest: randomUUID().replace(/-/g, ''), policy: receiverPolicy,
  }))
  const ctx = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team, code: 'QAADS', webcake_eligible: true }] }
  const run = { uuid: randomUUID(), organization_id: ORG, team_uuid: team, actor_uuid: actor }
  const page = randomUUID()
  const row = (ads: string, location = 'https://www.webcake.me/preview/x/') => ({
    page_id: page, page_name: 'Synthetic page', details: { location, fields: { radio: { ads } } },
  })
  return { t, team, employee, actor, receiver, ctx, run, page, row }
}

const q = async (t: CrmTestApp, sql: string, params: unknown[] = []) => (await t.db.query(sql, params)).rows as any[]

describe('webcake_history_attribution', () => {
  it('a code of an eligible Team person becomes a new owner and page, inheriting the Team receiver policy', async () => {
    const s = await setUp()
    const [candidate, policy, error] = await s.t.run(() => resolve(s.run, s.row('QAADS'), s.ctx))
    expect(error).toBeNull()
    expect(candidate.pk).toBe(s.page)
    expect(candidate.connection.pk).toBeNull()
    expect(candidate.connection.employee_uuid).toBe(s.employee)
    expect(policy.api_configurations).toBeUndefined()
    expect(policy.team_receiver).toBeUndefined()
    expect(policy).toMatchObject({ dynamic_page: true, require_owner_eligible: true, auto_ads_code: 'QAADS', location: 'https://www.webcake.me/preview/x/' })
    expect(policy.report_binding).toMatchObject({ employee_uuid: s.employee, employee_code: 'QAADS', page_id: s.page })
    expect(await s.t.run(() => materialize(s.run, s.row('QAADS'), candidate, policy, s.ctx))).toBeNull()
    const owners = await q(s.t, 'SELECT * FROM crm_domain_webcakeemployeeconnection WHERE employee_uuid = $1', [s.employee])
    expect(owners.length).toBe(1)
    expect(owners[0].policy.report_binding.page_id).toBeUndefined()
    const pages = await q(s.t, 'SELECT * FROM crm_domain_webcakeconnectedpage')
    expect(pages.map(p => [p.page_id, p.connection_id, p.name])).toEqual([[s.page, owners[0].uuid, 'Synthetic page']])
    const audit = await q(s.t, "SELECT * FROM crm_domain_audit WHERE action = 'webcake_history.page_discovered'")
    expect(audit[0].after).toEqual({ run_uuid: s.run.uuid, team_uuid: s.team, employee_uuid: s.employee })
    // A second resolve of the same page now reads the page's owner.
    const [again, , err] = await s.t.run(() => resolve(s.run, s.row('QAADS'), s.ctx))
    expect(err).toBeNull()
    expect(again.connection.uuid).toBe(owners[0].uuid)
  })

  it('holds unknown codes, other Teams, conflicts and people who cannot publish', async () => {
    const s = await setUp()
    expect((await s.t.run(() => resolve(s.run, s.row('NOBODY'), s.ctx)))[2]).toBe('page_unmapped')
    expect((await s.t.run(() => resolve(s.run, s.row(''), s.ctx)))[2]).toBe('page_unmapped')
    const locked = { ...s.ctx, employees: [{ ...s.ctx.employees[0], webcake_eligible: false }] }
    expect((await s.t.run(() => resolve(s.run, s.row('QAADS'), locked)))[2]).toBe('employee_unavailable')
    // A page owned by another employee of the Team: the form code may not move it.
    const other = await s.t.run(() => create('WebcakeEmployeeConnection', {
      organization_id: ORG, team_uuid: s.team, employee_uuid: randomUUID(), key_digest: randomUUID().replace(/-/g, ''), policy: s.receiver.policy,
    }))
    await s.t.run(() => create('WebcakeConnectedPage', { page_id: s.page, connection_id: other.uuid, config: {} }))
    expect((await s.t.run(() => resolve(s.run, s.row('QAADS'), s.ctx)))[2]).toBe('page_ads_code_conflict')
    expect((await s.t.run(() => resolve(s.run, s.row('NOBODY'), s.ctx)))[2]).toBe('unknown_or_ambiguous_ads_code')
    // The same page seen from another Team's run is never taken.
    const outside = { ...s.run, team_uuid: randomUUID() }
    expect((await s.t.run(() => resolve(outside, s.row('QAADS'), s.ctx)))[2]).toBe('page_unmapped')
  })
})
