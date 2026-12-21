// HTTP port of people_domain/test_employee_codes.py (EmployeeCodeTests) against the views port.
import { CandidateConvertSerializer } from '../recruitment_domain/serializers.js'
import { ApiError, type AuthUser, authUser, checkPassword, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { import_employee_csv } from './csv_services.js'
import { IdentityAdapterUnavailable } from './identity_adapter.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { update_employee_details } from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('EmployeeCodeTests', () => {
  let t: TestApp
  let ids: Record<string, number>
  let target: any
  let url: string
  const user = async (key: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, ids[key]))!)
  const empOf = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const refresh = async () => { target = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [target.uuid])).rows[0] }
  const change_code = (code = 'MRE001', version?: number) => t.client.patch(url, { employee_code: code, expected_version: version || target.version })

  async function setup(config: NonNullable<Parameters<typeof erpTestApp>[1]>['config'] = {}) {
    t = await erpTestApp([register], { config })
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    target = await empOf(ids.staff)
    url = `/api/v1/people/employees/${target.uuid}/`
    await t.client.login(ids.hr)
  }
  beforeEach(() => setup())

  it('test_hr_renames_code_and_username_atomically_without_password_or_uuid_change', async () => {
    const before = (await userById(t.db, ids.staff))!
    const result = await change_code(' mre001 ')
    expect(result.status).toBe(200)
    await refresh()
    const after = (await userById(t.db, ids.staff))!
    expect([target.uuid, after.id, after.password]).toEqual([target.uuid, before.id, before.password])
    expect([target.employee_code, after.username]).toEqual(['MRE001', 'MRE001'])
    expect((await t.db.query(`SELECT 1 FROM people_domain_auditevent WHERE target_uuid = $1 AND action = 'people.employee.updated'`, [target.uuid])).rows.length).toBe(1)
    expect(checkPassword('Test-Only-1234!', after.password).ok).toBe(true)
    expect((await t.db.query(`SELECT 1 FROM auth_user WHERE username = 'staff.demo'`)).rows).toHaveLength(0)
  })

  it('test_create_uses_assigned_number_and_derives_username', async () => {
    const result = await t.client.post('/api/v1/people/employees/', { employee_code: 'mre123', display_name: 'Nhân sự MRE123', create_account: true })
    expect(result.status).toBe(201)
    expect(result.json.username).toBe('MRE123')
    expect(result.json.employee_code).toBe('MRE123')
  })

  it('test_create_cannot_supply_unrelated_username', async () => {
    const result = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE123', display_name: 'Nhân sự MRE123', username: 'another.login' })
    expect(result.status).toBe(400)
    expect((await t.db.query(`SELECT 1 FROM people_domain_employee WHERE employee_code = 'MRE123'`)).rows).toHaveLength(0)
  })

  it('test_invalid_codes_are_rejected_without_changing_account', async () => {
    for (const code of ['ABC1', 'MRE000', 'MRE-001', 'MRE', 'MRE1.5', 'MRE١']) expect((await change_code(code)).status, code).toBe(400)
    expect((await userById(t.db, ids.staff))!.username).toBe('staff.demo')
  })

  it('test_duplicate_code_or_username_rolls_back', async () => {
    await makeEmployee(t.db, { code: 'MRE001', name: '' })
    expect((await change_code('mre001')).status).toBe(400)
    await makeUser(t.db, { username: 'mre002' })
    expect((await change_code('MRE002')).status).toBe(400)
    await refresh()
    expect(target.employee_code).toBe('STF01')
    expect((await userById(t.db, ids.staff))!.username).toBe('staff.demo')
  })

  it('test_stale_version_does_not_rename_account', async () => {
    expect((await change_code('MRE001', target.version + 1)).status).toBe(400)
    expect((await userById(t.db, ids.staff))!.username).toBe('staff.demo')
  })

  it('test_leader_and_staff_cannot_edit_even_own_or_outside_team_code', async () => {
    const other = await empOf(ids.other)
    for (const key of ['staff', 'leader']) {
      await t.client.login(ids[key])
      expect((await change_code()).status).toBe(403)
      const r = await t.client.patch(`/api/v1/people/employees/${other.uuid}/`, { employee_code: 'MRE888', expected_version: other.version })
      // Python expects 403; with the ADR-0084 scope the other Team is not visible to them, so prod answers 404.
      expect(r.status).toBe(404)
    }
    const err = await t.run(async () => update_employee_details({ actor: await user('staff'), employee: target, validated_data: { employee_code: 'MRE001', expected_version: target.version } })).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(403)
  })

  it('test_self_profile_cannot_change_code', async () => {
    await t.client.login(ids.staff)
    await t.client.patch('/api/v1/people/employees/me/', { employee_code: 'MRE001', expected_version: target.version })
    await refresh()
    expect(target.employee_code).toBe('STF01')
  })

  it('test_inactive_or_terminated_hr_cannot_change_code', async () => {
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1`, [ids.hr])
    expect((await change_code()).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [ids.hr])
    expect([401, 403]).toContain((await change_code()).status)
  })

  it('test_staff_response_does_not_expose_another_username', async () => {
    expect((await change_code()).status).toBe(200)
    await t.client.login(ids.staff)
    const response = await t.client.get('/api/v1/people/employees/')
    expect(response.status).toBe(200)
    for (const row of response.json.results) {
      expect(row).not.toHaveProperty('username')
      expect(row).not.toHaveProperty('national_id')
    }
  })

  it('test_oidc_rename_fails_before_any_local_mutation', async () => {
    t.rt.config = { ...t.rt.config, identityMode: 'oidc' }
    const err = await t.run(async () => update_employee_details({ actor: await user('hr'), employee: target, validated_data: { employee_code: 'MRE001', expected_version: target.version } })).catch(e => e)
    expect(err).toBeInstanceOf(IdentityAdapterUnavailable)
    await refresh()
    expect([target.employee_code, (await userById(t.db, ids.staff))!.username]).toEqual(['STF01', 'staff.demo'])
  })

  it('test_csv_and_candidate_conversion_enforce_same_rule', async () => {
    const file = { data: Buffer.from('employee_code,display_name,job_title,team_code\nABC1,Test,QA,ALPHA\n') }
    const err = await t.run(async () => import_employee_csv({ actor: await user('hr'), uploaded_file: file })).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(400)
    const validated = await t.run(() => CandidateConvertSerializer.validate({ employee_code: 'mre009', create_account: true }))
    expect(validated.username).toBe('MRE009')
  })

  it('test_provision_later_uses_current_code', async () => {
    const uuid = await makeEmployee(t.db, { code: 'MRE050', name: '', status: 'probation' })
    const result = await t.client.post(`/api/v1/people/employees/${uuid}/account/provision/`, {})
    expect(result.status).toBe(200)
    const e = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0]
    expect((await userById(t.db, e.identity_user_id))!.username).toBe('MRE050')
  })

  it('test_debug_persona_tracks_renamed_identity_without_new_permissions', async () => {
    const { available_debug_personas } = await import('../mock_identity/views.js')
    const permissions = [...(await user('hr')).perms].sort()
    const hr = await empOf(ids.hr)
    await t.run(async () => update_employee_details({ actor: await user('hr'), employee: hr, validated_data: { employee_code: 'MRE090', expected_version: hr.version } }))
    expect((await t.run(() => available_debug_personas())).map(p => p.username)).toContain('MRE090')
    expect([...(await user('hr')).perms].sort()).toEqual(permissions)
  })
})
