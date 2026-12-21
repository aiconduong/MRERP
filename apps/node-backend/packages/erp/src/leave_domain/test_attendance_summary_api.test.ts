// Port of leave_domain/test_attendance_summary.py, AttendanceSummaryTests (month-summary edits over HTTP).
// HRMarksTests are in test_attendance_summary.test.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import { type Seeded, monthly_file, postMultipart, rows, seeded } from './test_support_b.js'

describe('AttendanceSummaryTests', () => {
  let s: Seeded

  const import_file = async (replace = false) => {
    const p = await postMultipart(s.t, '/api/v1/leave/attendance-imports/preview/', {
      file: { filename: 'synthetic.xlsx', content: await monthly_file() }, month: '2026-09',
    })
    expect(p.status).toBe(201)
    const result = await s.t.client.post(`/api/v1/leave/attendance-imports/${p.json.uuid}/commit/`, {
      mappings: { '001': s.employees.staff }, replace_existing: replace,
    })
    expect(result.status).toBe(200)
  }
  const person = async () => (await s.t.client.get('/api/v1/leave/actual-attendance/?month=2026-09')).json.employees[0]
  const edit = async (changes: unknown, revision?: string, o: { employee?: string; reason?: string } = {}) =>
    s.t.client.patch(`/api/v1/leave/actual-attendance/${o.employee ?? s.employees.staff}/month-summary/`, {
      month: '2026-09', revision: revision ?? (await person()).summary_revision, changes,
      reason: o.reason ?? 'HR đối chiếu bảng nguồn',
    })
  const anchor = async () => (await rows(s.t, 'SELECT * FROM leave_domain_attendancerecord ORDER BY date LIMIT 1'))[0]
  const saveData = (uuid: string, data: unknown) => s.t.db.query('UPDATE leave_domain_attendancerecord SET data = $2 WHERE uuid = $1', [uuid, JSON.stringify(data)])

  beforeEach(async () => {
    s = await seeded()
    await s.as(s.users.hr)
    await import_file()
  })

  it('test_month_cap_applies_to_source_override_and_reset', async () => {
    let a = await anchor()
    await saveData(a.uuid, { ...a.data, hr_month_total: '27', hr_max_workdays: '26' })
    const p = await person()
    expect(p.hr_month_total).toBe('27')
    expect(p.max_workdays).toBe('26')
    expect(p.month_summary.workdays).toBe('26')
    expect(p.summary_source.workdays).toBe('26')
    expect((await edit({ workdays: '26.5' })).status).toBe(400)
    expect((await edit({ workdays: '25.5' })).status).toBe(200)
    expect((await edit({ workdays: null })).json.month_summary.workdays).toBe('26')
    // A preserved override from an older import cannot bypass a lower new cap.
    a = await anchor()
    a.data.hr_summary_override.values.workdays = '29'
    await saveData(a.uuid, a.data)
    expect((await person()).month_summary.workdays).toBe('26')
    const result = await edit({ late_days: 1 })
    expect(result.status).toBe(200)
    expect(result.json.month_summary.workdays).toBe('26')
    a = await anchor()
    expect(a.data.hr_summary_override.values.workdays).toBe('29')
  })

  // Permission audit 18/12/2026: HR edits everyone's month except their own.
  it('HR never edits the month summary of their own record', async () => {
    await s.t.db.query('UPDATE leave_domain_attendancerecord SET employee_id = $1', [s.employees.hr])
    expect((await edit({ late_days: 0 }, undefined, { employee: s.employees.hr })).status).toBe(403)
    const a = await anchor()
    expect(a.data.hr_summary_override).toBeUndefined()
  })

  it('test_edit_reset_audit_and_reimport_preserve_override', async () => {
    const before = (await rows(s.t, 'SELECT data FROM leave_domain_attendancerecord ORDER BY date')).map(r => r.data)
    const original = await person()
    expect(original.month_summary.late_days).toBe(2)
    const result = await edit({ late_days: 0, workdays: '23.5' })
    expect(result.status).toBe(200)
    let p = await person()
    expect(p.month_summary.late_days).toBe(0)
    expect(p.summary_source.late_days).toBe(2)
    expect(p.summary_edit.reason).toBe('HR đối chiếu bảng nguồn')
    const audit = (await rows(s.t, "SELECT * FROM people_domain_auditevent WHERE action = 'attendance.month_summary.updated'"))
    expect(audit.length).toBe(1)
    expect(audit[0].changes.before.late_days).toBe(2)
    expect(audit[0].changes.after.late_days).toBe(0)
    const after = (await rows(s.t, 'SELECT data FROM leave_domain_attendancerecord ORDER BY date')).map(r => r.data)
    delete after[0].hr_summary_override
    expect(after).toEqual(before)
    await import_file(true)
    expect((await person()).month_summary.late_days).toBe(0)
    expect((await edit({ late_days: null })).status).toBe(200)
    p = await person()
    expect(p.month_summary.late_days).toBe(2)
    expect(p.month_summary.workdays).toBe('23.5000')
  })

  it('test_stale_and_invalid_edits_do_not_change_data', async () => {
    let token = (await person()).summary_revision
    expect((await edit({ early_days: 1 }, token)).status).toBe(200)
    expect((await edit({ early_days: 2 }, token)).status).toBe(409)
    token = (await person()).summary_revision
    for (const change of [{ late_days: 1.5 }, { late_days: -1 }, { workdays: 31 }, { workdays: 'NaN' }, { unknown: 2 }, {}]) {
      expect((await edit(change, token)).status, JSON.stringify(change)).toBe(400)
    }
    expect((await edit({ late_days: 1 }, token, { reason: '' })).status).toBe(400)
    expect((await person()).summary_revision).toBe(token)
  })

  it('test_permissions_scope_redaction_and_invalid_employment', async () => {
    const token = (await person()).summary_revision
    expect((await edit({ late_days: 0 }, token)).status).toBe(200)
    for (const user of [s.users.staff, s.users.leader, s.users.other, s.users.ceo]) {
      await s.as(user)
      expect((await edit({ late_days: 1 }, token)).status).toBe(403)
      const response = await s.t.client.get('/api/v1/leave/actual-attendance/?month=2026-09')
      expect(response.status).toBe(200)
      if (user === s.users.other) expect(response.json.employees).toEqual([])
      for (const p of response.json.employees) {
        expect(p.month_summary.late_days).toBe(0)
        for (const field of ['summary_edit', 'summary_source', 'summary_revision']) expect(p).not.toHaveProperty(field)
      }
    }
    await s.as(s.users.hr)
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [s.employees.staff])
    expect((await edit({ late_days: 1 }, token)).status).toBe(404)
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.hr])
    expect((await edit({ late_days: 1 }, token)).status).toBe(403)
  })

  it('test_paused_actor_cannot_edit', async () => {
    const token = (await person()).summary_revision
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1", [s.employees.hr])
    expect((await edit({ late_days: 1 }, token)).status).toBe(403)
  })
})
