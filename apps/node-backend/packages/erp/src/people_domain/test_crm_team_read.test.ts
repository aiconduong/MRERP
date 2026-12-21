// Port of people_domain/test_crm_team_read.py (CRMTeamReadTests, @override_settings(CRM_TEAM_READ_ACCESS=True)).
import { ApiError, type AuthUser, type Db, authUser, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { crm_context, crm_reads } from './crm_bridge.js'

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

  // ADR-0167: only Kế toán with company read and the admin login edit campaign name rules beyond their CRM role.
  it('campaign name rules go to Kế toán and the admin, not to the rest of BackOffice', async () => {
    const title = (name: string) => t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [name, s.employees['staff.demo']])
    await title('Kế toán')
    expect((await ctx()).camp_rule_teams).toEqual([])
    companyRead(s.alpha)
    const c = await ctx()
    expect(uuids(c.camp_rule_teams)).toEqual(new Set([s.alpha, s.beta]))
    expect(c.role).toBe('viewer')
    expect(c.write_teams).toEqual([])
    await title('HCNS')
    expect((await ctx()).camp_rule_teams).toEqual([])
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [s.users['hr.demo']])
    const admin = await ctx('hr.demo')
    expect(uuids(admin.camp_rule_teams)).toEqual(new Set([s.alpha, s.beta]))
    expect(admin.teams).toEqual([])
  })

  // User 18/12/2026: "nhân sự nào không có team CRM thì không được vào". The server refuses, not only the screen.
  it('a person without a CRM Team is refused, not given an empty CRM', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [s.employees['staff.demo']])
    await expect(ctx()).rejects.toMatchObject({ status: 403 })
    // A Team that was switched off counts as no Team.
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [s.beta, s.employees['staff.demo']])
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [s.beta])
    await expect(ctx()).rejects.toMatchObject({ status: 403 })
  })

  // User 15/12/2026, kept 18/12/2026: the admin login (no Team) still opens CRM and sees nothing.
  it('the admin login without a Team still gets an empty CRM', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [s.employees['staff.demo']])
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [s.users['staff.demo']])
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
    await t.db.query(`UPDATE people_domain_employee SET rank = 'leader' WHERE uuid = $1`, [s.employees['staff.demo']]) // 18/12/2026
    await makeLeader(t.db, s.beta, s.employees['staff.demo'])
    companyRead(s.alpha)
    const c = await ctx()
    expect(c.role).toBe('leader')
    expect(c.teams.length).toBeGreaterThan(c.write_teams.length)
    expect(uuids(c.write_teams)).toEqual(new Set([s.beta]))
  })

  // User 18/12/2026 (mockup approved): "Quyền MRECRM" says what each person reads; it must match what CRM really gives.
  it('the read scope shown on the access screen matches the CRM context', async () => {
    companyRead(s.beta) // other.demo reads the company; hr.demo has no Team; leader.demo and staff.demo read Alpha
    const check = async () => {
      const reads = await t.run(() => crm_reads()) as Map<string, string>
      const real: Record<string, string> = {}, shown: Record<string, string> = {}
      for (const [name, uuid] of Object.entries(s.employees)) {
        const c = await ctx(name).catch(e => { expect(e.status).toBe(403); return null })
        real[name] = !c ? 'none' : c.company_scope ? 'company' : 'team'
        shown[name] = reads.get(uuid)!
      }
      expect(shown).toEqual(real)
      return shown
    }
    expect(await check()).toEqual({ 'ceo.demo': 'company', 'hr.demo': 'none', 'leader.demo': 'team', 'staff.demo': 'team', 'other.demo': 'company' })
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [s.employees['other.demo']])
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users['ceo.demo']])
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [s.alpha])
    expect(new Set(Object.values(await check()))).toEqual(new Set(['none']))
  })

  // Permission audit 18/12/2026: the leader grant counts only while ERP still ranks the person as Leader.
  it('a demoted Leader keeps reading their Team but writes nothing', async () => {
    const c0 = await t.db.query(`INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), 'leader', 1, $1)`, [s.employees['leader.demo']])
    expect(c0.rowCount).toBe(1)
    expect(uuids((await ctx('leader.demo')).write_teams)).toEqual(new Set([s.alpha]))
    await t.db.query(`UPDATE people_domain_employee SET rank = 'staff' WHERE uuid = $1`, [s.employees['leader.demo']])
    const c = await ctx('leader.demo')
    expect(c.role).toBe('viewer')
    expect(c.write_teams).toEqual([])
    expect(uuids(c.teams)).toEqual(new Set([s.alpha]))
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
    // 18/12/2026: no readable Team left means no CRM at all.
    await expect(ctx()).rejects.toMatchObject({ status: 403 })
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
