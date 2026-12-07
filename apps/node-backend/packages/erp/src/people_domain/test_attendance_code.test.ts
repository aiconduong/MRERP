// HTTP port of people_domain/test_attendance_code.py (AttendanceCodeTests) against the views port.
import { authUser, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { AuditEventSerializer } from './serializers.js'
import { commit_batch, isImportConflict, parse_workbook, prepare_batch, preview_payload } from '../leave_domain/actual_attendance.js'
import { monthly_file } from '../leave_domain/test_support_b.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('AttendanceCodeTests', () => {
  let t: TestApp
  let ids: Record<string, number>
  let person: any
  let url: string
  const empOf = async (userId: number) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]
  const change = async (code: string) => {
    person = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [person.uuid])).rows[0]
    return t.client.patch(url, { attendance_code: code, expected_version: person.version })
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    person = await empOf(ids.staff)
    url = `/api/v1/people/employees/${person.uuid}/`
    await t.client.login(ids.hr)
  })

  const hrUser = async () => authUser(t.db, (await userById(t.db, ids.hr))!)
  const count = async (sql: string, p: unknown[] = []) => Number((await t.db.query(sql, p)).rows[0].n)

  it('test_configured_code_refreshes_pending_and_keeps_history', async () => {
    const hr = await hrUser()
    const content = await monthly_file()
    const batch = await t.run(async () => prepare_batch(hr, 'fake.xlsx', content, await parse_workbook(content)))
    expect((await change('001')).status).toBe(200)
    expect((await t.run(() => preview_payload(batch))).mappings['001']).toBe(String(person.uuid))
    await t.run(() => commit_batch(hr, batch.uuid, { '001': String(person.uuid) }, false))
    expect(await count('SELECT count(*) AS n FROM leave_domain_attendancerecord WHERE employee_id = $1', [person.uuid])).toBe(30)
    expect((await change('00075')).json.attendance_code).toBe('00075')
    expect(await count('SELECT count(*) AS n FROM leave_domain_attendancerecord WHERE employee_id = $1', [person.uuid])).toBe(30)
    expect(await count(`SELECT count(*) AS n FROM leave_domain_attendanceemployeemapping WHERE source_code = '001'`)).toBe(0)
    expect((await change('')).status).toBe(200)
    expect(await count('SELECT count(*) AS n FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [person.uuid])).toBe(0)
  })

  it('test_old_preview_cannot_restore_removed_code', async () => {
    await change('001')
    const hr = await hrUser()
    const content = await monthly_file()
    const batch = await t.run(async () => prepare_batch(hr, 'fake.xlsx', content, await parse_workbook(content)))
    await change('002')
    expect((await t.run(() => preview_payload(batch))).mappings).not.toHaveProperty('001')
    const error = await t.run(() => commit_batch(hr, batch.uuid, { '001': String(person.uuid) }, false, null, ['001'])).catch(e => e)
    expect(isImportConflict(error)).toBe(true)
  })

  it('test_duplicate_stale_and_forbidden', async () => {
    const other = await empOf(ids.other)
    await t.db.query(`INSERT INTO leave_domain_attendanceemployeemapping (source_code, created_at, updated_at, employee_id)
      VALUES ('00075', now(), now(), $1)`, [other.uuid])
    expect((await change('00075')).status).toBe(400)
    expect((await change('00 75')).status).toBe(400)
    expect((await change('002')).status).toBe(200)
    expect((await t.client.patch(url, { attendance_code: '003', expected_version: 1 })).status).toBe(400)
    for (const key of ['staff', 'leader']) {
      await t.client.login(ids[key])
      expect((await change('004')).status).toBe(403)
      expect((await t.client.get(url)).json).not.toHaveProperty('attendance_code')
    }
    await t.client.login(ids.hr)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [ids.hr])
    expect([401, 403]).toContain((await change('004')).status)
  })

  it('test_explicit_reader_and_ceo_redaction', async () => {
    await change('00075')
    await t.client.login(ids.ceo)
    expect((await t.client.get(url)).json).not.toHaveProperty('attendance_code')
    expect((await change('00076')).status).toBe(403)
    const event = (await t.db.query(`SELECT * FROM people_domain_auditevent WHERE changes ? 'attendance_code' ORDER BY created_at DESC LIMIT 1`)).rows[0]
    expect(await t.run(() => AuditEventSerializer.to_representation(event)).then(r => r.changes)).not.toHaveProperty('attendance_code')
    await t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id)
      SELECT $1, p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
      WHERE ct.app_label = 'people_domain' AND p.codename = 'view_attendance_code'`, [ids.staff])
    await t.client.login(ids.staff)
    expect((await t.client.get(url)).json.attendance_code).toBe('00075')
    expect((await change('00076')).status).toBe(403)
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [person.uuid])
    // The terminated staff can no longer read anything (get_actor_employee); Python asserts the key is absent.
    expect((await t.client.get(url)).json).not.toHaveProperty('attendance_code')
  })
})
