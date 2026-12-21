// ADR-0161: a person's rights = their rank role + their job-title role + extra roles; groups are recomputed from that.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { permissions_of_roles, roles_adopted, roles_of, seed_roles, sync_role_groups } from './roles.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('Roles', () => {
  let t: TestApp
  let staff: any
  const groupsOf = async (userId: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [userId])).rows.map(r => r.name)
  const groupPerms = async (name: string) => new Set((await t.db.query<{ code: string }>(
    `SELECT ct.app_label || '.' || p.codename AS code FROM auth_group g JOIN auth_group_permissions gp ON gp.group_id = g.id
     JOIN auth_permission p ON p.id = gp.permission_id JOIN django_content_type ct ON ct.id = p.content_type_id WHERE g.name = $1`, [name])).rows.map(r => r.code))
  const reload = async () => { staff = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [staff.uuid])).rows[0] }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Roles-123!', stdout: { write: () => true } }))
    staff = (await t.db.query(`SELECT e.* FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = 'staff.demo'`)).rows[0]
  })

  it('test_not_adopted_sync_is_noop', async () => {
    expect(await t.run(() => roles_adopted())).toBe(false)
    await t.run(() => sync_role_groups(staff))
    expect(await groupsOf(staff.identity_user_id)).toEqual(['People Staff'])
  })

  it('test_seed_is_idempotent_and_matches_old_groups', async () => {
    await t.run(() => seed_roles())
    const count = async () => Number((await t.db.query('SELECT count(*) AS n FROM people_domain_role')).rows[0].n)
    const first = await count()
    await t.run(() => seed_roles())
    expect(await count()).toBe(first)
    expect(await t.run(() => roles_adopted())).toBe(true)
    const same = (a: Set<string>, b: Set<string>) => expect([...a].sort()).toEqual([...b].sort())
    same(await t.run(() => permissions_of_roles(['rank:staff'])), await groupPerms('People Staff'))
    same(await t.run(() => permissions_of_roles(['rank:captain'])), await groupPerms('People Staff'))
    same(await t.run(() => permissions_of_roles(['rank:leader'])), await groupPerms('People Leader'))
    same(await t.run(() => permissions_of_roles(['rank:ceo'])), await groupPerms('People CEO'))
    same(await t.run(() => permissions_of_roles(['rank:staff', 'title:HCNS'])), await groupPerms('People HR'))
    expect([...await t.run(() => permissions_of_roles(['title:Kế toán']))]).toEqual([])
    expect([...await t.run(() => permissions_of_roles(['extra:admin']))].sort()).toEqual([
      'people_domain.assign_sensitive_role', 'people_domain.manage_people_access', 'people_domain.view_people_admin_panel'])
  })

  it('test_roles_of_rank_title_and_extra', async () => {
    await t.run(() => seed_roles())
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'Kế toán' WHERE uuid = $1`, [staff.uuid])
    await t.db.query(`INSERT INTO people_domain_roleassignment (employee_id, role_key, created_at) VALUES ($1, 'extra:admin', now())`, [staff.uuid])
    await reload()
    expect(await t.run(() => roles_of(staff))).toEqual(['rank:staff', 'title:Kế toán', 'extra:admin'])
  })

  it('test_unknown_or_empty_title_gets_rank_only', async () => {
    await t.run(() => seed_roles())
    for (const title of ['Nhân sự chạy Ads', '']) {
      await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [title, staff.uuid])
      await reload()
      expect(await t.run(() => roles_of(staff))).toEqual(['rank:staff'])
    }
  })

  it('test_sync_replaces_old_groups_and_keeps_others', async () => {
    await t.run(() => seed_roles())
    const debug = (await t.db.query(`SELECT id FROM auth_group WHERE name = 'Local Debug Personas'`)).rows[0].id
    await t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [staff.identity_user_id, debug])
    await t.run(() => sync_role_groups(staff))
    expect(await groupsOf(staff.identity_user_id)).toEqual(['Local Debug Personas', 'Role · Nhân viên'])
    await t.db.query(`UPDATE people_domain_employee SET rank = 'captain' WHERE uuid = $1`, [staff.uuid])
    await reload()
    await t.run(() => sync_role_groups(staff))
    expect(await groupsOf(staff.identity_user_id)).toEqual(['Local Debug Personas', 'Role · Đội trưởng'])
  })
})
