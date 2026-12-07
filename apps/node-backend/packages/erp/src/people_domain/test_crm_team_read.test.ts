// Port of people_domain/test_crm_team_read.py (CRMTeamReadTests, @override_settings(CRM_TEAM_READ_ACCESS=True)).
import { ApiError, type AuthUser, type Db, authUser, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { crm_context } from './crm_bridge.js'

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
    users[username] = await makeUser(db, { username, groups: [group] })
    employees[username] = await makeEmployee(db, { code, userId: users[username], name: username, rank, teamId: team, status: 'official' })
  }
  await makeEmployee(db, { code: 'TRY-ALPHA-01', name: 'Probation', teamId: alpha, status: 'probation' })
  await makeLeader(db, alpha, employees['leader.demo'])
  return { alpha, beta, users, employees }
}

describe('CRMTeamReadTests', () => {
  let t: TestApp
  let s: Awaited<ReturnType<typeof seedDemo>>
  beforeEach(async () => {
    t = await erpTestApp([], { config: { extra: { MRERP_CRM_TEAM_READ_ACCESS: 'true' } } })
    s = await seedDemo(t.db)
  })
  /** self.staff.identity_user, reloaded like Django's in-memory instance after each save. */
  const user = async (username = 'staff.demo'): Promise<AuthUser> => authUser(t.db, (await userById(t.db, s.users[username]))!)
  const ctx = async (username = 'staff.demo') => t.run(async () => crm_context(await user(username))) as Promise<Record<string, any>>
  const uuids = (teams: { uuid: string }[]) => new Set(teams.map(x => x.uuid))
  const companyRead = (uuid: string) => { t.config.extra.MRERP_CRM_COMPANY_READ_TEAM_UUIDS = uuid }
  const grant = (role: string) => t.db.query(`INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), $1, 1, $2)
    ON CONFLICT (employee_id) DO UPDATE SET role = EXCLUDED.role`, [role, s.employees['staff.demo']])

  it('test_no_grant_has_read_access_not_write_role', async () => {
    await t.db.query('DELETE FROM people_domain_crmaccessgrant WHERE employee_id = $1', [s.employees['staff.demo']])
    const c = await ctx()
    expect(c.role).toBe('viewer')
    expect(c.write_teams).toEqual([])
    expect(uuids(c.teams)).toEqual(new Set([s.alpha]))
    expect(c.can_read_contacts).toBe(true)
  })

  it('test_backoffice_uses_uuid_and_does_not_elevate_role', async () => {
    companyRead(s.alpha)
    const c = await ctx()
    expect(c.company_scope).toBe(true)
    expect(c.teams.length).toBeGreaterThan(1)
    expect(c.role).not.toBe('ceo')
  })

  it('test_no_team_has_no_data', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [s.employees['staff.demo']])
    const c = await ctx()
    expect(c.teams).toEqual([])
    expect(c.employees).toEqual([])
  })

  it('test_staff_with_old_leadership_link_cannot_read_another_team', async () => {
    await makeLeader(t.db, s.beta, s.employees['staff.demo'])
    const c = await ctx()
    expect(uuids(c.teams)).toEqual(new Set([s.alpha]))
  })

  it('test_ceo_reads_all_active_teams', async () => {
    const c = await ctx('ceo.demo')
    const all = (await t.db.query<{ uuid: string }>('SELECT uuid FROM people_domain_team WHERE is_active')).rows
    expect(uuids(c.teams)).toEqual(uuids(all))
  })

  it('test_team_change_applies_on_next_context', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [s.beta, s.employees['staff.demo']])
    const c = await ctx()
    expect(uuids(c.teams)).toEqual(new Set([s.beta]))
    expect(uuids(c.teams).has(s.alpha)).toBe(false)
  })

  it('test_backoffice_leader_read_all_write_only_managed', async () => {
    await grant('leader')
    await makeLeader(t.db, s.beta, s.employees['staff.demo'])
    companyRead(s.alpha)
    const c = await ctx()
    expect(c.role).toBe('leader')
    expect(c.teams.length).toBeGreaterThan(c.write_teams.length)
    expect(uuids(c.write_teams)).toEqual(new Set([s.beta]))
  })

  it('test_accountant_without_backoffice_is_team_scoped', async () => {
    await grant('accountant')
    const c = await ctx()
    expect(c.company_scope).toBe(false)
    expect(uuids(c.teams)).toEqual(new Set([s.alpha]))
    expect(c.write_teams).toEqual(c.teams)
  })

  it('test_revoked_grant_removes_write_access_on_next_request', async () => {
    await grant('accountant')
    expect((await ctx()).write_teams.length).toBeGreaterThan(0)
    await t.db.query('DELETE FROM people_domain_crmaccessgrant WHERE employee_id = $1', [s.employees['staff.demo']])
    const result = await ctx()
    expect(result.role).toBe('viewer')
    expect(result.write_teams).toEqual([])
  })

  it('test_inactive_team_removes_read_and_write_scope', async () => {
    await grant('accountant')
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [s.alpha])
    const result = await ctx()
    expect(result.teams).toEqual([])
    expect(result.write_teams).toEqual([])
  })

  it('test_locked_account_and_terminated_employment_cannot_use_company_read', async () => {
    companyRead(s.alpha)
    expect((await ctx()).company_scope).toBe(true)
    for (const mode of ['locked', 'terminated']) {
      await t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [mode !== 'locked', s.users['staff.demo']])
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [mode === 'terminated' ? 'terminated' : 'official', s.employees['staff.demo']])
      // Django keeps the in-memory user (is_active False) while ModelBackend has no permissions for it.
      const u = await user()
      const err = await t.run(() => crm_context(u)).catch(e => e)
      expect(err, mode).toBeInstanceOf(ApiError)
      expect((err as ApiError).status, mode).toBe(403)
    }
  })

  it('expanded scope payload (scope_version 2, webcake_teams leave out company-read Teams)', async () => {
    companyRead(s.alpha)
    const c = await ctx()
    expect(c.scope_version).toBe(2)
    expect(c.team_read_access).toBe(true)
    expect(c.teams.map((x: any) => x.code)).toEqual(['ALPHA', 'BETA'])
    expect(c.webcake_teams.map((x: any) => x.code)).toEqual(['BETA'])
  })
})
