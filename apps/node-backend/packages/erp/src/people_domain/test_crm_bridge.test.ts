// Port of people_domain/test_crm_bridge.py (CRMBridgeTests). seed_demo is reproduced by seedDemo() below.
import { type App, type Db } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { CRMContextView, CRMGrantView } from './crm_bridge.js'

const registerCrm = (app: App) => {
  app.mount('/api/v1/integrations/crm/context/', CRMContextView)
  app.mount('/api/v1/people/access/crm/', CRMGrantView)
}

/** people_domain seed_demo: Teams Alpha/Beta, five demo accounts, one probation person without account. */
async function seedDemo(db: Db) {
  const alpha = await makeTeam(db, { code: 'ALPHA', name: 'Alpha' })
  const beta = await makeTeam(db, { code: 'BETA', name: 'Beta' })
  const demos: [string, string, string, string, string | null][] = [
    ['ceo.demo', 'CEO01', 'ceo', 'People CEO', null],
    ['hr.demo', 'HRA01', 'staff', 'People HR', null],
    ['leader.demo', 'LDR01', 'leader', 'People Leader', alpha],
    ['staff.demo', 'STF01', 'staff', 'People Staff', alpha],
    ['other.demo', 'OTH01', 'staff', 'People Staff', beta],
  ]
  const users: Record<string, number> = {}, employees: Record<string, string> = {}
  for (const [username, code, rank, group, team] of demos) {
    users[username] = await makeUser(db, { username, password: 'qa-crm-only-password', groups: [group] })
    employees[username] = await makeEmployee(db, { code, userId: users[username], name: username, rank, teamId: team, status: 'official' })
  }
  await makeEmployee(db, { code: 'TRY-ALPHA-01', name: 'Probation', teamId: alpha, status: 'probation' })
  await makeLeader(db, alpha, employees['leader.demo'])
  return { alpha, beta, users, employees }
}

async function grant(db: Db, employee: string, role: string) {
  await db.query(`INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), $1, 1, $2)
    ON CONFLICT (employee_id) DO UPDATE SET role = EXCLUDED.role`, [role, employee])
}

describe('CRMBridgeTests', () => {
  let t: TestApp
  let s: Awaited<ReturnType<typeof seedDemo>>
  beforeEach(async () => {
    t = await erpTestApp([registerCrm])
    s = await seedDemo(t.db)
  })
  const login = (username: string) => t.client.login(s.users[username])

  // Permission audit 18/12/2026: the leader grant has no effect below rank Leader, so it is refused, not stored silently.
  it('the leader grant goes only to ERP rank Leader', async () => {
    await login('ceo.demo')
    const give = (who: string) => t.client.post('/api/v1/people/access/crm/', { employee_uuid: s.employees[who], role: 'leader', version: 0 })
    expect((await give('staff.demo')).status).toBe(400)
    expect((await give('leader.demo')).status).toBe(200)
    const rows = (await t.client.get('/api/v1/people/access/crm/')).json as any[]
    expect(rows.find(r => r.employee_code === 'LDR01').rank).toBe('leader')
  })

  it('test_requires_explicit_grant_and_redacts_hr_fields', async () => {
    await login('staff.demo')
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
    await grant(t.db, s.employees['staff.demo'], 'ads')
    const r = await t.client.get('/api/v1/integrations/crm/context/')
    expect(r.status).toBe(200)
    expect(r.json.employees.length).toBe(1)
    expect(r.text).not.toContain('national_id')
    expect(r.text).not.toContain('address')
    expect(r.json).toHaveProperty('performance_employees')
    expect(r.json.performance_employees.every((e: any) => e.team_uuid === s.alpha)).toBe(true)
    // The Python test still lists the pre-ADR-0087/0121 keys; production also sends ads_code, market and joined_on.
    for (const e of r.json.performance_employees) {
      expect(new Set(Object.keys(e))).toEqual(new Set(['uuid', 'code', 'ads_code', 'name', 'job_title', 'market', 'rank', 'team_uuid', 'joined_on']))
    }
  })

  it('test_ceo_grants_without_changing_erp_groups_and_stale_conflicts', async () => {
    await login('ceo.demo')
    const groups = async () => (await t.db.query('SELECT group_id FROM auth_user_groups WHERE user_id = $1 ORDER BY group_id', [s.users['staff.demo']])).rows
    const old = await groups()
    const body = { employee_uuid: s.employees['staff.demo'], role: 'ads', version: 0 }
    const first = await t.client.post('/api/v1/people/access/crm/', body)
    expect(first.status).toBe(200)
    expect(first.json).toEqual({ role: 'ads', version: 1 })
    const second = await t.client.post('/api/v1/people/access/crm/', body)
    expect(second.status).toBe(409)
    expect(second.json).toEqual({ detail: 'Quyền đã thay đổi. Tải lại trước khi lưu.' })
    expect(await groups()).toEqual(old)
    const audit = await t.db.query(`SELECT * FROM people_domain_auditevent WHERE action = 'people.crm_access.changed'`)
    expect(audit.rows.length).toBe(1)
    expect(audit.rows[0].target_type).toBe('Employee')
    expect(audit.rows[0].changes).toEqual({ from: '', to: 'ads' })
  })

  it('test_non_ceo_cannot_grant', async () => {
    await login('leader.demo')
    expect((await t.client.get('/api/v1/people/access/crm/')).status).toBe(403)
    const r = await t.client.post('/api/v1/people/access/crm/', { employee_uuid: s.employees['staff.demo'], role: 'ads', version: 0 })
    expect(r.status).toBe(403)
    expect(r.json.detail).toBe('Chỉ CEO được cấp quyền CRM.')
  })

  it('test_webcake_eligibility_tracks_locked_target', async () => {
    await grant(t.db, s.employees['ceo.demo'], 'ceo')
    await login('ceo.demo')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users['staff.demo']])
    const r = await t.client.get('/api/v1/integrations/crm/context/')
    expect(r.status).toBe(200)
    const e = r.json.employees.find((x: any) => x.uuid === s.employees['staff.demo'])
    expect(e.webcake_eligible).toBe(false)
  })

  it('test_locked_and_terminated_context_denied', async () => {
    await grant(t.db, s.employees['staff.demo'], 'ads')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users['staff.demo']])
    await login('staff.demo')
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users['staff.demo']])
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [s.employees['staff.demo']])
    await login('staff.demo')
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
  })

  it('test_bridge_unavailable_in_production', async () => {
    t.config.env = 'production'
    await login('ceo.demo')
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
  })

  it('test_post_context_enforces_csrf_for_real_session', async () => {
    await grant(t.db, s.employees['staff.demo'], 'ads')
    await login('staff.demo')
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(200)
    expect((await t.client.post('/api/v1/integrations/crm/context/', {}, { 'x-csrftoken': '' })).status).toBe(403)
  })

  it('test_revoke_and_team_scope_take_effect_on_next_request', async () => {
    await grant(t.db, s.employees['leader.demo'], 'leader')
    await login('leader.demo')
    const r = await t.client.get('/api/v1/integrations/crm/context/')
    expect(r.status).toBe(200)
    expect(r.json.teams.length).toBeGreaterThan(0)
    await t.db.query(`UPDATE people_domain_crmaccessgrant SET role = '' WHERE employee_id = $1`, [s.employees['leader.demo']])
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
  })

  // Extra checks of the exact production payload (no Python equivalent).
  it('context payload keeps the Django key order and shapes', async () => {
    await grant(t.db, s.employees['leader.demo'], 'leader')
    await t.db.query(`UPDATE people_domain_employee SET market = 'PH' WHERE uuid = ANY($1::uuid[])`, [[s.employees['leader.demo'], s.employees['staff.demo']]])
    await login('leader.demo')
    const r = await t.client.get('/api/v1/integrations/crm/context/')
    expect(Object.keys(r.json)).toEqual(['employee_uuid', 'display_name', 'role', 'unit_scope', 'mkt_sales_gross', 'team_uuid', 'own_team_uuids', 'default_team_uuid',
      'company_scope', 'team_read_access', 'scope_version', 'can_read_contacts', 'write_teams', 'camp_rule_teams', 'webcake_teams', 'teams', 'employees',
      'performance_employees', 'former_employees'])
    expect(r.json.teams).toEqual([{ uuid: s.alpha, code: 'ALPHA', name: 'Alpha', units: [], market: 'PH', markets: ['PH'] }])
    expect(r.json.default_team_uuid).toBe(s.alpha)
    expect(r.json.scope_version).toBe(1)
    expect(r.json.employees.map((e: any) => e.code)).toEqual(['LDR01', 'STF01', 'TRY-ALPHA-01'])
    expect(r.json.employees[2].webcake_eligible).toBe(false)
  })

  it('grant input errors use the DRF shape', async () => {
    await login('ceo.demo')
    let r = await t.client.post('/api/v1/people/access/crm/', { employee_uuid: 'x', role: 'boss', version: -1 })
    expect(r.status).toBe(400)
    expect(Object.keys(r.json.errors)).toEqual(['employee_uuid', 'role', 'version'])
    r = await t.client.post('/api/v1/people/access/crm/', { employee_uuid: s.employees['other.demo'], role: 'ceo', version: 0 })
    expect(r.status).toBe(400)
    expect(r.json.detail).toBe('Gói CEO chỉ cấp cho nhân sự CEO.')
    r = await t.client.post('/api/v1/people/access/crm/', { employee_uuid: '00000000-0000-0000-0000-000000000000', role: 'ads', version: 0 })
    expect(r.status).toBe(404)
    r = await t.client.post('/api/v1/people/access/crm/', { employee_uuid: s.employees['ceo.demo'], role: 'ads', version: 0 })
    expect(r.status).toBe(403)
    const list = await t.client.get('/api/v1/people/access/crm/')
    expect(list.status).toBe(200)
    expect(list.json.map((x: any) => x.employee_code)).toEqual(['CEO01', 'HRA01', 'LDR01', 'OTH01', 'STF01', 'TRY-ALPHA-01'])
    expect(list.json[0]).toEqual({ employee_uuid: s.employees['ceo.demo'], employee_code: 'CEO01', display_name: 'ceo.demo', team_name: '', rank: 'ceo', reads: 'none', role: '', version: 0, eligible: true })
  })
})
