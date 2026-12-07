// HTTP port of people_domain/test_account_handover.py (AccountHandoverTests) against the views port. The service-only
// cases (oidc guard, concurrency) are in services.test.ts. ADR-0089: the successor is not forced to change its password.
import { type AuthUser, authUser, checkPassword, localDate, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { TestClient, type TestApp, erpTestApp, testSettings } from '../platform/testing.js'
import { change_employment } from './account_services.js'
import { HANDOVER_CAPABILITIES, _deps as handoverDeps } from './handover_services.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('AccountHandoverTests', () => {
  let t: TestApp
  let ids: Record<string, number>
  let old: any
  let url: string
  let today: string
  let payload: Record<string, unknown>
  const user = async (key: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, ids[key]))!)
  const empOf = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const employee = async (uuid: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0]
  const count = async (table: string) => (await t.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n
  const submit = (changes: Record<string, unknown> = {}) => t.client.post(url + 'account/handover/', { ...payload, ...changes })

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    await t.client.login(ids.hr)
    const staff = await empOf(ids.staff)
    url = `/api/v1/people/employees/${staff.uuid}/`
    today = localDate()
    old = await t.run(async () => change_employment({ actor: await user('hr'), employee: staff, command: 'terminate', note: 'QA departure' }))
    payload = { employee_code: 'MRE901', display_name: 'Nhân sự kiểm thử mới', ended_on: today, joined_on: today, expected_version: old.version, note: 'QA handover', team: old.team_id }
  })

  it('test_handover_preserves_history_revokes_old_identity_and_grants_only_staff', async () => {
    const session = new TestClient(t.app, t.db, testSettings())
    await session.login(ids.staff)
    await t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)`, [old.uuid, old.team_id])
    await t.db.query(`INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), 'ceo', 1, $1)`, [old.uuid])
    await t.db.query(`UPDATE auth_user SET is_staff = true, is_superuser = true WHERE id = $1`, [ids.staff])
    const result = await submit()
    expect(result.status).toBe(201)
    expect(result.headers['cache-control']).toBe('no-store')
    const created = await employee(result.json.employee.uuid)
    expect(created.uuid).not.toBe(old.uuid)
    expect(created.identity_user_id).not.toBe(ids.staff)
    const newUser = (await userById(t.db, created.identity_user_id))!
    expect(newUser.username).toBe('staff.demo')
    expect((await t.db.query('SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1', [newUser.id])).rows.map(r => r.name)).toEqual(['People Staff'])
    expect(newUser.is_superuser || newUser.is_staff).toBe(false)
    expect((await t.db.query('SELECT 1 FROM people_domain_teamleadership WHERE leader_id = $1', [created.uuid])).rows).toHaveLength(0)
    expect((await t.db.query('SELECT 1 FROM people_domain_crmaccessgrant WHERE employee_id = $1', [created.uuid])).rows).toHaveLength(0)
    expect(created.employment_status).toBe('probation')
    const oldUser = (await userById(t.db, ids.staff))!
    expect(oldUser.is_active || !oldUser.password.startsWith('!')).toBe(false)
    expect((await t.db.query('SELECT 1 FROM auth_user_groups WHERE user_id = $1', [ids.staff])).rows).toHaveLength(0)
    expect([401, 403]).toContain((await session.get('/api/v1/people/employees/me/')).status)
    expect(checkPassword('Test-Only-1234!', newUser.password).ok).toBe(false)
    expect(checkPassword(result.json.temporary_password, newUser.password).ok).toBe(true)
    expect((await t.db.query('SELECT 1 FROM people_domain_employmenttransition WHERE employee_id = $1', [old.uuid])).rows.length).toBeGreaterThan(0)
    expect((await t.db.query('SELECT 1 FROM people_domain_employmenttransition WHERE employee_id = $1', [created.uuid])).rows).toHaveLength(0)
    await t.client.login(newUser.id)
    expect([403, 404]).toContain((await t.client.get(url + 'history/')).status)
    expect((await t.client.get('/api/v1/people/employees/me/')).json).not.toHaveProperty('account_handovers')
    expect(JSON.stringify((await t.db.query('SELECT changes FROM people_domain_auditevent')).rows)).not.toContain(result.json.temporary_password)
  })

  it('test_retired_account_cannot_reactivate_unlock_reset_or_receive_access', async () => {
    expect((await submit()).status).toBe(201)
    for (const [suffix, body] of [['employment/', { command: 'reactivate', note: 'QA' }], ['account/unlock/', {}], ['account/reset-password/', {}]] as const) {
      expect((await t.client.post(url + suffix, body)).status, suffix).toBe(400)
    }
    await t.client.login(ids.ceo)
    const r = await t.client.put('/api/v1/people/access/bundle/', { employee_uuid: old.uuid, bundle: 'hr' })
    expect(r.status).toBe(400)
    const oldUser = (await userById(t.db, ids.staff))!
    expect(oldUser.is_active).toBe(false)
    expect((await t.db.query('SELECT 1 FROM auth_user_groups WHERE user_id = $1', [ids.staff])).rows).toHaveLength(0)
  })

  it('test_code_changes_preserve_inherited_login_and_archived_login', async () => {
    const result = await submit()
    const created = await employee(result.json.employee.uuid)
    const archived = (await userById(t.db, ids.staff))!.username
    for (const [e, code] of [[created, 'MRE902'], [await employee(old.uuid), 'MRE903']] as const) {
      const r = await t.client.patch(`/api/v1/people/employees/${e.uuid}/`, { employee_code: code, expected_version: e.version })
      expect(r.status).toBe(200)
    }
    expect([(await userById(t.db, created.identity_user_id))!.username, (await userById(t.db, ids.staff))!.username]).toEqual(['staff.demo', archived])
  })

  it('test_duplicate_request_stale_version_and_duplicate_code_do_not_create_people', async () => {
    const before = await count('people_domain_employee')
    expect((await submit({ expected_version: 999 })).status).toBe(400)
    expect((await submit({ employee_code: old.employee_code })).status).toBe(400)
    expect(await count('people_domain_employee')).toBe(before)
    expect((await submit()).status).toBe(201)
    expect((await submit()).status).toBe(400)
    expect(await count('people_domain_employee')).toBe(before + 1)
    expect(await count('people_domain_accounthandover')).toBe(1)
  })

  it('test_dates_and_required_fields_and_invalid_team', async () => {
    const shift = (days: number) => new Date(Date.parse(today + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
    await t.db.query('UPDATE people_domain_employee SET joined_on = $1 WHERE uuid = $2', [shift(-10), old.uuid])
    for (const changes of [{ joined_on: shift(-1) }, { joined_on: shift(1) }, { ended_on: shift(-11) }, { joined_on: '' }, { note: ' ' },
      { display_name: ' ' }, { employee_code: 'MRE000' }, { team: '00000000-0000-0000-0000-000000000000' }]) {
      expect((await submit(changes)).status, JSON.stringify(changes)).toBe(400)
    }
    expect(await count('people_domain_accounthandover')).toBe(0)
    expect((await userById(t.db, ids.staff))!.username).toBe('staff.demo')
  })

  it('test_active_paused_unlinked_targets_rejected', async () => {
    for (const status of ['probation', 'official', 'paused']) {
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [status, old.uuid])
      expect((await submit()).status).toBe(400)
    }
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated', identity_user_id = NULL WHERE uuid = $1`, [old.uuid])
    expect((await submit()).status).toBe(400)
  })

  it('test_staff_leader_outside_team_and_self_denied', async () => {
    for (const key of ['leader', 'other']) {
      await t.client.login(ids[key])
      expect((await submit()).status).toBe(403)
    }
    await t.client.login(ids.hr)
    const r = await t.client.post(`/api/v1/people/employees/${(await empOf(ids.hr)).uuid}/account/handover/`, payload)
    expect(r.status).toBe(403)
  })

  it('test_each_required_capability_is_enforced', async () => {
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [ids.hr])
    for (const cap of HANDOVER_CAPABILITIES) {
      const codenames = HANDOVER_CAPABILITIES.filter(c => c !== cap).map(c => c.split('.')[1])
      await t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [ids.hr])
      await t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id)
        SELECT $1, p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
        WHERE ct.app_label = 'people_domain' AND p.codename = ANY($2::text[])`, [ids.hr, codenames])
      await t.client.login(ids.hr)
      expect((await submit()).status, cap).toBe(403)
    }
  })

  it('test_invalid_actor_employment_or_account_denied', async () => {
    for (const status of ['paused', 'terminated']) {
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE identity_user_id = $2', [status, ids.hr])
      expect((await submit()).status).toBe(403)
    }
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [ids.hr])
    expect([401, 403]).toContain((await submit()).status)
  })

  it('test_hr_only_metadata_and_flags', async () => {
    const before = (await t.client.get(url)).json
    expect(before.can_handover_account).toBe(true)
    expect((await submit()).status).toBe(201)
    const after = (await t.client.get(url)).json
    expect(after.username).toBe('staff.demo')
    expect(after.account_handovers[0].direction).toBe('transferred')
    for (const flag of ['can_handover_account', 'can_manage_account', 'can_change_employment', 'can_reset_password']) expect(after[flag], flag).toBe(false)
    for (const key of ['leader', 'other']) {
      await t.client.login(ids[key])
      for (const row of (await t.client.get('/api/v1/people/employees/')).json.results) {
        expect(row).not.toHaveProperty('account_handovers')
        expect(row).not.toHaveProperty('can_handover_account')
      }
    }
  })

  it('test_failure_rolls_back_user_rename_password_and_records', async () => {
    const pw = (await userById(t.db, ids.staff))!.password
    const before = [await count('people_domain_employee'), await count('auth_user'), pw]
    const original = handoverDeps.create_account_handover
    handoverDeps.create_account_handover = async () => { throw new Error('QA failure') }
    try {
      expect((await submit()).status).toBe(500)
    } finally { handoverDeps.create_account_handover = original }
    const oldUser = (await userById(t.db, ids.staff))!
    expect(oldUser.username).toBe('staff.demo')
    expect([await count('people_domain_employee'), await count('auth_user'), oldUser.password]).toEqual(before)
    expect(await count('people_domain_accounthandover')).toBe(0)
  })

  it('test_join_date_hr_only_and_frozen_after_handover', async () => {
    let r = await t.client.patch(url, { joined_on: today, expected_version: old.version })
    expect(r.status).toBe(200)
    payload.expected_version = r.json.version
    expect((await submit()).status).toBe(201)
    const current = await employee(old.uuid)
    r = await t.client.patch(url, { joined_on: null, expected_version: current.version })
    expect(r.status).toBe(400)
    const newUser = (await t.db.query(`SELECT id FROM auth_user WHERE username = 'staff.demo'`)).rows[0].id
    await t.client.login(newUser)
    await t.client.patch('/api/v1/people/employees/me/', { joined_on: '2000-01-01', expected_version: 1 })
    expect((await empOf(newUser)).joined_on).toBe(today)
  })

  it('test_multiple_generations_preserve_chain_and_no_team_is_allowed', async () => {
    const response = await submit({ team: null })
    expect(response.status).toBe(201)
    const middle = await t.run(async () => change_employment({ actor: await user('hr'), employee: await employee(response.json.employee.uuid), command: 'terminate', note: 'QA next' }))
    url = `/api/v1/people/employees/${middle.uuid}/`
    const result = await submit({ employee_code: 'MRE902', expected_version: middle.version, team: null })
    expect(result.status).toBe(201)
    const latest = await employee(result.json.employee.uuid)
    expect((await userById(t.db, latest.identity_user_id))!.username).toBe('staff.demo')
    expect(latest.team_id).toBeNull()
    expect(await count('people_domain_accounthandover')).toBe(2)
  })

  it('test_successor_does_not_inherit_debug_persona_even_for_legacy_username', async () => {
    const { DEBUG_PERSONAS, available_debug_users } = await import('../mock_identity/views.js')
    const persona = DEBUG_PERSONAS[0].username
    await t.db.query(`UPDATE auth_user SET username = 'qa.other.ceo' WHERE username = $1 AND id <> $2`, [persona, ids.staff])
    await t.db.query('UPDATE auth_user SET username = $1 WHERE id = $2', [persona, ids.staff])
    const response = await submit()
    expect(response.status).toBe(201)
    const created = await employee(response.json.employee.uuid)
    const users = await t.run(() => available_debug_users())
    expect(users.map(u => u.id)).not.toContain(created.identity_user_id)
  })
})
