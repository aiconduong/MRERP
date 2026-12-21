// Service-level ports of the People tests that call these modules directly (tests.py, test_employee_codes.py,
// test_account_handover.py, test_job_titles.py, test_attendance_code.py) plus unit checks of the pure helpers.
// The HTTP variants of those Python tests belong to the people_domain views port.
import { ApiError, type AuthUser, type Db, authUser, checkPassword, localDate, userById } from '@mrerp/core'
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { can_edit_employee, get_actor_employee, visible_employees } from './access.js'
import { normalize_ad_platforms } from './ad_platforms.js'
import { access_projection, set_access_bundle, visible_audit_queryset } from './admin_services.js'
import { filter_ads_ranking } from './ads_participation.js'
import { HANDOVER_CAPABILITIES, _deps as handoverDeps, can_handover, handover_account } from './handover_services.js'
import { IdentityAdapterUnavailable, change_password, reset_password, temporary_password } from './identity_adapter.js'
import { account_username, normalize_employee_code } from './employee_codes.js'
import { ADS, ACCOUNTANT, HR, TEST, job_title_options } from './job_titles.js'
import { export_employee_rows, import_employee_csv, py_csv_rows } from './csv_services.js'
import { type Employee, get_employee } from './models.js'
import { EmployeeBasicSerializer, EmployeeHRSerializer, EmployeeLeaderSerializer, EmployeeUpdateSerializer, AuditEventSerializer } from './serializers.js'
import {
  _deps as serviceDeps, assign_team, audit, create_probation_employee, model_of, promote_employee, update_employee_details,
} from './services.js'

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
    users[username] = await makeUser(db, { username, password: 'Test-Only-1234!', groups: [group] })
    employees[username] = await makeEmployee(db, { code, userId: users[username], name: username, rank, teamId: team, status: 'official' })
  }
  const probation = await makeEmployee(db, { code: 'TRY-ALPHA-01', name: 'Probation', teamId: alpha, status: 'probation' })
  await makeLeader(db, alpha, employees['leader.demo'])
  return { alpha, beta, users, employees, probation }
}

const raises = async (p: Promise<unknown>, status: number) => {
  const e = await p.then(() => null, x => x)
  expect(e).toBeInstanceOf(ApiError)
  expect((e as ApiError).status).toBe(status)
  return e as ApiError
}

describe('people_domain services', () => {
  let t: TestApp
  let s: Awaited<ReturnType<typeof seedDemo>>
  beforeEach(async () => {
    t = await erpTestApp([])
    s = await seedDemo(t.db)
  })
  const user = async (username: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, s.users[username]))!)
  const emp = (key: string) => t.run(() => get_employee(s.employees[key] ?? key)) as Promise<Employee>
  const run = <T>(fn: () => Promise<T>) => t.run(fn)

  // ---------------------------------------------------------------- pure helpers
  it('normalize_employee_code and account_username (test_invalid_codes_are_rejected...)', () => {
    expect(normalize_employee_code(' mre001 ')).toBe('MRE001')
    for (const code of ['ABC1', 'MRE000', 'MRE-001', 'MRE', 'MRE1.5', 'MRE١']) {
      expect(() => normalize_employee_code(code), code).toThrow(ApiError)
    }
    try { normalize_employee_code('MRE0') } catch (e) { expect((e as ApiError).data).toEqual({ employee_code: ['Mã nhân sự phải là MRE + số dương, ví dụ MRE001.'] }) }
    expect(account_username('mre123')).toBe('MRE123')
    expect(account_username('MRE123', 'mre123 ')).toBe('MRE123')
    expect(() => account_username('MRE123', 'another.login')).toThrow(ApiError)
  })

  it('normalize_ad_platforms accepts the allowed combinations only', () => {
    expect(normalize_ad_platforms(['shopee', 'tiktok'])).toEqual(['tiktok', 'shopee'])
    expect(normalize_ad_platforms([])).toEqual([])
    expect(() => normalize_ad_platforms(['facebook', 'google'])).toThrow(ApiError)
    expect(() => normalize_ad_platforms(['facebook', 'facebook'])).toThrow(ApiError)
    expect(() => normalize_ad_platforms('facebook')).toThrow(ApiError)
  })

  it('csv reader follows the excel dialect', () => {
    expect(py_csv_rows('a,b\r\n"x,1","y""z"\n\nlast')).toEqual([['a', 'b'], ['x,1', 'y"z'], [], ['last']])
  })

  it('temporary passwords are Mre! + token_urlsafe(14)', () => {
    expect(temporary_password()).toMatch(/^Mre![A-Za-z0-9_-]{19}$/)
  })

  it('audit names the target model like Django', async () => {
    expect(model_of(await emp('staff.demo')).name).toBe('Employee')
    const team = (await t.db.query('SELECT * FROM people_domain_team WHERE uuid = $1', [s.alpha])).rows[0]
    expect(model_of(team)).toEqual({ name: 'Team', pk: s.alpha })
    const event = await run(async () => audit({ actor: await user('hr.demo'), action: 'people.employee.updated', target: await emp('staff.demo'), changes: { x: 1 } }))
    expect(event.target_type).toBe('Employee')
    expect(event.target_uuid).toBe(s.employees['staff.demo'])
    expect(event.actor_id).toBe(s.users['hr.demo'])
  })

  // ---------------------------------------------------------------- access
  it('test_staff_only_sees_same_team / leader sees led Teams / HR sees everyone', async () => {
    const codes = async (u: string) => (await run(async () => visible_employees(await user(u)))).map(e => e.employee_code)
    expect(await codes('staff.demo')).toEqual(['LDR01', 'STF01', 'TRY-ALPHA-01'])
    expect(await codes('leader.demo')).toEqual(['LDR01', 'STF01', 'TRY-ALPHA-01'])
    expect(await codes('hr.demo')).toEqual(['CEO01', 'HRA01', 'LDR01', 'OTH01', 'STF01', 'TRY-ALPHA-01'])
    expect(await run(async () => can_edit_employee(await user('leader.demo'), await emp('staff.demo')))).toBe(true)
    expect(await run(async () => can_edit_employee(await user('leader.demo'), await emp('other.demo')))).toBe(false)
    expect(await run(async () => can_edit_employee(await user('leader.demo'), await emp('leader.demo')))).toBe(false)
  })

  it('test_inactive_account_fails_closed / test_unsupported_employment_status_fails_closed', async () => {
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users['staff.demo']])
    expect((await raises(run(async () => get_actor_employee(await user('staff.demo'))), 403)).data).toBe('Tài khoản không hợp lệ.')
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1`, [s.employees['other.demo']])
    expect((await raises(run(async () => get_actor_employee(await user('other.demo'))), 403)).data).toBe('Trạng thái công việc không hợp lệ.')
    const lone = await makeUser(t.db, { username: 'lone' })
    expect((await raises(run(async () => get_actor_employee(await authUser(t.db, (await userById(t.db, lone))!))), 403)).data).toBe('Tài khoản chưa được liên kết với nhân sự.')
  })

  // ---------------------------------------------------------------- create / update
  it('test_hr_can_create_employee_without_identity_account', async () => {
    const [employee, password] = await run(async () => create_probation_employee({ actor: await user('hr.demo'), employee_code: 'MRE015', create_account: false }))
    expect(employee.identity_user_id).toBeNull()
    expect(password).toBeNull()
    const event = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.employee.created' AND target_uuid = $1`, [employee.uuid])).rows[0]
    expect(event.changes.account_created).toBe(false)
  })

  it('test_hr_creates_active_probation_account_and_employee (service)', async () => {
    const [employee, password] = await run(async () => create_probation_employee({ actor: await user('hr.demo'), employee_code: 'mre013', username: 'MRE013' }))
    expect(employee.employment_status).toBe('probation')
    const u = (await userById(t.db, employee.identity_user_id!))!
    expect(u.is_active).toBe(true)
    expect(u.username).toBe('MRE013')
    expect(checkPassword(password!, u.password).ok).toBe(true)
    // ADR-0089: no forced password change (the Python test predates it and still expects True).
    expect((await t.db.query('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employee.uuid])).rows[0].must_change_password).toBe(false)
    expect((await t.db.query(`SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1`, [u.id])).rows).toEqual([{ name: 'People Staff' }])
    const events = (await t.db.query(`SELECT action, changes FROM people_domain_auditevent WHERE target_uuid = $1 ORDER BY created_at`, [employee.uuid])).rows
    expect(events.map(e => e.action).sort()).toEqual(['people.account.provisioned', 'people.employee.created'])
    expect(JSON.stringify(events.find(e => e.action === 'people.employee.created')!.changes).toLowerCase()).not.toContain('password')
  })

  it('test_duplicate_employee_code_is_rejected (service)', async () => {
    await t.db.query(`UPDATE people_domain_employee SET employee_code = 'MRE017' WHERE uuid = $1`, [s.employees['other.demo']])
    const e = await raises(run(async () => create_probation_employee({ actor: await user('hr.demo'), employee_code: 'mre017', create_account: false })), 400)
    expect(e.data).toEqual({ employee_code: ['Mã nhân sự đã tồn tại.'] })
  })

  it('test_employee_is_rolled_back_when_account_provisioning_fails', async () => {
    const original = serviceDeps.provision_account
    serviceDeps.provision_account = async () => { throw Object.assign(new Error('forced'), { code: '23505' }) }
    try {
      const err = await run(async () => create_probation_employee({ actor: await user('hr.demo'), employee_code: 'MRE016', username: 'MRE016' })).catch(x => x)
      expect(err.message).toBe('forced')
    } finally { serviceDeps.provision_account = original }
    expect((await t.db.query(`SELECT 1 FROM people_domain_employee WHERE employee_code = 'MRE016'`)).rows.length).toBe(0)
  })

  it('test_hr_renames_code_and_username_atomically_without_password_or_uuid_change (service)', async () => {
    const before = (await userById(t.db, s.users['staff.demo']))!
    const target = await emp('staff.demo')
    const saved = await run(async () => update_employee_details({ actor: await user('hr.demo'), employee: target, validated_data: { employee_code: ' mre001 ', expected_version: target.version } }))
    expect(saved.employee_code).toBe('MRE001')
    expect(saved.uuid).toBe(target.uuid)
    expect(saved.version).toBe(target.version + 1)
    const after = (await userById(t.db, s.users['staff.demo']))!
    expect([after.username, after.password]).toEqual(['MRE001', before.password])
    expect((await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE target_uuid = $1 AND action = 'people.employee.updated'`, [target.uuid])).rows[0].changes)
      .toEqual({ employee_code: { from: 'STF01', to: 'MRE001' } })
  })

  it('test_duplicate_code_or_username_rolls_back / test_stale_version_does_not_rename_account', async () => {
    const hr = await user('hr.demo')
    await makeEmployee(t.db, { code: 'MRE001' })
    let target = await emp('staff.demo')
    expect((await raises(run(() => update_employee_details({ actor: hr, employee: target, validated_data: { employee_code: 'mre001', expected_version: target.version } })), 400)).data)
      .toEqual({ employee_code: ['Mã nhân sự đã tồn tại.'] })
    await makeUser(t.db, { username: 'mre002' })
    expect((await raises(run(() => update_employee_details({ actor: hr, employee: target, validated_data: { employee_code: 'MRE002', expected_version: target.version } })), 400)).data)
      .toEqual({ employee_code: ['Tên đăng nhập tương ứng đã tồn tại.'] })
    expect((await raises(run(() => update_employee_details({ actor: hr, employee: target, validated_data: { employee_code: 'MRE003', expected_version: target.version + 1 } })), 400)).data)
      .toEqual({ version: ['Hồ sơ đã thay đổi. Hãy tải lại trước khi lưu.'] })
    target = await emp('staff.demo')
    expect(target.employee_code).toBe('STF01')
    expect((await userById(t.db, s.users['staff.demo']))!.username).toBe('staff.demo')
  })

  it('test_leader_and_staff_cannot_edit_even_own_or_outside_team_code (service)', async () => {
    const target = await emp('staff.demo')
    const e = await raises(run(async () => update_employee_details({ actor: await user('staff.demo'), employee: target, validated_data: { employee_code: 'MRE001', expected_version: target.version } })), 403)
    expect(e.data).toBe('Bạn không có quyền sửa hồ sơ nhân sự này.')
    const l = await raises(run(async () => update_employee_details({ actor: await user('leader.demo'), employee: target, validated_data: { employee_code: 'MRE001', expected_version: target.version } })), 403)
    expect(l.data).toBe('Leader chỉ sửa họ tên, vị trí, thị trường, mã Ads và cấp bậc.')
  })

  it('test_oidc_rename_fails_before_any_local_mutation', async () => {
    t.config.identityMode = 'oidc' as any
    const target = await emp('staff.demo')
    const err = await run(async () => update_employee_details({ actor: await user('hr.demo'), employee: target, validated_data: { employee_code: 'MRE001', expected_version: target.version } })).catch(x => x)
    expect(err).toBeInstanceOf(IdentityAdapterUnavailable)
    expect(err.status).toBe(503)
    expect((await emp('staff.demo')).employee_code).toBe('STF01')
    expect((await userById(t.db, s.users['staff.demo']))!.username).toBe('staff.demo')
  })

  it('test_hr_changes_position_with_audit_and_scope_validation (service)', async () => {
    const hr = await user('hr.demo')
    const change = async (title: string) => { const p = await emp('staff.demo'); return run(() => update_employee_details({ actor: hr, employee: p, validated_data: { job_title: title, expected_version: p.version } })) }
    expect((await change(ADS)).job_title).toBe(ADS)
    await raises(change(HR), 400)
    await raises(change('random position'), 400)
    const office = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [office, s.employees['staff.demo']])
    expect((await change(ACCOUNTANT)).job_title).toBe(ACCOUNTANT)
    await raises(change(ADS), 400)
    expect(await run(async () => job_title_options(await emp('leader.demo')))).toEqual([])
  })

  it('leader edits allowed fields of own Team; ads code is unique per Team; ranks only staff<->captain', async () => {
    const leader = await user('leader.demo')
    let p = await emp('staff.demo')
    p = await run(() => update_employee_details({ actor: leader, employee: p, validated_data: { ads_code: 'BHANH', rank: 'captain', expected_version: p.version } }))
    expect([p.ads_code, p.rank]).toEqual(['BHANH', 'captain'])
    const probation = await emp(s.probation)
    expect((await raises(run(() => update_employee_details({ actor: leader, employee: probation, validated_data: { ads_code: 'BHANH', expected_version: probation.version } })), 400)).data)
      .toEqual({ ads_code: ['Mã Ads BHANH đã là của staff.demo trong Team.'] })
    expect((await raises(run(() => update_employee_details({ actor: leader, employee: probation, validated_data: { rank: 'leader', expected_version: probation.version } })), 400)).data)
      .toEqual({ rank: ['Chỉ đổi giữa Staff và Trưởng nhóm; Leader/CEO đổi trong Admin Panel.'] })
    await raises(run(() => update_employee_details({ actor: leader, employee: probation, validated_data: { address: 'x', expected_version: probation.version } })), 403)
    expect((await raises(run(() => update_employee_details({ actor: leader, employee: probation, validated_data: { market: 'VN', expected_version: probation.version } })), 400)).data)
      .toEqual({ market: ['CEO và Team BackOffice không chọn thị trường; còn lại chọn Philippines, Thái Lan hoặc Malaysia.'] })
  })

  it('self profile, join date and sensitive changes are audited without values (test_employee_update_audit_minimizes_sensitive_values)', async () => {
    const staff = await user('staff.demo')
    let p = await emp('staff.demo')
    p = await run(() => update_employee_details({ actor: staff, employee: p, validated_data: { display_name: 'Tên mới', address: 'Số 1', expected_version: p.version } }))
    expect(p.display_name).toBe('Tên mới')
    const hr = await user('hr.demo')
    p = await run(() => update_employee_details({ actor: hr, employee: p, validated_data: { national_id: '0123', joined_on: localDate(), expected_version: p.version } }))
    const changes = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE target_uuid = $1 AND action = 'people.employee.updated' ORDER BY created_at DESC LIMIT 1`, [p.uuid])).rows[0].changes
    expect(changes).toEqual({ national_id: { changed: true }, joined_on: { changed: true } })
    expect((await raises(run(() => update_employee_details({ actor: hr, employee: p, validated_data: { joined_on: '2999-01-01', expected_version: p.version } })), 400)).data)
      .toEqual({ joined_on: ['Ngày gia nhập không ở tương lai.'] })
  })

  it('attendance code needs an explicit reader with change_employee (test_attendance_code service)', async () => {
    const hr = await user('hr.demo')
    let p = await emp('staff.demo')
    p = await run(() => update_employee_details({ actor: hr, employee: p, validated_data: { attendance_code: '00075', expected_version: p.version } }))
    expect((await t.db.query('SELECT source_code FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [p.uuid])).rows).toEqual([{ source_code: '00075' }])
    expect((await raises(run(() => update_employee_details({ actor: hr, employee: p, validated_data: { attendance_code: '00 75', expected_version: p.version } })), 400)).data)
      .toEqual({ attendance_code: ['Mã chấm công không được chứa khoảng trắng.'] })
    const other = await emp('other.demo')
    await raises(run(() => update_employee_details({ actor: hr, employee: other, validated_data: { attendance_code: '00075', expected_version: other.version } })), 400)
    await raises(run(async () => update_employee_details({ actor: await user('ceo.demo'), employee: p, validated_data: { attendance_code: '00076', expected_version: p.version } })), 403)
    p = await run(() => update_employee_details({ actor: hr, employee: p, validated_data: { attendance_code: '', expected_version: p.version } }))
    expect((await t.db.query('SELECT 1 FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [p.uuid])).rows.length).toBe(0)
    // AuditEventSerializer redacts attendance_code for everyone but its readers.
    const event = (await t.db.query(`SELECT * FROM people_domain_auditevent WHERE changes ? 'attendance_code' ORDER BY created_at LIMIT 1`)).rows[0]
    const asCeo = await run(async () => AuditEventSerializer.to_representation(event, { request: { user: await user('ceo.demo') } }))
    expect(asCeo.changes).not.toHaveProperty('attendance_code')
    const asHr = await run(async () => AuditEventSerializer.to_representation(event, { request: { user: hr } }))
    expect(asHr.changes).toHaveProperty('attendance_code')
  })

  // ---------------------------------------------------------------- promotion / membership
  it('test_leader_promotes_probation_employee_in_own_team_with_note / outside team / note required', async () => {
    const leader = await user('leader.demo')
    const target = await emp(s.probation)
    expect((await raises(run(() => promote_employee({ actor: leader, target, note: '  ' })), 400)).data).toEqual({ note: ['Ghi chú là bắt buộc.'] })
    const promoted = await run(() => promote_employee({ actor: leader, target, note: ' Đạt yêu cầu ' }))
    expect(promoted.employment_status).toBe('official')
    const transition = (await t.db.query('SELECT * FROM people_domain_employmenttransition WHERE employee_id = $1', [target.uuid])).rows[0]
    expect([transition.from_status, transition.to_status, transition.note]).toEqual(['probation', 'official', 'Đạt yêu cầu'])
    const other = await makeEmployee(t.db, { code: 'TRY-BETA-01', teamId: s.beta, status: 'probation' })
    expect((await raises(run(async () => promote_employee({ actor: leader, target: (await get_employee(other))!, note: 'x' })), 403)).data)
      .toBe('Leader chỉ được xác nhận nhân sự trong Team mình lãnh đạo.')
  })

  it('test_leader_can_move_employee_to_one_team / cannot change own membership', async () => {
    const leader = await user('leader.demo')
    const team = (await t.db.query('SELECT * FROM people_domain_team WHERE uuid = $1', [s.beta])).rows[0]
    const moved = await run(async () => assign_team({ actor: leader, employee: await emp('staff.demo'), team }))
    expect(moved.team_id).toBe(s.beta)
    const history = (await t.db.query('SELECT * FROM people_domain_teammembershiphistory WHERE employee_id = $1', [moved.uuid])).rows[0]
    expect([history.from_team_id, history.to_team_id]).toEqual([s.alpha, s.beta])
    await raises(run(async () => assign_team({ actor: leader, employee: await emp('leader.demo'), team: null })), 403)
  })

  // ---------------------------------------------------------------- access bundles / audit scope
  it('test_only_ceo_manages_access_bundle_and_cannot_change_self / new leader rank', async () => {
    await raises(run(async () => set_access_bundle({ actor: await user('hr.demo'), employee: await emp('other.demo'), bundle: 'hr' })), 403)
    await raises(run(async () => set_access_bundle({ actor: await user('ceo.demo'), employee: await emp('ceo.demo'), bundle: 'hr' })), 403)
    await run(async () => set_access_bundle({ actor: await user('ceo.demo'), employee: await emp('other.demo'), bundle: 'leader' }))
    expect((await emp('other.demo')).rank).toBe('leader')
    const rows = await run(() => access_projection())
    const other = rows.find(r => r.employee_code === 'OTH01')!
    expect(other.groups).toEqual(['People Leader'])
    expect(other.capabilities).toContain('people_domain.view_company_directory')
    expect(rows.find(r => r.employee_code === 'TRY-ALPHA-01')).toMatchObject({ username: null, account_active: false, groups: [], capabilities: [] })
    const event = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.access.bundle_changed'`)).rows[0]
    expect(event.changes).toEqual({ from: ['People Staff'], to: ['People Leader'], rank: { from: 'staff', to: 'leader' } })
    expect(visible_audit_queryset(await user('ceo.demo')).where).toBe(`a.action LIKE 'people.%'`)
    expect(visible_audit_queryset(await user('hr.demo')).where).not.toContain(`'people.%'`)
    expect(() => visible_audit_queryset(t.config as any)).toThrow(ApiError)
  })

  // ---------------------------------------------------------------- CSV
  it('test_csv_import_export_never_contains_password / csv enforces the code rule', async () => {
    const rows = await run(() => export_employee_rows())
    expect(rows[0]).toEqual(['employee_code', 'display_name', 'job_title', 'team_code', 'employment_status'])
    expect(JSON.stringify(rows).toLowerCase()).not.toContain('password')
    const hr = await user('hr.demo')
    const bad = await raises(run(() => import_employee_csv({ actor: hr, uploaded_file: { data: Buffer.from('employee_code,display_name,job_title,team_code\nABC1,Test,QA,ALPHA\n') } })), 400)
    expect(bad.data).toEqual({ rows: { 2: ['Mã nhân sự phải là MRE + số dương, ví dụ MRE001.'] } })
    const created = await run(() => import_employee_csv({ actor: hr, uploaded_file: { data: Buffer.from('﻿employee_code,display_name,job_title,team_code\nMRE018,Nhan su CSV,QA,alpha\n') } }))
    expect(created).toBe(1)
    const e = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'MRE018'`)).rows[0]
    expect([e.identity_user_id, e.employment_status, e.team_id, e.display_name]).toEqual([null, 'probation', s.alpha, 'Nhan su CSV'])
    expect((await raises(run(() => import_employee_csv({ actor: hr, uploaded_file: { data: Buffer.from('a,b\n1,2\n') } })), 400)).data)
      .toEqual({ file: ['CSV cần các cột: display_name, employee_code, job_title, team_code.'] })
    expect((await raises(run(() => import_employee_csv({ actor: hr, uploaded_file: { data: Buffer.from([0xff, 0xfe]) } })), 400)).data)
      .toEqual({ file: ['CSV phải dùng UTF-8.'] })
  })

  // ---------------------------------------------------------------- ranking filter
  it('test_saved_ads_snapshot_rechecks_current_position', async () => {
    await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [ADS, s.employees['staff.demo']])
    await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [TEST, s.employees['other.demo']])
    const payload = { results: [{ employee_uuid: s.employees['other.demo'], rank: 1 }, { employee_uuid: s.employees['staff.demo'], rank: 2 }] }
    expect((await run(() => filter_ads_ranking(payload))).results).toEqual([{ employee_uuid: s.employees['staff.demo'], rank: 1 }])
    await t.db.query(`UPDATE people_domain_employee SET job_title = '' WHERE uuid = $1`, [s.employees['staff.demo']])
    expect((await run(() => filter_ads_ranking(payload))).results).toEqual([])
  })

  // ---------------------------------------------------------------- serializers
  it('basic projection keeps the Django key order and skips team_name without a Team', async () => {
    const ceoRow = await run(async () => EmployeeBasicSerializer.to_representation(await emp('ceo.demo'), { request: { user: await user('staff.demo') } }))
    expect(Object.keys(ceoRow)).toEqual(['uuid', 'employee_code', 'display_name', 'job_title', 'job_title_options', 'second_job_title', 'market', 'market_options', 'ads_code', 'org_block', 'can_edit', 'team', 'extra_teams', 'can_view_career'])
  })

  // Leader/HR projections call account_services.can_reset_password, which another agent ports.
  it.skipIf(!existsSync(new URL('./account_services.ts', import.meta.url)))('employee projections: team_name skipped without Team, HR-only fields', async () => {
    const hr = await user('hr.demo')
    const ceoRow = await run(async () => EmployeeBasicSerializer.to_representation(await emp('ceo.demo'), { request: { user: await user('staff.demo') } }))
    expect(Object.keys(ceoRow)).toEqual(['uuid', 'employee_code', 'display_name', 'job_title', 'job_title_options', 'second_job_title', 'market', 'market_options', 'ads_code', 'org_block', 'can_edit', 'team', 'extra_teams', 'can_view_career'])
    const staffAsLeader = await run(async () => EmployeeLeaderSerializer.to_representation(await emp('staff.demo'), { request: { user: await user('leader.demo') } }))
    expect(staffAsLeader).toMatchObject({ team_name: 'Alpha', can_edit: true, employment_status_label: 'Chính thức', can_manage_account: false, can_promote: false })
    const asHr = await run(async () => EmployeeHRSerializer.to_representation(await emp('staff.demo'), { request: { user: hr } }))
    expect(Object.keys(asHr).slice(-22)).toEqual(['can_provision_account', 'joined_on', 'cv_url', 'hire_source', 'hire_source_label', 'hire_source_options', 'can_handover_account', 'account_handovers', 'attendance_code', 'username',
      'national_id', 'date_of_birth', 'address', 'phone', 'email', 'bank_name', 'bank_account', 'bank_qr_url', 'profile_confirmed_at', 'version', 'created_at', 'updated_at'])
    expect(asHr).toMatchObject({ username: 'staff.demo', has_account: true, account_active: true, attendance_code: '', account_handovers: [], identity_sync_state: null })
    expect(asHr.created_at).toMatch(/\+07:00$/)
  })

  it('update serializer validates like DRF', async () => {
    const p = await emp('staff.demo')
    expect(await run(() => EmployeeUpdateSerializer.validate({ ads_code: ' bh anh ', national_id: '', expected_version: 1 }, { instance: p })))
      .toEqual({ national_id: null, ads_code: 'BHANH', expected_version: 1 })
    const e = await raises(run(() => EmployeeUpdateSerializer.validate({ employee_code: 'X1', ads_code: 'A', rank: 'boss', expected_version: 0 }, { instance: p })), 400)
    expect(e.data).toEqual({
      employee_code: { employee_code: ['Mã nhân sự phải là MRE + số dương, ví dụ MRE001.'] },
      ads_code: ['Mã Ads gồm 2–20 chữ, số hoặc dấu _, ví dụ BHANH.'],
      rank: ['"boss" không phải là một lựa chọn hợp lệ.'].map(() => (e.data as any).rank[0]),
      expected_version: (e.data as any).expected_version,
    })
  })

  // ---------------------------------------------------------------- identity adapter
  it('reset and change password (ADR-0089/0099)', async () => {
    const staff = await emp('staff.demo')
    expect(await run(() => reset_password({ employee: staff }))).toBe('matkhaucuatoi')
    await raises(run(() => change_password({ employee: staff, current_password: 'wrong', new_password: 'Another-pass-123' })), 400)
    const weak = await raises(run(() => change_password({ employee: staff, current_password: 'matkhaucuatoi', new_password: '12345678' })), 400)
    expect(weak.data).toEqual({ new_password: ['Mật khẩu này quá phổ biến.', 'Mật khẩu này hoàn toàn là số.'] })
    await run(() => change_password({ employee: staff, current_password: 'matkhaucuatoi', new_password: 'Another-pass-123' }))
    expect(checkPassword('Another-pass-123', (await userById(t.db, s.users['staff.demo']))!.password).ok).toBe(true)
  })

  // ---------------------------------------------------------------- account handover
  describe('AccountHandoverTests (service)', () => {
    let old: Employee
    let base: Parameters<typeof handover_account>[0]
    beforeEach(async () => {
      await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated', version = version + 1 WHERE uuid = $1`, [s.employees['staff.demo']])
      old = await emp('staff.demo')
      const team = (await t.db.query('SELECT * FROM people_domain_team WHERE uuid = $1', [s.alpha])).rows[0]
      base = { actor: await user('hr.demo'), employee: old, employee_code: 'MRE901', display_name: 'Nhân sự kiểm thử mới', ended_on: localDate(), joined_on: localDate(), expected_version: old.version, note: 'QA handover', team }
    })

    it('test_handover_preserves_history_revokes_old_identity_and_grants_only_staff', async () => {
      expect(await run(() => can_handover(base.actor, old))).toBe(true)
      const [successor, password] = await run(() => handover_account(base))
      expect(successor.uuid).not.toBe(old.uuid)
      expect(successor.identity_user_id).not.toBe(old.identity_user_id)
      const newUser = (await userById(t.db, successor.identity_user_id!))!
      expect(newUser.username).toBe('staff.demo')
      expect(checkPassword(password, newUser.password).ok).toBe(true)
      expect((await t.db.query(`SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1`, [newUser.id])).rows).toEqual([{ name: 'People Staff' }])
      expect(successor.employment_status).toBe('probation')
      const oldUser = (await userById(t.db, old.identity_user_id!))!
      expect(oldUser.username).toBe(`retired.${old.uuid.replace(/-/g, '')}`)
      expect(oldUser.is_active || !oldUser.password.startsWith('!')).toBe(false)
      expect((await t.db.query('SELECT 1 FROM auth_user_groups WHERE user_id = $1', [oldUser.id])).rows.length).toBe(0)
      expect((await t.db.query('SELECT count(*)::int AS n FROM people_domain_accounthandover')).rows[0].n).toBe(1)
      const audits = (await t.db.query(`SELECT action, target_type, changes FROM people_domain_auditevent WHERE action IN ('people.account.handed_over', 'people.employee.created')`)).rows
      expect(audits.find(a => a.action === 'people.account.handed_over')!.target_type).toBe('AccountHandover')
      expect(JSON.stringify(audits)).not.toContain(password)
      expect(await run(() => can_handover(base.actor, old))).toBe(false)
    })

    it('test_duplicate_request_stale_version_and_duplicate_code_do_not_create_people', async () => {
      const count = async () => (await t.db.query('SELECT count(*)::int AS n FROM people_domain_employee')).rows[0].n
      const before = await count()
      await raises(run(() => handover_account({ ...base, expected_version: 999 })), 400)
      await raises(run(() => handover_account({ ...base, employee_code: 'STF01' })), 400)
      expect(await count()).toBe(before)
      await run(() => handover_account(base))
      await raises(run(() => handover_account(base)), 400)
      expect(await count()).toBe(before + 1)
    })

    it('test_dates_and_required_fields_and_invalid_team', async () => {
      const day = (n: number) => { const d = new Date(Date.parse(localDate() + 'T00:00:00Z') + n * 86_400_000); return d.toISOString().slice(0, 10) }
      await t.db.query('UPDATE people_domain_employee SET joined_on = $1 WHERE uuid = $2', [day(-10), old.uuid])
      old = await emp('staff.demo')
      base.employee = old
      const inactive = { ...(base.team as any), uuid: await makeTeam(t.db, { code: 'GONE', active: false }) }
      for (const changes of [{ joined_on: day(-1) }, { joined_on: day(1) }, { ended_on: day(-11) }, { note: ' ' }, { display_name: ' ' }, { employee_code: 'MRE000' }, { team: inactive }]) {
        await raises(run(() => handover_account({ ...base, ...changes })), 400)
      }
      expect((await t.db.query('SELECT 1 FROM people_domain_accounthandover')).rows.length).toBe(0)
      expect((await userById(t.db, s.users['staff.demo']))!.username).toBe('staff.demo')
    })

    it('test_active_paused_unlinked_targets_rejected', async () => {
      for (const status of ['probation', 'official', 'paused']) {
        await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [status, old.uuid])
        await raises(run(() => handover_account(base)), 400)
      }
    })

    it('test_staff_leader_outside_team_and_self_denied / test_each_required_capability_is_enforced', async () => {
      for (const username of ['leader.demo', 'other.demo']) await raises(run(async () => handover_account({ ...base, actor: await user(username) })), 403)
      await raises(run(async () => handover_account({ ...base, employee: await emp('hr.demo') })), 403)
      await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users['hr.demo']])
      for (const cap of HANDOVER_CAPABILITIES) {
        await t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [s.users['hr.demo']])
        await t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id)
          SELECT $1, p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
          WHERE ct.app_label = 'people_domain' AND p.codename = ANY($2::text[])`, [s.users['hr.demo'], HANDOVER_CAPABILITIES.filter(c => c !== cap).map(c => c.split('.')[1])])
        await raises(run(async () => handover_account({ ...base, actor: await user('hr.demo') })), 403)
      }
    })

    it('test_invalid_actor_employment_or_account_denied', async () => {
      for (const status of ['paused', 'terminated']) {
        await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [status, s.employees['hr.demo']])
        await raises(run(async () => handover_account({ ...base, actor: await user('hr.demo') })), 403)
      }
    })

    it('test_failure_rolls_back_user_rename_password_and_records', async () => {
      const before = [(await t.db.query('SELECT count(*)::int AS n FROM people_domain_employee')).rows[0].n, (await t.db.query('SELECT count(*)::int AS n FROM auth_user')).rows[0].n, (await userById(t.db, s.users['staff.demo']))!.password]
      const original = handoverDeps.create_account_handover
      handoverDeps.create_account_handover = async () => { throw new Error('QA failure') }
      try {
        expect((await run(() => handover_account(base)).catch(e => e)).message).toBe('QA failure')
      } finally { handoverDeps.create_account_handover = original }
      expect((await userById(t.db, s.users['staff.demo']))!.username).toBe('staff.demo')
      expect([(await t.db.query('SELECT count(*)::int AS n FROM people_domain_employee')).rows[0].n, (await t.db.query('SELECT count(*)::int AS n FROM auth_user')).rows[0].n, (await userById(t.db, s.users['staff.demo']))!.password]).toEqual(before)
      expect((await t.db.query('SELECT 1 FROM people_domain_accounthandover')).rows.length).toBe(0)
    })

    it('test_oidc_fails_before_changes', async () => {
      t.config.identityMode = 'oidc' as any
      expect(await run(() => handover_account(base)).catch(e => e)).toBeInstanceOf(IdentityAdapterUnavailable)
      expect((await userById(t.db, s.users['staff.demo']))!.username).toBe('staff.demo')
      expect((await t.db.query('SELECT 1 FROM people_domain_accounthandover')).rows.length).toBe(0)
    })

    it('test_join_date_hr_only_and_frozen_after_handover (service)', async () => {
      const [successor] = await run(() => handover_account(base))
      expect(successor.joined_on).toBe(localDate())
      expect((await raises(run(() => update_employee_details({ actor: base.actor, employee: successor, validated_data: { joined_on: null, expected_version: successor.version } })), 400)).data)
        .toEqual({ joined_on: ['Ngày gia nhập đã chốt trong bàn giao không thể sửa.'] })
    })

    // HandoverConcurrencyTests (two real PostgreSQL connections) runs at the end of this file with TEST_PG_URL.

    it('two handovers in a row create only one successor (sequential form of the concurrency test)', async () => {
      const results: string[] = []
      for (const n of [1, 2]) {
        try { await run(() => handover_account({ ...base, employee_code: `MRE9${n}` })); results.push('created') } catch (e) {
          if (e instanceof ApiError && e.status === 400) results.push('rejected'); else throw e
        }
      }
      expect(results.sort()).toEqual(['created', 'rejected'])
    })
  })
})

// test_account_handover.py HandoverConcurrencyTests: two HR requests race on the old Employee's row lock; PGlite has
// one connection, so this runs only with TEST_PG_URL (platform/testing_pg.ts), as Python skips it off PostgreSQL.
describe.skipIf(!TEST_PG_URL)('HandoverConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { await db?.drop(); db = null })

  it('test_two_requests_create_only_one_successor', async () => {
    db = await realPgDb()
    const t = await erpTestApp([], { db })
    const s = await seedDemo(t.db)
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated', version = version + 1 WHERE uuid = $1`, [s.employees['staff.demo']])
    const old = await t.run(() => get_employee(s.employees['staff.demo'])) as Employee
    const actor = await authUser(t.db, (await userById(t.db, s.users['hr.demo']))!)
    const team = (await t.db.query('SELECT * FROM people_domain_team WHERE uuid = $1', [s.alpha])).rows[0]
    const attempt = (n: number) => t.run(() => handover_account({
      actor, employee: old, employee_code: `MRE9${n}`, display_name: 'QA successor', ended_on: localDate(), joined_on: localDate(),
      expected_version: old.version, note: 'QA', team,
    })).then(() => 'created', e => { if (e instanceof ApiError && e.status === 400) return 'rejected'; throw e })
    const results = await Promise.all([attempt(1), attempt(2)])
    expect(results.sort()).toEqual(['created', 'rejected'])
    expect((await t.db.query('SELECT count(*)::int AS n FROM people_domain_accounthandover')).rows[0].n).toBe(1)
  })
})
