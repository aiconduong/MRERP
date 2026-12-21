// ADR-0161: matrix API. Reading needs view_people_admin_panel, changing needs manage_people_access; changes take effect on
// the next request, are audited, refuse stale versions and locked cells, and never leave nobody able to manage access.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { seed_roles, sync_role_groups } from './roles.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const M = '/api/v1/people/admin/matrix/'
const CELL = '/api/v1/people/admin/matrix/cell/'
const members = (key: string) => `/api/v1/people/admin/roles/${encodeURIComponent(key)}/members/`

describe('RoleMatrix', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const role = async (key: string) => (await t.client.get(M)).json.roles.find((r: any) => r.key === key)
  const cell = async (role_key: string, code: string, on: boolean, version?: number) =>
    t.client.put(CELL, { role_key, code, on, version: version ?? (await role(role_key)).version })
  const syncAll = async () => t.run(async () => { for (const id of Object.values(ids)) await sync_role_groups(await emp(id)) })

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Matrix-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS' WHERE identity_user_id = $1`, [ids.hr])
    await t.run(() => seed_roles())
    await syncAll()
  })

  it('test_ceo_reads_matrix_staff_and_leader_get_403', async () => {
    await t.client.login(ids.ceo)
    const r = await t.client.get(M)
    expect(r.status, r.text).toBe(200)
    expect(r.json.adopted).toBe(true)
    expect(r.json.rows.length).toBeGreaterThan(70)
    expect(r.json.roles.map((x: any) => x.key)).toContain('title:HCNS')
    expect(r.json.locked).toContainEqual({ role_key: 'rank:ceo', code: 'people_domain.manage_people_access' })
    for (const name of ['staff', 'leader', 'hr']) {
      await t.client.login(ids[name])
      expect((await t.client.get(M)).status, name).toBe(403)
      expect((await t.client.put(CELL, { role_key: 'rank:staff', code: 'feed_domain.add_post', on: false, version: 1 })).status, name).toBe(403)
    }
  })

  it('test_toggle_cell_takes_effect_next_request', async () => {
    await t.client.login(ids.leader)
    expect((await t.client.get('/api/v1/people/audit/')).status).toBe(403)
    await t.client.login(ids.ceo)
    const r = await cell('rank:leader', 'people_domain.view_people_audit', true)
    expect(r.status, r.text).toBe(200)
    expect(r.json.affected).toBe(1)
    await t.client.login(ids.leader)
    expect((await t.client.get('/api/v1/people/audit/')).status).toBe(200)
  })

  it('test_cell_change_audited', async () => {
    await t.client.login(ids.ceo)
    await cell('title:Kế toán', 'people_domain.view_hr_detail', true)
    const a = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.access.matrix_changed'`)).rows
    expect(a.length).toBe(1)
    expect(a[0].changes).toMatchObject({ role_key: 'title:Kế toán', code: 'people_domain.view_hr_detail', on: true })
  })

  it('test_stale_version_409', async () => {
    await t.client.login(ids.ceo)
    const v = (await role('rank:staff')).version
    expect((await cell('rank:staff', 'feed_domain.share_post', false, v)).status).toBe(200)
    const second = await cell('rank:staff', 'feed_domain.add_comment', false, v)
    expect(second.status).toBe(409)
    expect(second.text).toContain('Bảng vừa được người khác đổi, tải lại.')
  })

  it('test_unknown_code_and_locked_cell_400', async () => {
    await t.client.login(ids.ceo)
    expect((await cell('rank:ceo', 'people_domain.manage_people_access', false)).status).toBe(400)
    expect((await cell('rank:ceo', 'people_domain.view_people_admin_panel', false)).status).toBe(400)
    expect((await cell('rank:staff', 'auth.add_user', true)).status).toBe(400)
  })

  it('test_last_manager_cannot_be_removed', async () => {
    const staff = await emp(ids.staff)
    await t.db.query(`INSERT INTO people_domain_roleassignment (employee_id, role_key, created_at) VALUES ($1, 'extra:admin', now())`, [staff.uuid])
    await syncAll()
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1`, [ids.ceo])
    await t.client.login(ids.staff)
    const r = await cell('extra:admin', 'people_domain.manage_people_access', false)
    expect(r.status, r.text).toBe(400)
    expect(r.text).toContain('Phải còn ít nhất một người đang làm quản lý được phân quyền.')
    const still = (await role('extra:admin')).cells
    expect(still).toContain('people_domain.manage_people_access')
  })

  it('test_locked_account_not_counted', async () => {
    await t.client.login(ids.ceo)
    const before = (await role('rank:staff')).members
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [ids.staff])
    expect((await role('rank:staff')).members).toBe(before - 1)
  })

  it('test_members_list_and_extra_role', async () => {
    await t.client.login(ids.ceo)
    const staff = await emp(ids.staff)
    expect((await t.client.put(members('extra:admin'), { employee_uuid: staff.uuid, on: true })).status).toBe(204)
    const list = (await t.client.get(members('extra:admin'))).json
    expect(list.map((m: any) => [m.employee_uuid, m.via])).toEqual([[staff.uuid, 'extra']])
    expect((await t.db.query(`SELECT 1 FROM people_domain_auditevent WHERE action = 'people.access.role_assigned'`)).rows.length).toBe(1)
    const hcns = (await t.client.get(members('title:HCNS'))).json
    expect(hcns.map((m: any) => m.via)).toEqual(['profile'])
    expect((await t.client.put(members('rank:staff'), { employee_uuid: staff.uuid, on: true })).status).toBe(400)
  })

  it('test_self_extra_role_403', async () => {
    await t.client.login(ids.ceo)
    const ceo = await emp(ids.ceo)
    const r = await t.client.put(members('title:HCNS'), { employee_uuid: ceo.uuid, on: true })
    expect(r.status).toBe(403)
    expect(r.text).toContain('Không được tự cấp quyền cho chính mình.')
  })

  it('test_overview_counts', async () => {
    await t.client.login(ids.ceo)
    const r = await t.client.get('/api/v1/people/admin/overview/')
    expect(r.status, r.text).toBe(200)
    expect(r.json.roles).toBeGreaterThan(10)
    expect(r.json.working).toBeGreaterThan(0)
    await t.client.login(ids.staff)
    expect((await t.client.get('/api/v1/people/admin/overview/')).status).toBe(403)
  })

  it('test_bundle_410_after_adoption', async () => {
    await t.client.login(ids.ceo)
    const staff = await emp(ids.staff)
    const r = await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: staff.uuid, bundle: 'leader' })
    expect(r.status).toBe(410)
  })
})
