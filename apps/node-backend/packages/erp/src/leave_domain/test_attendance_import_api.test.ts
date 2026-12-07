// Port of leave_domain/test_attendance_import.py, HTTP half: AttendanceImportTests (preview/commit/listing, scopes),
// AttendanceConcurrencyTests and TeamScopedAttendanceTests. The parser-only checks are in test_attendance_import.test.ts.
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { type Seeded, XLSX, count, fixture_bytes, postMultipart, rows, seeded } from './test_support_b.js'

const PREVIEW = '/api/v1/leave/attendance-imports/preview/'
const addPerm = (s: Seeded, user: number, app: string, codename: string) => s.t.db.query(
  `INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, p.id FROM auth_permission p
   JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label = $2 AND p.codename = $3`, [user, app, codename])

function suite(s: () => Seeded) {
  const preview = async (o: { user?: number; content?: Buffer } = {}) => {
    await s().as(o.user ?? s().users.hr)
    return postMultipart(s().t, PREVIEW, { file: { filename: 'synthetic.xlsx', content: o.content ?? await fixture_bytes() } })
  }
  const commit = (p: any, mappings?: Record<string, string>, replace = false) =>
    s().t.client.post(`/api/v1/leave/attendance-imports/${p.json.uuid}/commit/`, { mappings: mappings ?? { '00001': s().employees.staff }, replace_existing: replace })
  const listing = async (user: number) => {
    await s().as(user)
    return s().t.client.get('/api/v1/leave/actual-attendance/?month=2026-09')
  }
  return { preview, commit, listing }
}

describe('AttendanceImportTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })
  const { preview, commit, listing } = suite(() => s)

  it('test_preview_does_not_write_records_and_commit_is_idempotent', async () => {
    const p = await preview()
    expect(p.status).toBe(201)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    const response = await commit(p)
    expect(response.status).toBe(200)
    expect((await commit(p)).status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(2)
    expect(await count(s.t, 'people_domain_auditevent', "action = 'attendance.import.committed'")).toBe(1)
    expect((await rows(s.t, 'SELECT source_code FROM leave_domain_attendanceemployeemapping'))[0].source_code).toBe('00001')
    const again = await preview()
    expect(again.json.mappings['00001']).toBe(s.employees.staff)
  })

  it('test_replacement_explicit_and_history_preserved', async () => {
    const first = await preview()
    await commit(first)
    const second = await preview({ content: await fixture_bytes({ workdays: '1' }) })
    expect((await commit(second)).status).toBe(409)
    expect((await commit(second, undefined, true)).status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(2)
    const firstRecord = (await rows(s.t, `SELECT r.data FROM leave_domain_attendancerecord r JOIN people_domain_employee e ON e.uuid = r.employee_id
      ORDER BY e.employee_code, r.date LIMIT 1`))[0]
    expect(firstRecord.data.workdays).toBe('1')
    const old = (await rows(s.t, 'SELECT source FROM leave_domain_attendanceimport WHERE uuid = $1', [first.json.uuid]))[0]
    expect(old.source.employees[0].rows[0].workdays).toBe('0.5')
  })

  it('test_two_previews_cannot_overwrite_without_refresh', async () => {
    const first = await preview(), second = await preview()
    expect((await commit(first)).status).toBe(200)
    expect((await commit(second, undefined, true)).status).toBe(409)
  })

  it('test_staff_and_leader_scope_and_field_redaction', async () => {
    const p = await preview({ content: await fixture_bytes({ second: true }) })
    expect((await commit(p, { '00001': s.employees.staff, '00002': s.employees.other })).status).toBe(200)
    for (const user of [s.users.staff, s.users.leader]) {
      const response = await listing(user)
      expect(response.status).toBe(200)
      expect(response.json.employees.map((e: any) => e.code)).toEqual(['STF01'])
      expect(response.json).not.toHaveProperty('source')
      expect(response.text).not.toContain('Trần Thu Hà')
      expect(response.text).not.toContain('imported_by')
      expect(response.text).not.toContain('address')
    }
    expect((await listing(s.users.hr)).json.employees.length).toBe(2)
    expect((await listing(s.users.ceo)).json.employees.length).toBe(2)
  })

  it('test_import_and_history_denied_without_capability', async () => {
    for (const user of [s.users.staff, s.users.leader, s.users.ceo]) {
      expect((await preview({ user })).status).toBe(403)
      expect((await s.t.client.get('/api/v1/leave/attendance-imports/')).status).toBe(403)
    }
  })

  it('test_missing_read_capability_denied', async () => {
    await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
    expect((await listing(s.users.staff)).status).toBe(403)
  })

  it('test_invalid_account_or_employment_denied', async () => {
    for (const [active, employment] of [[false, 'official'], [true, 'terminated'], [true, 'paused']] as const) {
      await s.t.db.query('UPDATE auth_user SET is_active = $2 WHERE id = $1', [s.users.hr, active])
      await s.t.db.query('UPDATE people_domain_employee SET employment_status = $2 WHERE uuid = $1', [s.employees.hr, employment])
      expect((await preview()).status).toBe(403)
      expect((await listing(s.users.hr)).status).toBe(403)
      expect((await s.t.client.get('/api/v1/leave/attendance-imports/')).status).toBe(403)
    }
  })

  it('test_cannot_commit_another_hr_preview', async () => {
    const p = await preview()
    await addPerm(s, s.users.other, 'leave_domain', 'import_attendance')
    await addPerm(s, s.users.other, 'people_domain', 'view_attendance_code')
    await s.as(s.users.other)
    expect((await commit(p)).status).toBe(404)
  })

  it('test_unmapped_duplicate_or_unknown_employee_rolls_back', async () => {
    const p = await preview({ content: await fixture_bytes({ second: true }) })
    expect((await commit(p)).status).toBe(400)
    expect((await commit(p, { '00001': s.employees.staff, '00002': s.employees.staff })).status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    expect(await count(s.t, 'leave_domain_attendanceemployeemapping')).toBe(0)
  })

  it('test_saved_mapping_cannot_be_reassigned', async () => {
    await commit(await preview())
    const p = await preview()
    expect((await commit(p, { '00001': s.employees.other }, true)).status).toBe(409)
  })

  it('test_formula_negative_and_non_numeric_errors_block_commit', async () => {
    for (const content of [await fixture_bytes({ formula: true }), await fixture_bytes({ workdays: '-1' }), await fixture_bytes({ workdays: 'wrong' })]) {
      const p = await preview({ content })
      expect(p.status).toBe(201)
      expect(p.json.source.errors.length).toBeTruthy()
      expect((await commit(p)).status).toBe(400)
    }
  })

  it('test_corrupt_wrong_type_empty_and_oversize_rejected', async () => {
    expect((await preview({ content: Buffer.from('garbage') })).status).toBe(400)
    expect((await preview({ content: Buffer.alloc(10 * 1024 * 1024 + 1, 'x') })).status).toBe(400)
    const book = new ExcelJS.Workbook(); book.addWorksheet('Chi Tiet')
    expect((await preview({ content: Buffer.from(await book.xlsx.writeBuffer()) })).status).toBe(400)
  })

  it('test_no_automatic_employee_creation_or_projected_adjustment', async () => {
    const before = await count(s.t, 'people_domain_employee')
    await commit(await preview())
    expect(await count(s.t, 'people_domain_employee')).toBe(before)
    const actual = (await listing(s.users.staff)).json.employees[0]
    expect(actual.totals.workdays).toBe('0.5')
    expect(actual.incomplete).toBe(true)
  })

  it('test_duplicate_dates_codes_wrong_header_and_mixed_months', async () => {
    for (const kind of ['duplicate_date', 'duplicate_code', 'header', 'month']) {
      const book = new ExcelJS.Workbook()
      await book.xlsx.load(await fixture_bytes({ second: true }) as any)
      const sheet = book.worksheets[0]
      if (kind === 'duplicate_date') sheet.getCell('A5').value = sheet.getCell('A4').value
      else if (kind === 'duplicate_code') sheet.getCell('A7').value = sheet.getCell('A2').value
      else if (kind === 'header') sheet.getCell('K3').value = 'Sai cột'
      else sheet.getCell('A5').value = new Date(Date.UTC(2026, 9, 1))
      const result = await preview({ content: Buffer.from(await book.xlsx.writeBuffer()) })
      if (result.status === 201) {
        expect(result.json.source.errors.length).toBeTruthy()
        expect((await commit(result)).status).toBe(400)
      } else {
        expect(result.status).toBe(400)
      }
    }
  })
})

// Two PostgreSQL connections racing on row locks (TransactionTestCase + threads): needs TEST_PG_URL (testing_pg.ts).
describe.skipIf(!TEST_PG_URL)('AttendanceConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { await db?.drop(); db = null })

  it('test_two_imports_only_one_can_write_same_employee_days', async () => {
    db = await realPgDb()
    const s = await seeded({ db })
    const [staff] = (await s.t.db.query<any>("SELECT uuid FROM people_domain_employee WHERE employee_code = 'STF01'")).rows
    await s.as(s.users.hr)
    const batches: string[] = []
    for (let i = 0; i < 2; i++) {
      const r = await postMultipart(s.t, PREVIEW, { file: { filename: 'synthetic.xlsx', content: await fixture_bytes() } })
      expect(r.status).toBe(201)
      batches.push(r.json.uuid)
    }
    const codes = await Promise.all(batches.map(uuid => s.t.client.post(`/api/v1/leave/attendance-imports/${uuid}/commit/`,
      { mappings: { '00001': staff.uuid }, replace_existing: true }).then(r => r.status)))
    expect(codes.sort((a, b) => a - b)).toEqual([200, 409])
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(2)
    expect(Number((await s.t.db.query<any>('SELECT count(*) AS n FROM leave_domain_attendanceimport WHERE committed_at IS NOT NULL')).rows[0].n)).toBe(1)
  })
})

describe('TeamScopedAttendanceTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })
  const { commit } = suite(() => s)
  const team_preview = async (month = '2026-09') => {
    await s.as(s.users.hr)
    return postMultipart(s.t, PREVIEW, { file: { filename: 'synthetic.xlsx', content: await fixture_bytes() }, team_uuid: s.alpha, month })
  }

  it('test_team_scoped_options_and_commit', async () => {
    const p = await team_preview()
    expect(p.status).toBe(201)
    expect(p.json.employee_options.map((e: any) => e.uuid)).not.toContain(s.employees.other)
    expect((await commit(p, { '00001': s.employees.other })).status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    expect((await commit(p)).status).toBe(200)
  })

  it('test_membership_change_after_preview_blocked', async () => {
    const p = await team_preview()
    await s.t.db.query('UPDATE people_domain_employee SET team_id = $2 WHERE uuid = $1', [s.employees.staff, s.beta])
    expect((await commit(p)).status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
  })

  it('test_mismatched_month_blocked', async () => {
    const response = await team_preview('2026-10')
    expect(response.status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendanceimport')).toBe(0)
  })

  it('test_options_require_active_hr_and_capability', async () => {
    for (const user of [s.users.staff, s.users.leader, s.users.ceo]) {
      await s.as(user)
      expect((await s.t.client.get('/api/v1/leave/attendance-imports/options/')).status).toBe(403)
    }
    await s.as(s.users.hr)
    expect((await s.t.client.get('/api/v1/leave/attendance-imports/options/')).status).toBe(200)
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.hr])
    expect((await s.t.client.get('/api/v1/leave/attendance-imports/options/')).status).toBe(403)
  })
})
