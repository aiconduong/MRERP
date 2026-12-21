// HTTP port of people_domain/tests.py (PeopleApiTests) and test_directory_status.py against the views port.
// Expectations changed by later approved decisions are noted inline (the Python test was not updated):
//  - ADR-0084: a Leader sees only the Teams they lead (+ self), not the whole company;
//  - ADR-0089: a new account is not forced to change its password.
import { type AuthUser, authUser, checkPassword, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeTeam } from '../platform/testing.js'
import { ArchivedEmployeeView } from './archived_profiles.js'
import { HireSourcesView } from './hire_sources.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { create_probation_employee, _deps as serviceDeps } from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const silent = { write() { return true } }

async function demoApp(over: Parameters<typeof erpTestApp>[1] = {}) {
  const t = await erpTestApp([register, app => app.mount('/api/v1/people/employees/archived/', ArchivedEmployeeView), app => app.mount('/api/v1/people/employees/hire-sources/', HireSourcesView)], over)
  await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: silent }))
  const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
  const ids: Record<string, number> = Object.fromEntries(rows.map(r => [r.username.replace('.demo', ''), r.id]))
  const emp = async (key: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[key]])).rows[0]
  const team = async (code: string) => (await t.db.query('SELECT * FROM people_domain_team WHERE code = $1', [code])).rows[0]
  const user = async (key: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, ids[key]))!)
  const groups = async (id: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [id])).rows.map(r => r.name)
  const audits = async (action: string, target?: string) => (await t.db.query(
    `SELECT * FROM people_domain_auditevent WHERE action = $1${target ? ' AND target_uuid = $2' : ''}`, target ? [action, target] : [action])).rows
  return { t, ids, emp, team, user, groups, audits }
}

function multipart(field: string, filename: string, content: Buffer, type = 'text/csv') {
  const boundary = '----mrerpboundary'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
    content, Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('PeopleApiTests', () => {
  let d: Awaited<ReturnType<typeof demoApp>>
  let t: TestApp
  beforeEach(async () => {
    d = await demoApp()
    t = d.t
  })
  const login = (key: string) => t.client.login(d.ids[key])
  const list = async (key: string) => { await login(key); return t.client.get('/api/v1/people/employees/') }
  const setStatus = (uuid: string, status: string) => t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [status, uuid])

  it('test_staff_only_sees_same_team_and_never_hr_fields', async () => {
    const r = await list('staff')
    expect(r.status).toBe(200)
    expect(new Set(r.json.results.map((i: any) => i.employee_code))).toEqual(new Set(['LDR01', 'STF01', 'TRY-ALPHA-01']))
    expect(r.json.results[0]).not.toHaveProperty('national_id')
    expect(r.json.results[0]).not.toHaveProperty('employment_status')
  })

  it('test_leader_sees_all_teams_without_sensitive_fields', async () => {
    const r = await list('leader')
    expect(r.status).toBe(200)
    // Python expects 6 (whole company); production scopes a Leader to the Teams they lead (ADR-0084).
    expect(r.json.count).toBe(3)
    expect(r.json.results[0]).toHaveProperty('employment_status')
    expect(r.json.results[0]).not.toHaveProperty('national_id')
    const probation = r.json.results.find((i: any) => i.employee_code === 'TRY-ALPHA-01')
    expect(probation.can_promote).toBe(true)
  })

  it('test_staff_cannot_retrieve_employee_outside_team', async () => {
    await login('staff')
    const r = await t.client.get(`/api/v1/people/employees/${(await d.emp('other')).uuid}/`)
    expect(r.status).toBe(404)
    expect(r.json.detail).toBe('No Employee matches the given query.')
  })

  it('test_staff_only_sees_own_organization_scope', async () => {
    await login('staff')
    const teams = await t.client.get('/api/v1/people/teams/')
    expect(teams.json.results.map((i: any) => i.code)).toEqual(['ALPHA'])
    expect((await t.client.get('/api/v1/people/departments/')).status).toBe(404)
  })

  it('test_leader_creates_flat_team_without_department', async () => {
    await login('leader')
    const r = await t.client.post('/api/v1/people/teams/', { code: 'CREATIVE', name: 'Creative' })
    expect(r.status).toBe(201)
    const team = await d.team('CREATIVE')
    expect(team.department_id).toBeNull()
    expect(r.json).not.toHaveProperty('department')
    expect(Object.keys(r.json)).toEqual(['uuid', 'code', 'name', 'is_active', 'leader_count', 'group_name', 'block_split', 'logo_url', 'created_at', 'updated_at'])
    const [event] = await d.audits('people.team.created', team.uuid)
    expect(event.changes).toEqual({ code: 'CREATIVE', name: 'Creative' })
  })

  it('test_leader_updates_team_and_change_is_audited', async () => {
    const team = await d.team('ALPHA')
    await login('leader')
    const r = await t.client.patch(`/api/v1/people/teams/${team.uuid}/`, { code: 'ALPHA-OPS', name: 'Alpha Operations', is_active: false })
    expect(r.status).toBe(200)
    const after = (await t.db.query('SELECT * FROM people_domain_team WHERE uuid = $1', [team.uuid])).rows[0]
    expect(after.code).toBe('ALPHA-OPS')
    expect(after.is_active).toBe(true)
    const [event] = await d.audits('people.team.updated', team.uuid)
    expect(event.changes).toEqual({ code: { from: 'ALPHA', to: 'ALPHA-OPS' }, name: { from: 'Alpha', to: 'Alpha Operations' } })
  })

  it('test_team_archive_requires_no_members_or_leaders_and_is_audited', async () => {
    const alpha = await d.team('ALPHA')
    await login('leader')
    const blocked = await t.client.post(`/api/v1/people/teams/${alpha.uuid}/archive/`, {})
    expect(blocked.status).toBe(400)
    expect(blocked.json.errors).toEqual({ team: ['Phải chuyển hết nhân sự và gỡ toàn bộ Leader trước khi archive Team.'] })
    const empty = await makeTeam(t.db, { code: 'EMPTY', name: 'Empty' })
    const r = await t.client.post(`/api/v1/people/teams/${empty}/archive/`, {})
    expect(r.status).toBe(200)
    expect(r.json.is_active).toBe(false)
    expect((await t.db.query('SELECT is_active FROM people_domain_team WHERE uuid = $1', [empty])).rows[0].is_active).toBe(false)
    expect(await d.audits('people.team.archived', empty)).toHaveLength(1)
  })

  it('test_hr_creates_active_probation_account_and_employee', async () => {
    await login('hr')
    const r = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE013', display_name: 'Nhân sự MRE013', username: 'MRE013' })
    expect(r.status).toBe(201)
    const employee = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'MRE013'`)).rows[0]
    expect(employee.employment_status).toBe('probation')
    const u = (await userById(t.db, employee.identity_user_id))!
    expect(u.is_active).toBe(true)
    expect(checkPassword(r.json.temporary_password, u.password).ok).toBe(true)
    // ADR-0089: must_change_password stays False (the Python test predates it).
    expect((await t.db.query('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employee.uuid])).rows[0].must_change_password).toBe(false)
    const [event] = await d.audits('people.employee.created', employee.uuid)
    expect(JSON.stringify(event.changes).toLowerCase()).not.toContain('password')
    expect(Object.keys(r.json).at(-1)).toBe('temporary_password')
  })

  // ADR-0155: code + name required; joined date, CV link, hire source and status are optional and saved.
  it('adr0155_create_saves_name_join_date_cv_source_and_chosen_status', async () => {
    await login('hr')
    const r = await t.client.post('/api/v1/people/employees/', {
      employee_code: 'MRE030', display_name: 'Nguyễn Văn A', create_account: false, joined_on: '2026-12-20',
      cv_url: 'https://drive.example.com/cv-a.pdf', hire_source: 'facebook', employment_status: 'official',
    })
    expect(r.status).toBe(201)
    const e = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'MRE030'`)).rows[0]
    expect([e.display_name, e.employment_status, e.cv_url, e.hire_source]).toEqual(['Nguyễn Văn A', 'official', 'https://drive.example.com/cv-a.pdf', 'facebook'])
    expect(String(e.joined_on instanceof Date ? e.joined_on.toISOString().slice(0, 10) : e.joined_on).slice(0, 10)).toBe('2026-12-20')
    expect(r.json.hire_source_label).toBe('Facebook')
    expect(r.json.hire_source_options.map((o: any) => o.value)).toContain('gmail')
    const [event] = await d.audits('people.employee.created', e.uuid)
    expect(event.changes.employment_status).toBe('official')
    expect(JSON.stringify(event.changes)).not.toContain('drive.example.com')
  })

  it('adr0155_only_code_and_name_are_required_status_defaults_to_probation', async () => {
    await login('hr')
    const noName = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE031', create_account: false })
    expect(noName.status).toBe(400)
    expect(noName.json.errors).toHaveProperty('display_name')
    const blank = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE031', display_name: '  ', create_account: false })
    expect(blank.status).toBe(400)
    const ok = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE031', display_name: 'Trần B', create_account: false })
    expect(ok.status).toBe(201)
    const e = (await t.db.query(`SELECT employment_status, cv_url, hire_source, joined_on FROM people_domain_employee WHERE employee_code = 'MRE031'`)).rows[0]
    expect([e.employment_status, e.cv_url, e.hire_source, e.joined_on]).toEqual(['probation', '', '', null])
  })

  it('adr0155_rejects_bad_cv_link_unknown_source_and_terminated_status', async () => {
    await login('hr')
    const base = { employee_code: 'MRE032', display_name: 'Lê C', create_account: false }
    for (const [extra, field] of [
      [{ cv_url: 'javascript:alert(1)' }, 'cv_url'], [{ cv_url: 'not a link' }, 'cv_url'], [{ cv_url: 'https://x.vn/' + 'a'.repeat(500) }, 'cv_url'],
      [{ hire_source: 'tiktok-unknown' }, 'hire_source'], [{ employment_status: 'terminated' }, 'employment_status'],
    ] as const) {
      const r = await t.client.post('/api/v1/people/employees/', { ...base, ...extra })
      expect(r.status, field).toBe(400)
      expect(r.json.errors).toHaveProperty(field)
    }
    expect((await t.db.query(`SELECT 1 FROM people_domain_employee WHERE employee_code = 'MRE032'`)).rows).toHaveLength(0)
  })

  it('adr0155_cv_and_source_are_hr_only_and_hr_can_edit_them', async () => {
    await login('hr')
    await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE033', display_name: 'Phạm D', create_account: false, cv_url: 'https://cv.example.com/d', hire_source: 'gmail' })
    const uuid = (await t.db.query(`SELECT uuid, version FROM people_domain_employee WHERE employee_code = 'MRE033'`)).rows[0]
    const edited = await t.client.patch(`/api/v1/people/employees/${uuid.uuid}/`, { hire_source: 'zalo', cv_url: '', expected_version: uuid.version })
    expect(edited.status).toBe(200)
    expect([edited.json.hire_source, edited.json.cv_url]).toEqual(['zalo', ''])
    const badEdit = await t.client.patch(`/api/v1/people/employees/${uuid.uuid}/`, { hire_source: 'nope', expected_version: edited.json.version })
    expect(badEdit.status).toBe(400)
    await t.db.query(`UPDATE people_domain_employee SET cv_url = 'https://cv.example.com/x' WHERE uuid = $1`, [uuid.uuid])
    for (const key of ['staff', 'leader']) {
      const r = await list(key)
      for (const row of r.json.results) { expect(row).not.toHaveProperty('cv_url'); expect(row).not.toHaveProperty('hire_source') }
    }
  })

  it('adr0155_hire_sources_catalog_for_people_who_add_employees_only', async () => {
    await login('hr')
    const r = await t.client.get('/api/v1/people/employees/hire-sources/')
    expect(r.status).toBe(200)
    expect(r.json.sources.slice(0, 2)).toEqual([{ value: 'facebook', label: 'Facebook' }, { value: 'gmail', label: 'Gmail' }])
    expect(r.json.statuses.map((s: any) => s.value)).toEqual(['probation', 'official', 'paused'])
    await login('staff')
    expect((await t.client.get('/api/v1/people/employees/hire-sources/')).status).toBe(403)
  })

  it('test_non_hr_cannot_create_employee', async () => {
    await login('staff')
    const r = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE014', display_name: 'Nhân sự MRE014', username: 'MRE014' })
    expect(r.status).toBe(403)
    expect(r.json.detail).toBe('Bạn không có capability phù hợp.')
  })

  it('test_hr_can_create_employee_without_identity_account', async () => {
    await login('hr')
    const r = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE015', display_name: 'Nhân sự MRE015', create_account: false })
    expect(r.status).toBe(201)
    const employee = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'MRE015'`)).rows[0]
    expect(employee.identity_user_id).toBeNull()
    expect(r.json.username).toBeNull()
    expect(r.json).not.toHaveProperty('temporary_password')
    const [event] = await d.audits('people.employee.created', employee.uuid)
    expect(event.changes.account_created).toBe(false)
  })

  it('test_duplicate_employee_code_is_rejected', async () => {
    await t.db.query(`UPDATE people_domain_employee SET employee_code = 'MRE017' WHERE employee_code = 'STF01'`)
    await login('hr')
    const r = await t.client.post('/api/v1/people/employees/', { employee_code: 'mre017', display_name: 'Nhân sự MRE017', create_account: false })
    expect(r.status).toBe(400)
    expect(r.json.code).toBe('validation_error')
    expect(r.json.errors).toHaveProperty('employee_code')
    expect(r.headers['x-correlation-id']).toBeTruthy()
    expect(r.json.correlation_id).toBe(r.headers['x-correlation-id'])
  })

  it('test_employee_is_rolled_back_when_account_provisioning_fails', async () => {
    const original = serviceDeps.provision_account
    serviceDeps.provision_account = async () => { throw Object.assign(new Error('forced'), { code: '23505' }) }
    try {
      const err = await t.run(async () => create_probation_employee({ actor: await d.user('hr'), employee_code: 'MRE016', username: 'MRE016' })).catch(x => x)
      expect(err.message).toBe('forced')
    } finally { serviceDeps.provision_account = original }
    expect((await t.db.query(`SELECT 1 FROM people_domain_employee WHERE employee_code = 'MRE016'`)).rows).toHaveLength(0)
  })

  it('test_hr_updates_sensitive_details_with_version_check', async () => {
    const employee = await d.emp('staff')
    await login('hr')
    const r = await t.client.patch(`/api/v1/people/employees/${employee.uuid}/`, {
      display_name: 'Nhân sự Alpha', national_id: '001234567890', date_of_birth: '1998-05-17', address: 'Hà Nội', expected_version: employee.version,
    })
    expect(r.status).toBe(200)
    expect(r.json.national_id).toBe('001234567890')
    expect((await d.emp('staff')).version).toBe(2)
  })

  it('test_stale_hr_update_is_rejected', async () => {
    const employee = await d.emp('staff')
    await login('hr')
    const r = await t.client.patch(`/api/v1/people/employees/${employee.uuid}/`, { display_name: 'Không ghi đè', expected_version: 99 })
    expect(r.status).toBe(400)
  })

  it('missing expected_version answers the raw DRF body (partial_update)', async () => {
    const employee = await d.emp('staff')
    await login('hr')
    const r = await t.client.patch(`/api/v1/people/employees/${employee.uuid}/`, { display_name: 'X' })
    expect(r.status).toBe(400)
    expect(r.json).toEqual({ expected_version: 'Trường này là bắt buộc.' })
  })

  it('test_leader_promotes_probation_employee_in_own_team_with_note', async () => {
    const target = await d.emp('staff')
    await setStatus(target.uuid, 'probation')
    await login('leader')
    const r = await t.client.post(`/api/v1/people/employees/${target.uuid}/promote/`, { note: 'Đạt yêu cầu thử việc' })
    expect(r.status).toBe(200)
    expect(r.json.can_edit).toBe(false) // EmployeeLeaderSerializer(updated) has no request context
    expect((await d.emp('staff')).employment_status).toBe('official')
    const [event] = await d.audits('people.employee.promoted', target.uuid)
    expect(event.changes.from).toBe('probation')
    expect(event.changes.to).toBe('official')
    expect(JSON.stringify(event.changes)).not.toContain('Đạt yêu cầu thử việc')
  })

  it('test_leader_cannot_promote_employee_outside_led_team', async () => {
    const target = await d.emp('other')
    await setStatus(target.uuid, 'probation')
    await login('leader')
    const r = await t.client.post(`/api/v1/people/employees/${target.uuid}/promote/`, { note: 'Không cùng team' })
    expect(r.status).toBe(403)
    expect(r.json.code).toBe('permission_denied')
  })

  it('test_ceo_has_hr_projection_and_can_promote_across_company', async () => {
    const target = await d.emp('other')
    await setStatus(target.uuid, 'probation')
    await login('ceo')
    const listing = await t.client.get('/api/v1/people/employees/')
    expect(listing.status).toBe(200)
    const payload = listing.json.results.find((i: any) => i.uuid === target.uuid)
    expect(payload).toHaveProperty('national_id')
    expect(payload.can_promote).toBe(true)
    const r = await t.client.post(`/api/v1/people/employees/${target.uuid}/promote/`, { note: 'CEO duyệt toàn công ty' })
    expect(r.status).toBe(200)
  })

  it('test_promotion_requires_note', async () => {
    const target = await d.emp('staff')
    await setStatus(target.uuid, 'probation')
    await login('leader')
    expect((await t.client.post(`/api/v1/people/employees/${target.uuid}/promote/`, { note: '' })).status).toBe(400)
  })

  it('test_leader_can_move_employee_to_one_team', async () => {
    const target = await d.emp('other')
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [target.uuid])
    const alpha = await d.team('ALPHA')
    await login('leader')
    const r = await t.client.put(`/api/v1/people/employees/${target.uuid}/membership/`, { team_uuid: alpha.uuid })
    expect(r.status).toBe(200)
    expect((await d.emp('other')).team_id).toBe(alpha.uuid)
  })

  it('test_team_accepts_multiple_leaders_and_audits_relation', async () => {
    const target = await d.emp('other')
    await t.db.query(`UPDATE people_domain_employee SET rank = 'leader' WHERE uuid = $1`, [target.uuid])
    const alpha = await d.team('ALPHA')
    await login('leader')
    const r = await t.client.post(`/api/v1/people/teams/${alpha.uuid}/leaders/`, { employee_uuid: target.uuid })
    expect(r.status).toBe(201)
    expect(Object.keys(r.json)).toEqual(['uuid', 'leader', 'leader_name', 'leader_code', 'created_at'])
    expect((await t.db.query('SELECT count(*)::int AS n FROM people_domain_teamleadership WHERE team_id = $1', [alpha.uuid])).rows[0].n).toBe(2)
    expect(await d.audits('people.leadership.created')).toHaveLength(1)
    const again = await t.client.post(`/api/v1/people/teams/${alpha.uuid}/leaders/`, { employee_uuid: target.uuid })
    expect(again.status).toBe(200)
    const leaders = await t.client.get(`/api/v1/people/teams/${alpha.uuid}/leaders/`)
    expect(leaders.json).toHaveLength(2)
  })

  it('test_inactive_account_fails_closed', async () => {
    await login('staff')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [d.ids.staff])
    expect((await t.client.get('/api/v1/people/employees/')).status).toBe(403)
  })

  it('test_unsupported_employment_status_fails_closed', async () => {
    await setStatus((await d.emp('staff')).uuid, 'legacy')
    const r = await list('staff')
    expect(r.status).toBe(403)
    expect(r.json.code).toBe('permission_denied')
    expect(r.json).toHaveProperty('correlation_id')
  })

  it('test_unauthenticated_people_request_has_safe_error_envelope', async () => {
    const r = await t.client.get('/api/v1/people/employees/')
    expect(r.status).toBe(403)
    expect(r.json.code).toBe('not_authenticated')
    expect(r.json.correlation_id).toBe(r.headers['x-correlation-id'])
    expect(r.json).not.toHaveProperty('errors')
  })

  it('test_staff_search_and_team_filter_do_not_leak_outside_scope', async () => {
    await login('staff')
    const search = await t.client.get('/api/v1/people/employees/?search=OTH01')
    expect(search.status).toBe(200)
    expect(search.json.count).toBe(0)
    const beta = await d.team('BETA')
    const filtered = await t.client.get(`/api/v1/people/employees/?team=${beta.uuid}`)
    expect(filtered.status).toBe(200)
    expect(filtered.json.count).toBe(0)
  })

  it('test_directory_pagination_uses_scoped_count', async () => {
    const alpha = await d.team('ALPHA')
    for (let i = 0; i < 25; i++) await makeEmployee(t.db, { code: `PAGE-${String(i).padStart(2, '0')}`, name: `Page ${i}`, teamId: alpha.uuid, status: 'probation' })
    await login('staff')
    const first = await t.client.get('/api/v1/people/employees/?page=1')
    const second = await t.client.get('/api/v1/people/employees/?page=2')
    expect(first.json.count).toBe(28)
    expect(first.json.results).toHaveLength(20)
    expect(second.json.results).toHaveLength(8)
    expect(first.json.next).toBe('http://testserver/api/v1/people/employees/?page=2')
    expect(Object.keys(first.json)).toEqual(['count', 'next', 'previous', 'results', 'status_counts'])
  })

  it('test_leader_detail_never_contains_hr_fields', async () => {
    await login('leader')
    const r = await t.client.get(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/`)
    expect(r.status).toBe(200)
    for (const field of ['national_id', 'date_of_birth', 'address', 'username']) expect(r.json).not.toHaveProperty(field)
  })

  it('test_staff_cannot_manage_team_or_membership', async () => {
    const alpha = await d.team('ALPHA')
    await login('staff')
    const create = await t.client.post('/api/v1/people/teams/', { code: 'NOPE', name: 'Nope' })
    const move = await t.client.put(`/api/v1/people/employees/${(await d.emp('other')).uuid}/membership/`, { team_uuid: alpha.uuid })
    expect(create.status).toBe(403)
    expect(move.status).toBe(403)
  })

  it('test_leader_cannot_change_own_membership', async () => {
    const beta = await d.team('BETA')
    await login('leader')
    const r = await t.client.put(`/api/v1/people/employees/${(await d.emp('leader')).uuid}/membership/`, { team_uuid: beta.uuid })
    expect(r.status).toBe(403)
  })

  // Security review 18/12/2026: a Leader moved anyone (CEO, HR) into the Team they lead, then reset that password.
  it('a Leader cannot move a CEO, HR or Leader into their Team', async () => {
    const alpha = await d.team('ALPHA')
    await t.db.query(`UPDATE people_domain_employee SET rank = 'leader' WHERE uuid = $1`, [(await d.emp('other')).uuid])
    await login('leader')
    for (const key of ['ceo', 'hr', 'other']) {
      const r = await t.client.put(`/api/v1/people/employees/${(await d.emp(key)).uuid}/membership/`, { team_uuid: alpha.uuid })
      expect(r.status).toBe(403)
      expect((await d.emp(key)).team_id).not.toBe(alpha.uuid)
    }
    await login('hr')
    expect((await t.client.put(`/api/v1/people/employees/${(await d.emp('other')).uuid}/membership/`, { team_uuid: alpha.uuid })).status).toBe(200)
  })

  it('a Leader never resets the password of a CEO, HR, Leader or the admin login in their Team', async () => {
    const alpha = await d.team('ALPHA')
    await login('leader')
    for (const key of ['ceo', 'hr']) {
      await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [alpha.uuid, (await d.emp(key)).uuid])
      const r = await t.client.post(`/api/v1/people/employees/${(await d.emp(key)).uuid}/account/reset-password/`, {})
      expect(r.status).toBe(403)
    }
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [d.ids.staff])
    expect((await t.client.post(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/account/reset-password/`, {})).status).toBe(403)
  })

  // Permission audit 18/12/2026 (user: "Sửa 3 lỗi").
  it('a Leader cannot take ordinary staff out of a Team they do not lead, so cannot reset that password', async () => {
    const alpha = await d.team('ALPHA'), beta = await d.team('BETA')
    const other = await d.emp('other')
    expect(other.team_id).toBe(beta.uuid)
    await login('leader')
    for (const team_uuid of [alpha.uuid, null]) {
      const r = await t.client.put(`/api/v1/people/employees/${other.uuid}/membership/`, { team_uuid })
      expect(r.status).toBe(403)
      expect(r.json.detail).toBe('Leader chỉ chuyển được người chưa có Team hoặc thuộc Team mình. Hãy nhờ HCNS.')
    }
    expect((await d.emp('other')).team_id).toBe(beta.uuid)
    expect((await t.client.post(`/api/v1/people/employees/${other.uuid}/account/reset-password/`, {})).status).toBe(403)
    // their own member still moves
    expect((await t.client.put(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/membership/`, { team_uuid: null })).status).toBe(200)
  })

  it('HR never resets, locks, pauses or terminates a CEO or the admin login; a CEO can', async () => {
    const ceo = await d.emp('ceo'), staff = await d.emp('staff')
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [d.ids.staff]) // stands for the admin login
    const before = (await t.db.query('SELECT id, password, is_active FROM auth_user ORDER BY id')).rows
    await login('hr')
    for (const target of [ceo, staff]) {
      const url = `/api/v1/people/employees/${target.uuid}/`
      const calls = [
        await t.client.post(`${url}account/reset-password/`, {}),
        await t.client.post(`${url}account/lock/`, {}),
        await t.client.post(`${url}account/unlock/`, {}),
        await t.client.post(`${url}employment/`, { command: 'pause', note: 'QA' }),
        await t.client.post(`${url}employment/`, { command: 'terminate', note: 'QA' }),
      ]
      expect(calls.map(r => r.status)).toEqual([403, 403, 403, 403, 403])
      expect(calls.every(r => !JSON.stringify(r.json).includes('temporary_password'))).toBe(true)
    }
    const shown = (await t.client.get(`/api/v1/people/employees/${ceo.uuid}/`)).json
    expect([shown.can_reset_password, shown.can_manage_account, shown.can_change_employment]).toEqual([false, false, false])
    expect((await t.db.query('SELECT id, password, is_active FROM auth_user ORDER BY id')).rows).toEqual(before)
    // ordinary people: HR works as before
    const other = await d.emp('other')
    expect((await t.client.post(`/api/v1/people/employees/${other.uuid}/account/reset-password/`, {})).status).toBe(200)
    expect((await t.client.post(`/api/v1/people/employees/${other.uuid}/account/lock/`, {})).status).toBe(200)
    // a CEO resets another CEO
    await t.db.query(`UPDATE people_domain_employee SET rank = 'ceo' WHERE uuid = $1`, [(await d.emp('leader')).uuid])
    await login('ceo')
    expect((await t.client.post(`/api/v1/people/employees/${(await d.emp('leader')).uuid}/account/reset-password/`, {})).status).toBe(200)
  })

  it('a Leader cannot edit a Team they do not lead', async () => {
    const beta = await d.team('BETA')
    await login('leader')
    for (const method of ['patch', 'put'] as const) {
      const r = await t.client[method](`/api/v1/people/teams/${beta.uuid}/`, { code: 'TAKEN', name: 'Taken' })
      expect(r.status).toBe(403)
      expect(r.json.detail).toBe('Chỉ CEO hoặc Leader của Team được sửa Team.')
    }
    expect((await d.team('BETA')).name).toBe('Beta')
    await login('ceo')
    expect((await t.client.patch(`/api/v1/people/teams/${beta.uuid}/`, { name: 'Beta 2' })).status).toBe(200)
  })

  it('a Leader adds or removes Leaders only in Teams they lead', async () => {
    const beta = await d.team('BETA')
    const other = await d.emp('other')
    await t.db.query(`UPDATE people_domain_employee SET rank = 'leader' WHERE uuid = $1`, [other.uuid])
    await login('leader')
    expect((await t.client.post(`/api/v1/people/teams/${beta.uuid}/leaders/`, { employee_uuid: other.uuid })).status).toBe(403)
    await login('hr')
    expect((await t.client.post(`/api/v1/people/teams/${beta.uuid}/leaders/`, { employee_uuid: other.uuid })).status).toBe(201)
    await login('leader')
    expect((await t.client.delete(`/api/v1/people/teams/${beta.uuid}/leaders/${other.uuid}/`)).status).toBe(403)
    expect((await t.db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [beta.uuid, other.uuid])).rows).toHaveLength(1)
  })

  it('test_leader_cannot_add_or_remove_own_leadership', async () => {
    const alpha = await d.team('ALPHA'), beta = await d.team('BETA')
    const leader = await d.emp('leader')
    await login('leader')
    const add = await t.client.post(`/api/v1/people/teams/${beta.uuid}/leaders/`, { employee_uuid: leader.uuid })
    const remove = await t.client.delete(`/api/v1/people/teams/${alpha.uuid}/leaders/${leader.uuid}/`)
    expect(add.status).toBe(403)
    expect(add.json.detail).toBe('Không được tự gán quyền Leader–Team cho chính mình.')
    expect(remove.status).toBe(403)
    expect(remove.json.detail).toBe('Không được tự gỡ quan hệ Leader–Team của chính mình.')
    expect((await t.db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [alpha.uuid, leader.uuid])).rows).toHaveLength(1)
  })

  it('test_employee_update_audit_minimizes_sensitive_values', async () => {
    const employee = await d.emp('staff')
    await login('hr')
    const r = await t.client.patch(`/api/v1/people/employees/${employee.uuid}/`, {
      display_name: 'Tên đã cập nhật', national_id: '009999999999', address: 'Địa chỉ không được ghi audit', expected_version: employee.version,
    })
    expect(r.status).toBe(200)
    const [event] = await d.audits('people.employee.updated', employee.uuid)
    expect(event.changes.display_name).toEqual({ from: 'Nguyễn Minh Anh', to: 'Tên đã cập nhật' })
    expect(event.changes.national_id).toEqual({ changed: true })
    expect(event.changes.address).toEqual({ changed: true })
    expect(JSON.stringify(event.changes)).not.toContain('009999999999')
    expect(JSON.stringify(event.changes)).not.toContain('Địa chỉ không được ghi audit')
  })

  it('test_membership_and_leadership_removal_are_audited', async () => {
    const alpha = await d.team('ALPHA')
    const target = await d.emp('other')
    await login('hr')
    const moved = await t.client.put(`/api/v1/people/employees/${target.uuid}/membership/`, { team_uuid: alpha.uuid })
    expect(moved.status).toBe(200)
    const [membership] = await d.audits('people.membership.changed', target.uuid)
    expect(membership.changes.to_team).toBe(alpha.uuid)
    await login('ceo')
    const leader = await d.emp('leader')
    const removed = await t.client.delete(`/api/v1/people/teams/${alpha.uuid}/leaders/${leader.uuid}/`)
    expect(removed.status).toBe(204)
    const [event] = await d.audits('people.leadership.removed', alpha.uuid)
    expect(event.changes.leader).toBe(leader.uuid)
  })

  it('test_me_endpoint_uses_session_actor', async () => {
    await login('staff')
    const r = await t.client.get(`/api/v1/people/employees/me/?employee_uuid=${(await d.emp('other')).uuid}`)
    expect(r.status).toBe(200)
    expect(r.json.uuid).toBe((await d.emp('staff')).uuid)
    expect(r.json).not.toHaveProperty('national_id')
  })

  it('test_self_profile_updates_only_allowed_fields', async () => {
    const employee = await d.emp('staff')
    await login('staff')
    const r = await t.client.patch('/api/v1/people/employees/me/', { display_name: 'Tên tự cập nhật', date_of_birth: '1998-04-03', address: 'Địa chỉ cá nhân', expected_version: employee.version })
    expect(r.status).toBe(200)
    expect(r.json.display_name).toBe('Tên tự cập nhật')
    expect(r.json).not.toHaveProperty('national_id')
    expect(await d.audits('people.employee.updated', employee.uuid)).toHaveLength(1)
    const missing = await t.client.patch('/api/v1/people/employees/me/', { display_name: 'X' })
    expect(missing.status).toBe(400)
    expect(missing.json.errors).toEqual({ expected_version: ['Trường này là bắt buộc.'] })
  })

  it('test_staff_changes_own_password_and_clears_temporary_flag', async () => {
    const employee = await d.emp('staff')
    await t.db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
      VALUES (true, '[]', NULL, now(), $1)`, [employee.uuid])
    await login('staff')
    const r = await t.client.post('/api/v1/people/employees/me/change-password/', { current_password: 'Test-Only-1234!', new_password: 'Changed-Only-9876!' })
    expect(r.status).toBe(204)
    const u = (await userById(t.db, d.ids.staff))!
    expect(checkPassword('Changed-Only-9876!', u.password).ok).toBe(true)
    expect((await t.db.query('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employee.uuid])).rows[0].must_change_password).toBe(false)
    // update_session_auth_hash keeps this session signed in.
    expect((await t.client.get('/api/v1/people/employees/me/')).status).toBe(200)
  })

  it('test_hr_provisions_account_and_password_is_returned_once_only', async () => {
    const employee = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'TRY-ALPHA-01'`)).rows[0]
    await t.db.query(`UPDATE people_domain_employee SET employee_code = 'MRE019' WHERE uuid = $1`, [employee.uuid])
    await login('hr')
    const r = await t.client.post(`/api/v1/people/employees/${employee.uuid}/account/provision/`, { username: 'MRE019' })
    expect(r.status).toBe(200)
    expect(Object.keys(r.json)).toEqual(['employee', 'temporary_password'])
    const password = r.json.temporary_password
    const after = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee.uuid])).rows[0]
    expect(checkPassword(password, (await userById(t.db, after.identity_user_id))!.password).ok).toBe(true)
    expect(await d.groups(after.identity_user_id)).toEqual(['People Staff'])
    const [event] = await d.audits('people.account.provisioned', employee.uuid)
    expect(JSON.stringify(event.changes)).not.toContain(password)
    const detail = await t.client.get(`/api/v1/people/employees/${employee.uuid}/`)
    expect(detail.json).not.toHaveProperty('temporary_password')
  })

  it('test_leader_resets_password_only_inside_managed_team', async () => {
    await login('leader')
    const allowed = await t.client.post(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/account/reset-password/`, {})
    const denied = await t.client.post(`/api/v1/people/employees/${(await d.emp('other')).uuid}/account/reset-password/`, {})
    expect(allowed.status).toBe(200)
    expect(denied.status).toBe(403)
    expect(denied.json.detail).toBe('Bạn chỉ được reset mật khẩu account trong scope được quản lý.')
    expect(checkPassword(allowed.json.temporary_password, (await userById(t.db, d.ids.staff))!.password).ok).toBe(true)
  })

  it('idempotency key must be a UUID', async () => {
    await login('hr')
    const r = await t.client.post(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/account/reset-password/`, {}, { 'idempotency-key': 'nope' })
    expect(r.status).toBe(400)
    expect(r.json).toMatchObject({ code: 'validation_error', detail: 'Idempotency-Key phải là UUID.' })
    expect(r.json).not.toHaveProperty('errors')
  })

  it('test_hr_locks_and_unlocks_account_but_staff_cannot', async () => {
    const url = `/api/v1/people/employees/${(await d.emp('staff')).uuid}/account`
    await login('hr')
    expect((await t.client.post(`${url}/lock/`, {})).status).toBe(200)
    expect((await userById(t.db, d.ids.staff))!.is_active).toBe(false)
    const unlocked = await t.client.post(`${url}/unlock/`, {})
    expect(unlocked.status).toBe(200)
    expect(unlocked.json.employee.account_active).toBe(true)
    await login('other')
    expect((await t.client.post(`${url}/lock/`, {})).status).toBe(403)
  })

  it('retry is 404 outside OIDC', async () => {
    await login('hr')
    const r = await t.client.post(`/api/v1/people/employees/${(await d.emp('staff')).uuid}/account/retry/`, {})
    expect(r.status).toBe(404)
    expect(r.json.detail).toBe('Không tìm thấy.')
  })

  it('test_termination_revokes_and_reactivation_restores_access_bundle', async () => {
    const employee = await d.emp('staff')
    const initial = await d.groups(d.ids.staff)
    await login('hr')
    const terminate = await t.client.post(`/api/v1/people/employees/${employee.uuid}/employment/`, { command: 'terminate', note: 'Kết thúc hợp đồng kiểm thử' })
    expect(terminate.status).toBe(200)
    expect((await d.emp('staff')).employment_status).toBe('terminated')
    expect((await userById(t.db, d.ids.staff))!.is_active).toBe(false)
    expect(await d.groups(d.ids.staff)).toEqual([])
    const reactivate = await t.client.post(`/api/v1/people/employees/${employee.uuid}/employment/`, { command: 'reactivate', note: 'Quay lại làm việc' })
    expect(reactivate.status).toBe(200)
    expect((await d.emp('staff')).employment_status).toBe('official')
    expect((await userById(t.db, d.ids.staff))!.is_active).toBe(true)
    expect(await d.groups(d.ids.staff)).toEqual(initial)
    const history = await t.client.get(`/api/v1/people/employees/${employee.uuid}/history/`)
    expect(history.status).toBe(200)
    expect(history.json.employment.map((x: any) => x.to_status)).toEqual(['official', 'terminated'])
  })

  it('test_membership_change_creates_effective_history', async () => {
    const target = await d.emp('other')
    const alpha = await d.team('ALPHA')
    await login('hr')
    expect((await t.client.put(`/api/v1/people/employees/${target.uuid}/membership/`, { team_uuid: alpha.uuid })).status).toBe(200)
    const history = (await t.db.query('SELECT h.*, f.code AS from_code FROM people_domain_teammembershiphistory h JOIN people_domain_team f ON f.uuid = h.from_team_id WHERE h.employee_id = $1', [target.uuid])).rows
    expect(history).toHaveLength(1)
    expect(history[0].to_team_id).toBe(alpha.uuid)
    expect(history[0].from_code).toBe('BETA')
  })

  it('test_only_ceo_manages_access_bundle_and_cannot_change_self', async () => {
    await login('hr')
    expect((await t.client.get('/api/v1/people/access/')).status).toBe(403)
    await login('ceo')
    const listing = await t.client.get('/api/v1/people/access/')
    expect(listing.status).toBe(200)
    const update = await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: (await d.emp('other')).uuid, bundle: 'hr' })
    expect(update.status).toBe(204)
    expect(await d.groups(d.ids.other)).toEqual(['People HR'])
    const self = await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: (await d.emp('ceo')).uuid, bundle: 'staff' })
    expect(self.status).toBe(403)
  })

  it('test_ceo_can_assign_new_leader_without_team_membership', async () => {
    await login('ceo')
    const created = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE017', display_name: 'Nhân sự MRE017', username: 'MRE017' })
    expect(created.status).toBe(201)
    const uid = created.json.uuid
    await login('hr')
    expect((await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: uid, bundle: 'leader' })).status).toBe(403)
    await login('ceo')
    expect((await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: uid, bundle: 'leader' })).status).toBe(204)
    let employee = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uid])).rows[0]
    expect(employee.rank).toBe('leader')
    expect(employee.team_id).toBeNull()
    const team = (await d.emp('staff')).team_id
    expect((await t.client.post(`/api/v1/people/teams/${team}/leaders/`, { employee_uuid: uid })).status).toBe(201)
    employee = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uid])).rows[0]
    expect(employee.team_id).toBeNull()
  })

  it('test_hr_audit_projection_excludes_access_changes', async () => {
    await login('ceo')
    await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: (await d.emp('other')).uuid, bundle: 'hr' })
    await login('hr')
    const hrAudit = await t.client.get('/api/v1/people/audit/')
    expect(hrAudit.status).toBe(200)
    expect(hrAudit.json.results.map((i: any) => i.action)).not.toContain('people.access.bundle_changed')
    await login('ceo')
    const ceoAudit = await t.client.get('/api/v1/people/audit/')
    expect(ceoAudit.json.results.map((i: any) => i.action)).toContain('people.access.bundle_changed')
  })

  it('test_csv_import_export_never_contains_password', async () => {
    await login('hr')
    const exported = await t.client.get('/api/v1/people/employees/export-csv/')
    expect(exported.status).toBe(200)
    expect(exported.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(exported.headers['content-disposition']).toBe('attachment; filename="mrerp-employees.csv"')
    expect(exported.text.startsWith('﻿employee_code,display_name,job_title,team_code,employment_status\r\n')).toBe(true)
    expect(exported.text.toLowerCase()).not.toContain('password')
    const upload = multipart('file', 'employees.csv', Buffer.from('employee_code,display_name,job_title,team_code\nMRE018,Nhan su CSV,QA,ALPHA\n'))
    const imported = await t.client.post('/api/v1/people/employees/import-csv/', upload.body, upload.headers)
    expect(imported.status).toBe(200)
    expect(imported.json).toEqual({ created: 1 })
    const employee = (await t.db.query(`SELECT * FROM people_domain_employee WHERE employee_code = 'MRE018'`)).rows[0]
    expect(employee.identity_user_id).toBeNull()
    expect(employee.employment_status).toBe('probation')
    const missing = await t.client.post('/api/v1/people/employees/import-csv/', multipart('other', 'x.csv', Buffer.from('a')).body, upload.headers)
    expect(missing.json.errors).toEqual({ file: ['File CSV là bắt buộc.'] })
    const json = await t.client.post('/api/v1/people/employees/import-csv/', { file: 'x' })
    expect(json.status).toBe(415)
    expect(json.json.code).toBe('unsupported_media_type')
  })

  it('router root, lookup regex and invalid UUIDs behave like Django', async () => {
    await login('staff')
    const root = await t.client.get('/api/v1/people/')
    expect(root.json).toEqual({
      employees: 'http://testserver/api/v1/people/employees/', teams: 'http://testserver/api/v1/people/teams/',
      access: 'http://testserver/api/v1/people/access/', audit: 'http://testserver/api/v1/people/audit/',
    })
    expect((await t.client.get('/api/v1/people/employees/a.b/')).status).toBe(404)
    expect((await t.client.get('/api/v1/people/teams/not-a-uuid/')).json).toMatchObject({ code: 'not_found', detail: 'Không tìm thấy.' })
    expect((await t.client.delete(`/api/v1/people/teams/${(await d.team('ALPHA')).uuid}/`)).json.detail).toBe('Slice đầu tiên không hỗ trợ xóa cứng organization.')
    const bad = await t.client.get('/api/v1/people/employees/?employment_status=bad')
    expect(bad.status).toBe(400)
    expect(bad.json.errors).toEqual({ employment_status: ['Trạng thái lọc không hợp lệ.'] })
  })
})

describe('DirectoryStatusTests', () => {
  it('test_counts_are_not_page_counts_and_filter_preserves_scope', async () => {
    const { t, ids } = await demoApp()
    await t.client.login(ids.hr)
    for (let i = 0; i < 25; i++) await makeEmployee(t.db, { code: `TEST${i}`, name: 'Filter Test', status: i < 23 ? 'probation' : 'official' })
    const url = '/api/v1/people/employees/?search=Filter%20Test'
    const r = await t.client.get(url + '&employment_status=probation')
    expect(r.status).toBe(200)
    expect(r.json.count).toBe(23)
    expect(r.json.status_counts).toEqual({ all: 25, official: 2, probation: 23 })
    expect(r.json.results.every((e: any) => e.employment_status === 'probation')).toBe(true)
    expect((await t.client.get(url + '&employment_status=official')).json.count).toBe(2)
    expect((await t.client.get(url + '&employment_status=bad')).status).toBe(400)
    await t.client.login(ids.staff)
    const base = await t.client.get('/api/v1/people/employees/')
    const filtered = await t.client.get('/api/v1/people/employees/?employment_status=official')
    expect(base.json.count).toBe(filtered.json.status_counts.all)
    expect(filtered.json.count).toBeLessThanOrEqual(base.json.count)
  })
})

describe('ArchivedEmployeeView', () => {
  it('HR records a former employee without an account; codes are never reissued', async () => {
    const { t, ids, team } = await demoApp()
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    const alpha = await team('ALPHA')
    await t.client.login(ids.staff)
    expect((await t.client.post('/api/v1/people/employees/archived/', {})).status).toBe(403)
    await t.client.login(ids.hr)
    const invalid = await t.client.post('/api/v1/people/employees/archived/', { employee_code: 'stf01', display_name: '  ', team: 'x', left_on: '2026-12-06' })
    expect(invalid.status).toBe(400)
    expect(invalid.json.errors).toEqual({
      employee_code: { employee_code: ['Mã nhân sự phải là MRE + số dương, ví dụ MRE001.'] },
      display_name: ['Trường này không được bỏ trống.'],
      team: ['“x” is not a valid UUID.'],
      left_on: ['Ngày nghỉ không được ở tương lai.'],
    })
    const r = await t.client.post('/api/v1/people/employees/archived/', { employee_code: 'mre700', display_name: ' Người  Đã   Nghỉ ', team: alpha.uuid, left_on: '2026-11-30' })
    expect(r.status).toBe(201)
    expect(r.json.employment_status).toBe('terminated')
    expect(r.json.display_name).toBe('Người Đã Nghỉ')
    expect(r.json.username).toBeNull()
    const transition = (await t.db.query('SELECT * FROM people_domain_employmenttransition WHERE employee_id = $1', [r.json.uuid])).rows[0]
    expect(new Date(transition.effective_at).toISOString()).toBe('2026-11-30T05:00:00.000Z')
    expect(transition.note).toBe('Hồ sơ đã nghỉ (lưu trữ)')
    const [event] = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.employee.archived_created'`)).rows
    expect(event.changes).toEqual({ employment_status: 'terminated', left_on: '2026-11-30', team: alpha.uuid, account_created: false })
    const again = await t.client.post('/api/v1/people/employees/archived/', { employee_code: 'MRE700', display_name: 'X', team: alpha.uuid, left_on: '2026-11-30' })
    expect(again.json.errors).toEqual({ employee_code: ['Mã đã dùng, không cấp lại.'] })
    expect((await t.client.get('/api/v1/people/employees/archived/')).status).toBe(405)
  })
})

describe('Administrator is a login, not a staff member (user 07/12/2026)', () => {
  it('the Employee row of a superuser account is never listed, the account still works', async () => {
    const d = await demoApp()
    const t = d.t
    const admin = await d.emp('ceo')
    const alpha = await d.team('ALPHA')
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [d.ids.ceo])
    await t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)`, [admin.uuid, alpha.uuid])

    await t.client.login(d.ids.hr)
    const before = (await t.client.get(`/api/v1/people/teams/${alpha.uuid}/`)).json.leader_count
    const listed = await t.client.get('/api/v1/people/employees/?page_size=200')
    expect(listed.status).toBe(200)
    const codes = listed.json.results.map((i: any) => i.employee_code)
    expect(codes).not.toContain(admin.employee_code)
    expect(codes).toContain('STF01')
    expect(listed.json.status_counts.all).toBe(listed.json.count)
    expect((await t.client.get(`/api/v1/people/employees/${admin.uuid}/`)).status).toBe(404)
    const leaders = await t.client.get(`/api/v1/people/teams/${alpha.uuid}/leaders/`)
    expect(leaders.json.map((l: any) => l.leader_code)).not.toContain(admin.employee_code)
    expect(leaders.json.length).toBe(before)
    const csv = await t.client.get('/api/v1/people/employees/export-csv/')
    expect(csv.status).toBe(200)
    expect(csv.text).not.toContain(admin.employee_code)
    expect(csv.text).toContain('STF01')

    await t.client.login(d.ids.ceo)
    const me = await t.client.get('/api/v1/people/employees/me/')
    expect(me.status).toBe(200)
    expect(me.json.employee_code).toBe(admin.employee_code)
    const own = await t.client.get('/api/v1/people/employees/?page_size=200')
    expect(own.status).toBe(200)
    expect(own.json.results.map((i: any) => i.employee_code)).not.toContain(admin.employee_code)
    expect(own.json.results.length).toBeGreaterThan(0)
  })
})
