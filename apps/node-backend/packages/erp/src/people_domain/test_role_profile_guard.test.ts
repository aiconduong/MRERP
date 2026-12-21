// ADR-0161 (user 16/12/2026: "CEO, Quản trị và HR"): with the matrix adopted, a job title or rank carries rights, so a profile
// edit that would add a sensitive right needs assign_sensitive_role, and nobody grants themself more rights.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeTeam } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { seed_roles, sync_role_groups } from './roles.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('RoleProfileGuard', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const patch = async (userId: number, body: Record<string, unknown>) => {
    const e = await emp(userId)
    return t.client.patch(`/api/v1/people/employees/${e.uuid}/`, { ...body, expected_version: e.version })
  }
  const groupsOf = async (userId: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [userId])).rows.map(r => r.name)
  const grant = async (roleKey: string, codename: string) => {
    const g = (await t.db.query('SELECT group_id FROM people_domain_role WHERE key = $1', [roleKey])).rows[0].group_id
    const p = (await t.db.query('SELECT id FROM auth_permission WHERE codename = $1', [codename])).rows[0].id
    await t.db.query('INSERT INTO auth_group_permissions (group_id, permission_id) VALUES ($1, $2)', [g, p])
  }
  let office: string

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Guard-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    office = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS', team_id = $2 WHERE identity_user_id = $1`, [ids.hr, office])
    await t.run(async () => {
      await seed_roles()
      for (const id of Object.values(ids)) await sync_role_groups(await emp(id))
    })
  })

  it('test_hr_moves_person_to_hcns', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = $2 WHERE identity_user_id = $1', [ids.staff, office])
    await t.client.login(ids.hr)
    const r = await patch(ids.staff, { job_title: 'HCNS' })
    expect(r.status, r.text).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · HCNS', 'Role · Nhân viên'])
  })

  it('test_leader_cannot_grant_sensitive_title', async () => {
    await grant('title:Ads Google', 'view_hr_detail')
    await t.client.login(ids.leader)
    const r = await patch(ids.staff, { job_title: 'Ads Google' })
    expect(r.status, r.text).toBe(403)
    expect(r.text).toContain('Cần CEO, Quản trị hoặc HR.')
    expect(await groupsOf(ids.staff)).toEqual(['Role · Nhân viên'])
  })

  it('test_leader_changes_plain_title', async () => {
    await t.client.login(ids.leader)
    const r = await patch(ids.staff, { job_title: 'Ads Facebook' })
    expect(r.status, r.text).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · Ads Facebook', 'Role · Nhân viên'])
  })

  it('test_hr_cannot_self_grant', async () => {
    await grant('title:Kế toán', 'view_people_admin_panel')
    await t.client.login(ids.hr)
    const r = await patch(ids.hr, { job_title: 'Kế toán' })
    expect(r.status, r.text).toBe(403)
    expect(r.text).toContain('Không được tự cấp quyền cho chính mình.')
  })

  it('test_ceo_promotes_to_leader_in_profile', async () => {
    await t.client.login(ids.ceo)
    const r = await patch(ids.staff, { rank: 'leader' })
    expect(r.status, r.text).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · Leader'])
  })

  it('test_leader_cannot_promote_to_leader', async () => {
    await t.client.login(ids.leader)
    expect((await patch(ids.staff, { rank: 'leader' })).status).toBe(403)
  })

  it('test_rank_rule_unchanged_before_adoption', async () => {
    await t.db.query('DELETE FROM people_domain_role')
    await t.client.login(ids.ceo)
    const r = await patch(ids.staff, { rank: 'leader' })
    expect(r.status).toBe(400)
    expect(r.text).toContain('Chỉ đổi giữa Staff và Trưởng nhóm')
  })
})
