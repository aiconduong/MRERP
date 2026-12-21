// ADR-0161: one-time switch to the permission matrix. Dry run by default; commit keeps everyone's rights when their
// rank/title match the old bundle; rollback puts groups and direct grants back exactly.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../../../platform/testing.js'
import { roles_adopted } from '../../roles.js'
import { register } from '../../urls.js'
import { handle as adopt } from './adopt_role_matrix.js'
import { _deps as seedDeps, handle as seed_demo } from './seed_demo.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const quiet = { write: () => true }

describe('AdoptRoleMatrix', () => {
  let t: TestApp
  let ids: Record<string, number>
  const snapshot = async () => (await t.db.query<{ user_id: number; name: string }>(
    'SELECT ug.user_id, g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id ORDER BY 1, 2')).rows
  const direct = async () => (await t.db.query('SELECT user_id, permission_id FROM auth_user_user_permissions ORDER BY 1, 2')).rows

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Adopt-123!', stdout: quiet }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS' WHERE identity_user_id = $1`, [ids.hr])
    const p = (await t.db.query(`SELECT id FROM auth_permission WHERE codename = 'view_attendance_code'`)).rows[0].id
    await t.db.query('INSERT INTO auth_user_user_permissions (user_id, permission_id) VALUES ($1, $2)', [ids.staff, p])
  })

  it('test_dry_run_writes_nothing', async () => {
    const before = await snapshot()
    const r = await t.run(() => adopt({ actor_user_id: ids.ceo, stdout: quiet }))
    expect(r.same).toBeGreaterThan(0)
    expect(await t.run(() => roles_adopted())).toBe(false)
    expect(await snapshot()).toEqual(before)
    expect((await t.db.query('SELECT count(*)::int AS n FROM people_domain_rolematrixbackup')).rows[0].n).toBe(0)
  })

  it('test_commit_keeps_everyone_same_permissions', async () => {
    const r = await t.run(() => adopt({ commit: true, actor_user_id: ids.ceo, stdout: quiet }))
    expect(r.changed).toEqual([])
    expect(r.direct).toEqual([{ employee_code: 'STF01', codes: ['people_domain.view_attendance_code'] }])
    expect(await t.run(() => roles_adopted())).toBe(true)
    const names = (await snapshot()).filter(x => x.user_id === ids.hr).map(x => x.name)
    expect(names).toContain('Role · HCNS')
    expect(names).toContain('Role · Nhân viên')
    expect(names).not.toContain('People HR')
    expect((await direct()).length).toBe(1)
  })

  it('test_drop_direct_removes_non_superuser_grants', async () => {
    await t.run(() => adopt({ commit: true, drop_direct: true, actor_user_id: ids.ceo, stdout: quiet }))
    expect(await direct()).toEqual([])
  })

  it('test_rollback_restores_groups', async () => {
    const groups = await snapshot()
    const grants = await direct()
    await t.run(() => adopt({ commit: true, drop_direct: true, actor_user_id: ids.ceo, stdout: quiet }))
    await t.run(() => adopt({ rollback: true, actor_user_id: ids.ceo, stdout: quiet }))
    expect(await snapshot()).toEqual(groups)
    expect(await direct()).toEqual(grants)
    expect(await t.run(() => roles_adopted())).toBe(false)
    expect((await t.db.query(`SELECT count(*)::int AS n FROM auth_group WHERE name LIKE 'Role · %'`)).rows[0].n).toBe(0)
  })

  it('test_commit_twice_is_refused', async () => {
    await t.run(() => adopt({ commit: true, actor_user_id: ids.ceo, stdout: quiet }))
    await expect(t.run(() => adopt({ commit: true, actor_user_id: ids.ceo, stdout: quiet }))).rejects.toThrow('Đã chuyển sang ma trận')
  })
})
