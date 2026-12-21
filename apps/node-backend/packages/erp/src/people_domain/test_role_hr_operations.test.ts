// ADR-0161: HCNS work follows the hr_operations permission (a matrix row), not the "People HR" group name; new accounts
// get role groups once the matrix is adopted.
import { authUser, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { choose_hr_follower, hr_follower_options } from '../leave_domain/routing.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { can_view_attendance_code } from './attendance_access.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { seed_roles, sync_role_groups } from './roles.js'
import { create_probation_employee } from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('RoleHrOperations', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const user = async (name: string) => authUser(t.db, (await userById(t.db, ids[name]))!)
  const groupsOf = async (userId: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [userId])).rows.map(r => r.name)
  const toggleHcns = async (codename: string, on: boolean) => {
    const g = (await t.db.query(`SELECT group_id FROM people_domain_role WHERE key = 'title:HCNS'`)).rows[0].group_id
    const p = (await t.db.query(`SELECT id FROM auth_permission WHERE codename = $1`, [codename])).rows[0].id
    if (on) await t.db.query('INSERT INTO auth_group_permissions (group_id, permission_id) VALUES ($1, $2)', [g, p])
    else await t.db.query('DELETE FROM auth_group_permissions WHERE group_id = $1 AND permission_id = $2', [g, p])
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-HrOps-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    // Adopt: HCNS is a job title; everyone's groups come from their roles.
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS' WHERE identity_user_id = $1`, [ids.hr])
    await t.run(async () => {
      await seed_roles()
      for (const id of Object.values(ids)) await sync_role_groups(await emp(id))
    })
  })

  it('test_hr_follower_options_follow_hr_operations_permission', async () => {
    const hr = await emp(ids.hr)
    const staff = await user('staff')
    expect((await t.run(() => hr_follower_options(staff))).map(e => e.uuid)).toEqual([hr.uuid])
    expect((await t.run(() => choose_hr_follower(staff)))?.uuid).toBe(hr.uuid)
    await toggleHcns('hr_operations', false)
    expect(await t.run(() => hr_follower_options(staff))).toEqual([])
  })

  it('test_attendance_code_follows_hr_operations', async () => {
    expect(await t.run(async () => can_view_attendance_code(await user('hr')))).toBe(true)
    expect(await t.run(async () => can_view_attendance_code(await user('staff')))).toBe(false)
    await toggleHcns('hr_operations', false)
    expect(await t.run(async () => can_view_attendance_code(await user('hr')))).toBe(false)
  })

  it('test_new_account_after_adoption_gets_role_groups', async () => {
    const actor = await user('hr')
    const [created] = await t.run(() => create_probation_employee({ actor, employee_code: 'MRE901', display_name: 'Người Mới' }))
    expect(await groupsOf(created.identity_user_id!)).toEqual(['Role · Nhân viên'])
  })
})
