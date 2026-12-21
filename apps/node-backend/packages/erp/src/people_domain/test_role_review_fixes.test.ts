// ADR-0161 review fixes (17/12/2026): paths that changed rights around the matrix rules.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeTeam } from '../platform/testing.js'
import { makeApplication, makeCandidate, makeHiringRequest, makeOpening, demoApp } from '../recruitment_domain/test_support.js'
import { import_employee_csv } from './csv_services.js'
import { create_employee } from './services.js'
import { handle as adopt } from './management/commands/adopt_role_matrix.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { seed_roles, sync_role_groups } from './roles.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const quiet = { write: () => true }

describe('RoleReviewFixes', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const groupsOf = async (userId: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [userId])).rows.map(r => r.name)
  const grant = async (roleKey: string, codename: string) => {
    const g = (await t.db.query('SELECT group_id FROM people_domain_role WHERE key = $1', [roleKey])).rows[0].group_id
    const p = (await t.db.query('SELECT id FROM auth_permission WHERE codename = $1', [codename])).rows[0].id
    await t.db.query('INSERT INTO auth_group_permissions (group_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [g, p])
  }
  const version = async (key: string) => (await t.db.query('SELECT version FROM people_domain_role WHERE key = $1', [key])).rows[0].version
  const adoptNow = async () => {
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS' WHERE identity_user_id = $1`, [ids.hr])
    await t.run(() => adopt({ commit: true, actor_user_id: ids.ceo, stdout: quiet }))
  }
  /** staff.demo becomes "Kế toán" and the Kế toán column may manage access, but has no assign_sensitive_role. */
  const accountantManager = async () => {
    await grant('title:Kế toán', 'manage_people_access')
    await grant('title:Kế toán', 'view_people_admin_panel')
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'Kế toán' WHERE identity_user_id = $1`, [ids.staff])
    await t.run(async () => sync_role_groups(await emp(ids.staff)))
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Fixes-123!', stdout: quiet }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
  })

  it('test_reactivate_after_adoption_follows_profile_not_old_groups', async () => {
    // other.demo was an HR member before the matrix, then left.
    const hrGroup = (await t.db.query(`SELECT id FROM auth_group WHERE name = 'People HR'`)).rows[0].id
    await t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [ids.other, hrGroup])
    await t.client.login(ids.hr)
    expect((await t.client.post(`/api/v1/people/employees/${(await emp(ids.other)).uuid}/employment/`, { command: 'terminate', note: 'nghỉ' })).status).toBe(200)
    await adoptNow()
    await t.client.login(ids.hr)
    const r = await t.client.post(`/api/v1/people/employees/${(await emp(ids.other)).uuid}/employment/`, { command: 'reactivate', note: 'quay lại' })
    expect(r.status, r.text).toBe(200)
    expect(await groupsOf(ids.other)).toEqual(['Role · Nhân viên'])
  })

  it('test_terminating_or_locking_last_manager_is_refused', async () => {
    await adoptNow()
    const ceo = await emp(ids.ceo)
    // Permission audit 18/12/2026: HR is refused outright; the admin login still may not remove the last manager.
    await t.client.login(ids.hr)
    expect((await t.client.post(`/api/v1/people/employees/${ceo.uuid}/account/lock/`, {})).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [ids.staff])
    await t.client.login(ids.staff)
    const term = await t.client.post(`/api/v1/people/employees/${ceo.uuid}/employment/`, { command: 'terminate', note: 'thử' })
    expect(term.status, term.text).toBe(400)
    expect(term.text).toContain('Phải còn ít nhất một người đang làm quản lý được phân quyền.')
    const lock = await t.client.post(`/api/v1/people/employees/${ceo.uuid}/account/lock/`, {})
    expect(lock.status, lock.text).toBe(400)
    expect((await t.db.query('SELECT is_active FROM auth_user WHERE id = $1', [ids.ceo])).rows[0].is_active).toBe(true)
  })

  it('test_sensitive_cell_needs_assign_sensitive_role', async () => {
    await adoptNow()
    await accountantManager()
    await t.client.login(ids.staff)
    const r = await t.client.put('/api/v1/people/admin/matrix/cell/', { role_key: 'rank:leader', code: 'people_domain.view_hr_detail', on: true, version: await version('rank:leader') })
    expect(r.status, r.text).toBe(403)
    expect(r.text).toContain('Cần CEO, Quản trị hoặc HR.')
    const plain = await t.client.put('/api/v1/people/admin/matrix/cell/', { role_key: 'rank:leader', code: 'people_domain.view_people_audit', on: false, version: await version('rank:leader') })
    expect(plain.status, plain.text).toBe(200)
  })

  it('test_cell_in_own_column_is_self_grant', async () => {
    await adoptNow()
    await accountantManager()
    await t.client.login(ids.staff)
    const r = await t.client.put('/api/v1/people/admin/matrix/cell/', { role_key: 'title:Kế toán', code: 'people_domain.view_employee', on: true, version: await version('title:Kế toán') })
    expect(r.status, r.text).toBe(403)
    expect(r.text).toContain('Không được tự cấp quyền cho chính mình.')
  })

  it('test_member_of_role_with_sensitive_rights_needs_assign_sensitive_role', async () => {
    await adoptNow()
    await accountantManager()
    await t.client.login(ids.staff)
    const r = await t.client.put('/api/v1/people/admin/roles/extra:admin/members/', { employee_uuid: (await emp(ids.other)).uuid, on: true })
    expect(r.status, r.text).toBe(403)
    expect(await groupsOf(ids.other)).toEqual(['Role · Nhân viên'])
  })

  it('test_csv_sensitive_title_needs_assign_sensitive_role', async () => {
    await adoptNow()
    await grant('rank:leader', 'import_export_employee')
    const leader = await t.run(async () => (await import('@mrerp/core')).authUser(t.db, (await (await import('@mrerp/core')).userById(t.db, ids.leader))!))
    const data = Buffer.from('employee_code,display_name,job_title,team_code\nMRE771,Nhan su moi,HCNS,\n')
    await expect(t.run(() => import_employee_csv({ actor: leader, uploaded_file: { data } }))).rejects.toThrow('Cần CEO, Quản trị hoặc HR.')
    const plain = Buffer.from('employee_code,display_name,job_title,team_code\nMRE772,Nhan su moi,Ads Facebook,\n')
    expect(await t.run(() => import_employee_csv({ actor: leader, uploaded_file: { data: plain } }))).toBe(1)
  })

  it('test_superuser_without_profile_role_edits_titles_after_adoption', async () => {
    await adoptNow()
    const su = (await t.db.query(`INSERT INTO auth_user (username, password, is_superuser, is_staff, is_active, first_name, last_name, email, date_joined)
      VALUES ('root.admin', '!', true, true, true, '', '', '', now()) RETURNING id`)).rows[0].id
    const prof = await t.run(() => create_employee({ employee_code: 'MRE775', display_name: 'Admin', job_title: 'Quản trị hệ thống', employment_status: 'official' }))
    await t.db.query('UPDATE people_domain_employee SET identity_user_id = $1 WHERE uuid = $2', [su, prof.uuid])
    await t.client.login(su)
    const e = await emp(ids.staff)
    const r = await t.client.patch(`/api/v1/people/employees/${e.uuid}/`, { job_title: 'Ads Google', expected_version: e.version })
    expect(r.status, r.text).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · Ads Google', 'Role · Nhân viên'])
    const sens = await t.client.put('/api/v1/people/admin/matrix/cell/', { role_key: 'rank:leader', code: 'people_domain.view_hr_detail', on: true, version: await version('rank:leader') })
    expect(sens.status, sens.text).toBe(200)
  })

  it('test_rollback_keeps_accounts_created_after_adoption', async () => {
    await adoptNow()
    const team = await makeTeam(t.db, { code: 'NEWT', name: 'New' })
    const u = (await t.db.query(`INSERT INTO auth_user (username, password, is_superuser, is_staff, is_active, first_name, last_name, email, date_joined)
      VALUES ('new.user', '!', false, false, true, '', '', '', now()) RETURNING id`)).rows[0].id
    const created = await t.run(() => create_employee({ employee_code: 'MRE773', display_name: 'New', job_title: '', team_id: team, employment_status: 'probation' }))
    await t.db.query('UPDATE people_domain_employee SET identity_user_id = $1 WHERE uuid = $2', [u, created.uuid])
    await t.run(async () => sync_role_groups(await emp(u)))
    expect(await groupsOf(u)).toEqual(['Role · Nhân viên'])
    await t.run(() => adopt({ rollback: true, actor_user_id: ids.ceo, stdout: quiet }))
    expect(await groupsOf(u)).toEqual(['People Staff'])
  })
})

describe('RoleReviewFixes convert', () => {
  it('test_converted_candidate_gets_title_role_groups', async () => {
    const d = await demoApp()
    await d.t.db.query(`UPDATE people_domain_employee SET job_title = 'HCNS' WHERE identity_user_id = $1`, [d.ids['hr.demo']])
    await d.t.run(() => adopt({ commit: true, actor_user_id: d.ids['ceo.demo'], stdout: quiet }))
    const team = await d.team('ALPHA')
    const leader = await d.employee('LDR01')
    const hiring = await makeHiringRequest(d.t, { team_id: team.uuid, requester_id: leader.uuid, title: 'Ads Facebook', justification: 'x', utilization_plan: 'y' })
    const opening = await makeOpening(d.t, { team_id: team.uuid, hiring_request_id: hiring, title: 'Ads Facebook' })
    const application = await makeApplication(d.t, { opening_id: opening, candidate_id: await makeCandidate(d.t, { full_name: 'Synthetic candidate' }), stage: 'hired' })
    await d.login('hr.demo')
    const r = await d.t.client.post(`/api/v1/recruitment/applications/${application}/convert-to-employee/`, { employee_code: 'MRE774', create_account: true, username: 'mre774' })
    expect(r.status, r.text).toBe(201)
    const userId = (await d.t.db.query(`SELECT identity_user_id AS id FROM people_domain_employee WHERE employee_code = 'MRE774'`)).rows[0].id
    expect(userId).toBeTruthy()
    const names = (await d.t.db.query('SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY 1', [userId])).rows.map(x => x.name)
    expect(names).toEqual(['Role · Ads Facebook', 'Role · Nhân viên'])
  })
})
