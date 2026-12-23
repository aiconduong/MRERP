// ADR-0183: Bảng lương tháng — unit tests (calc) & API/DB integration tests.
import { describe, expect, it } from 'vitest'
import { erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { HR_CAPABILITY } from '../clock_domain/views.js'
import { MANAGE_PAYROLL } from '../people_domain/capabilities.js'
import {
  type SheetDay,
  type SheetRowIn,
  computeAutoAttendance,
  computePayrollRow,
  lateFine,
  standardDays,
} from './calc.js'
import { register } from './urls.js'

const B = '/api/v1/payroll'

function monthDaysList(month: string): SheetDay[] {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: last }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`
    return { date, weekday: new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay(), holiday: null }
  })
}

const baseProfile = (over: Partial<Parameters<typeof computePayrollRow>[3]> = {}) => ({
  base_salary: 10_000_000,
  responsibility_allowance: 0,
  other_allowance: 0,
  phone_allowance: 0,
  bhxh_enabled: false,
  bhxh_salary: 5_700_000,
  official_on: null,
  payment_method: 'transfer' as const,
  ...over,
})

const baseEntry = (over: Partial<Parameters<typeof computePayrollRow>[4]> = {}) => ({
  kpi_win: 0,
  kpi_ads: 0,
  bonus_holiday: 0,
  bonus_week_month: 0,
  bonus_quarter: 0,
  add_other: 0,
  add_other_reason: '',
  minus_other: 0,
  minus_other_reason: '',
  reduce_85: false,
  reduce_reason: '',
  paid: 0,
  note: '',
  days_official: null,
  days_probation: null,
  days_t3: null,
  late_count: null,
  company_transfer: null,
  ...over,
})

const empMeta = {
  employee_uuid: '00000000-0000-0000-0000-000000000001',
  code: 'STF01',
  name: 'Nhân sự mẫu',
  title: 'Nhân viên',
  department: 'Team A',
  block: '',
  market: 'VN',
  joined_on: '2026-01-01',
}

describe('payroll_domain calc', () => {
  it('computes standard working days (calendar minus Sundays) for 09, 10, 11 / 2026', () => {
    expect(standardDays('2026-09')).toBe(26)
    expect(standardDays('2026-10')).toBe(27)
    expect(standardDays('2026-11')).toBe(25)
  })

  it('splits probation (85%) and official (100%) when promoted mid-month (16/11/2026)', () => {
    const days = monthDaysList('2026-11')
    const cells: SheetRowIn['cells'] = {}
    for (const d of days) if (d.weekday !== 0) cells[d.date] = { mark: 'x' }
    const row: SheetRowIn = { id: empMeta.employee_uuid, status: 'official', joined_on: '2026-01-01', cells }
    const autoAtt = computeAutoAttendance({
      month: '2026-11',
      cutoff: '2026-11-30',
      today: '2026-12-01',
      holSet: new Set(),
      days,
      row,
      offs: {},
      lates: new Set(),
      status: 'official',
      joined_on: '2026-01-01',
      official_on: '2026-11-16',
    })
    expect(autoAtt.days_probation).toBe(12)
    expect(autoAtt.days_official).toBe(13)
    const out = computePayrollRow(empMeta, 25, autoAtt, baseProfile({ official_on: '2026-11-16' }), baseEntry())
    expect(out.trial).toBe(4_080_000)
    expect(out.byDays).toBe(5_200_000)
  })

  it('pays 50,000/day for first 3 learning days and excludes them from byDays/trial', () => {
    const days = monthDaysList('2026-11')
    const cells: SheetRowIn['cells'] = {}
    for (const d of days) {
      if (d.weekday === 0 || d.date < '2026-11-02') continue
      cells[d.date] = { mark: d.date <= '2026-11-04' ? 't3' : 'tv' }
    }
    const row: SheetRowIn = { id: empMeta.employee_uuid, status: 'probation', joined_on: '2026-11-02', cells }
    const autoProb = computeAutoAttendance({
      month: '2026-11',
      cutoff: '2026-11-30',
      today: '2026-12-01',
      holSet: new Set(),
      days,
      row,
      offs: {},
      lates: new Set(),
      status: 'probation',
      joined_on: '2026-11-02',
      official_on: null,
    })
    expect(autoProb.days_t3).toBe(3)
    expect(autoProb.days_probation).toBe(22)
    expect(autoProb.days_official).toBe(0)
    const outProb = computePayrollRow(empMeta, 25, autoProb, baseProfile(), baseEntry())
    expect(outProb.first3).toBe(150_000)
    expect(outProb.trial).toBe(Math.round(10_000_000 * 0.85 * 22 / 25))

    // Also when employee is already official in the same month: t3 days (marked 'x') are subtracted from official days
    for (const d of days) if (d.weekday !== 0 && d.date >= '2026-11-02') cells[d.date] = { mark: 'x' }
    const offRow: SheetRowIn = { id: empMeta.employee_uuid, status: 'official', joined_on: '2026-11-02', cells }
    const autoOff = computeAutoAttendance({
      month: '2026-11',
      cutoff: '2026-11-30',
      today: '2026-12-01',
      holSet: new Set(),
      days,
      row: offRow,
      offs: {},
      lates: new Set(),
      status: 'official',
      joined_on: '2026-11-02',
      official_on: '2026-11-10',
    })
    expect(autoOff.days_t3).toBe(3)
    expect(autoOff.days_probation + autoOff.days_official).toBe(22)
  })

  it('computes exponential late fine and ignores half-day off and first working day of join month', () => {
    expect(lateFine(2)).toBe(0)
    expect(lateFine(3)).toBe(80_000)
    expect(lateFine(5)).toBe(320_000)
    expect(lateFine(7)).toBe(1_280_000)

    const days = monthDaysList('2026-11')
    const cells: SheetRowIn['cells'] = {
      '2026-11-02': { mark: 'm', check_in: '08:15', check_out: '17:30' }, // first worked day in join month & t3 -> ignored
      '2026-11-05': { mark: 'm', check_in: '08:15', check_out: '17:30' }, // counted (1)
      '2026-11-06': { mark: 'm/s', check_in: '08:15', check_out: '17:00' }, // counted (2)
      '2026-11-07': { mark: 'mk', check_in: '08:15', check_out: '17:30' }, // counted (3)
      '2026-11-09': { mark: 'mk', check_in: '13:45', check_out: '17:30' }, // half-day off -> ignored
    }
    const row: SheetRowIn = { id: empMeta.employee_uuid, status: 'official', joined_on: '2026-11-02', cells }
    const autoAtt = computeAutoAttendance({
      month: '2026-11',
      cutoff: '2026-11-30',
      today: '2026-12-01',
      holSet: new Set(),
      days,
      row,
      offs: { '2026-11-09': 'pm' },
      lates: new Set(['2026-11-02', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-09']),
      status: 'official',
      joined_on: '2026-11-02',
      official_on: null,
    })
    expect(autoAtt.late_count).toBe(3)
    expect(lateFine(autoAtt.late_count)).toBe(80_000)
  })

  it('computes BHXH (10.5%) and company_transfer with full days and phone_allowance', () => {
    const autoAtt = { days_official: 25, days_probation: 0, days_t3: 0, late_count: 0 }
    const r1 = computePayrollRow(empMeta, 25, autoAtt, baseProfile({ bhxh_enabled: true, bhxh_salary: 5_700_000, phone_allowance: 500_000 }), baseEntry())
    expect(r1.bhxh).toBe(598_500)
    expect(r1.company_transfer).toBe(6_331_500)

    const r2 = computePayrollRow(empMeta, 25, autoAtt, baseProfile({ base_salary: 15_000_000, bhxh_enabled: true, bhxh_salary: 9_000_000, phone_allowance: 500_000 }), baseEntry())
    expect(r2.bhxh).toBe(945_000)
    expect(r2.company_transfer).toBe(9_285_000)
  })
})

describe('payroll_domain API', () => {
  it('enforces permissions, lock/unlock snapshot, validation, audit, and terminated-in-month inclusion', async () => {
    const t = await erpTestApp([register])
    const teamA = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' })
    const uCeo = await makeUser(t.db, { username: 'ceo', groups: ['People CEO'] })
    const eCeo = await makeEmployee(t.db, { code: 'CEO01', userId: uCeo, rank: 'ceo', teamId: teamA, name: 'Giam doc' })
    const uHrViewOnly = await makeUser(t.db, { username: 'hrview', groups: ['People Staff'], perms: [HR_CAPABILITY] })
    await makeEmployee(t.db, { code: 'MRE009', userId: uHrViewOnly, teamId: teamA, name: 'HR View Only' })
    const uHr = await makeUser(t.db, { username: 'hr', groups: ['People Staff'], perms: [MANAGE_PAYROLL] })
    await makeEmployee(t.db, { code: 'MRE010', userId: uHr, teamId: teamA, name: 'HCNS' })
    const uLead = await makeUser(t.db, { username: 'lead', groups: ['People Leader'] })
    await makeEmployee(t.db, { code: 'MRE011', userId: uLead, rank: 'leader', teamId: teamA, name: 'Leader' })
    const uStaff = await makeUser(t.db, { username: 'staff', groups: ['People Staff'] })
    const eStaff = await makeEmployee(t.db, { code: 'MRE012', userId: uStaff, teamId: teamA, name: 'Nhan vien' })
    const uLeft = await makeUser(t.db, { username: 'left', groups: ['People Staff'] })
    const eLeft = await makeEmployee(t.db, { code: 'MRE013', userId: uLeft, status: 'terminated', teamId: teamA, name: 'Da nghi' })
    const uLeftInMonth = await makeUser(t.db, { username: 'left_m', groups: ['People Staff'] })
    const eLeftInMonth = await makeEmployee(t.db, { code: 'MRE014', userId: uLeftInMonth, status: 'terminated', teamId: teamA, name: 'Nghi trong thang' })
    await t.db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, employee_id, from_status, to_status, note, effective_at, actor_id)
       VALUES (gen_random_uuid(), $1, 'official', 'terminated', 'Nghi viec', '2026-11-20T10:00:00+07:00', $2)`,
      [eLeftInMonth, uCeo],
    )

    // Terminated account rejected
    await t.client.login(uLeft)
    expect((await t.client.get(`${B}/mine/?month=2026-11`)).status).toBe(403)

    // Staff, Leader, and view_hr_detail-only user cannot access manager endpoints; mine before lock returns row: null
    for (const u of [uStaff, uLead, uHrViewOnly]) {
      await t.client.login(u)
      expect((await t.client.get(`${B}/month/?month=2026-11`)).status).toBe(403)
      expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { paid: 1000 })).status).toBe(403)
      expect((await t.client.patch(`${B}/profile/${eStaff}/`, { base_salary: 8_000_000 })).status).toBe(403)
      expect((await t.client.post(`${B}/month/lock/`, { month: '2026-11' })).status).toBe(403)
      const mine = await t.client.get(`${B}/mine/?month=2026-11`)
      expect(mine.status).toBe(200)
      expect(mine.json.locked).toBe(false)
      expect(mine.json.row).toBeNull()
    }

    // HR can view month (includes CEO and terminated-in-month), edit profile & entry
    await t.client.login(uHr)
    const m0 = await t.client.get(`${B}/month/?month=2026-11`)
    expect(m0.status).toBe(200)
    expect(m0.json.standard).toBe(25)
    const ids = m0.json.rows.map((r: any) => r.employee_uuid)
    expect(ids).toContain(eCeo)
    expect(ids).toContain(eStaff)
    expect(ids).toContain(eLeftInMonth)

    // Validation errors
    expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { add_other: 100_000 })).status).toBe(400)
    expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { minus_other: 50_000 })).status).toBe(400)
    expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { reduce_85: true })).status).toBe(400)
    expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { days_official: 1.3 })).status).toBe(400)

    expect((await t.client.patch(`${B}/profile/${eStaff}/`, { base_salary: 10_000_000 })).status).toBe(200)
    const patched = await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, {
      days_official: 25,
      add_other: 200_000,
      add_other_reason: 'Thuong du an',
    })
    expect(patched.status).toBe(200)
    expect(patched.json.byDays).toBe(10_000_000)
    expect(patched.json.net).toBe(10_200_000)

    // Lock month -> staff sees only own row; profile edits do NOT change locked month; entry PATCH -> 409
    const lockRes = await t.client.post(`${B}/month/lock/`, { month: '2026-11' })
    expect(lockRes.status).toBe(200)
    expect(lockRes.json.locked).toBe(true)

    await t.client.login(uStaff)
    const mineLocked = await t.client.get(`${B}/mine/?month=2026-11`)
    expect(mineLocked.status).toBe(200)
    expect(mineLocked.json.locked).toBe(true)
    expect(mineLocked.json.row.employee_uuid).toBe(eStaff)
    expect(mineLocked.json.row.net).toBe(10_200_000)

    await t.client.login(uCeo)
    expect((await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { kpi_win: 500_000 })).status).toBe(409)
    expect((await t.client.patch(`${B}/profile/${eStaff}/`, { base_salary: 20_000_000 })).status).toBe(200)
    // After lock, paid and note CAN still be updated without recalculating other figures
    const paidRes = await t.client.patch(`${B}/month/${eStaff}/?month=2026-11`, { paid: 3_000_000, note: 'Da tam ung' })
    expect(paidRes.status).toBe(200)
    expect(paidRes.json.paid).toBe(3_000_000)
    expect(paidRes.json.note).toBe('Da tam ung')
    expect(paidRes.json.net).toBe(10_200_000)
    expect(paidRes.json.due).toBe(7_200_000)
    expect(paidRes.json.base_salary).toBe(10_000_000)
    // Employee not in locked snapshot -> 404 when patching paid
    expect((await t.client.patch(`${B}/month/${eLeft}/?month=2026-11`, { paid: 100_000 })).status).toBe(404)

    const stillLocked = await t.client.get(`${B}/month/?month=2026-11`)
    const lockedRow = stillLocked.json.rows.find((r: any) => r.employee_uuid === eStaff)
    expect(lockedRow.net).toBe(10_200_000)
    expect(lockedRow.paid).toBe(3_000_000)
    expect(lockedRow.due).toBe(7_200_000)

    await t.client.login(uStaff)
    const minePaid = await t.client.get(`${B}/mine/?month=2026-11`)
    expect(minePaid.json.row.paid).toBe(3_000_000)
    expect(minePaid.json.row.due).toBe(7_200_000)
    await t.client.login(uCeo)

    // Unlock -> recomputes with new profile; mine returns row: null
    expect((await t.client.post(`${B}/month/unlock/`, { month: '2026-11' })).status).toBe(200)
    const unlocked = await t.client.get(`${B}/month/?month=2026-11`)
    expect(unlocked.json.locked).toBe(false)
    expect(unlocked.json.rows.find((r: any) => r.employee_uuid === eStaff).net).toBe(20_200_000)

    await t.client.login(uStaff)
    expect((await t.client.get(`${B}/mine/?month=2026-11`)).json.row).toBeNull()

    // Audit records exist for profile, entry, lock, unlock
    const actions = (await t.db.query<{ action: string }>(
      "SELECT action FROM people_domain_auditevent WHERE action LIKE 'payroll.%' ORDER BY created_at",
    )).rows.map(r => r.action)
    expect(actions).toEqual(expect.arrayContaining([
      'payroll.profile.updated',
      'payroll.entry.updated',
      'payroll.month.locked',
      'payroll.month.unlocked',
    ]))
  })

  it('handles monthly status, next-month leave, post-join cutoff, probation lates, and t3 via DB & sheetRows', async () => {
    const t = await erpTestApp([register])
    const teamA = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' })
    const uHr = await makeUser(t.db, { username: 'hr2', groups: ['People Staff'], perms: [MANAGE_PAYROLL] })
    const eHr2 = await makeEmployee(t.db, { code: 'MRE001', userId: uHr, teamId: teamA, name: 'HCNS' })

    const batch = (await t.db.query<{ uuid: string }>(
      `INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
       VALUES (now(), now(), gen_random_uuid(), 'Chấm công điện thoại', 'phone-clock-2026-11', '2026-11-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`,
      [uHr],
    )).rows[0].uuid

    const punch = (empId: string, d: string, a: string, b: string) => t.db.query(
      `INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
       VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`,
      [d, JSON.stringify({ date: d, punches: [a, b, null, null, null, null], source: 'phone', workdays: '1' }), batch, empId],
    )

    // 1. Terminated in Dec (2026-12-05) -> still in Nov payroll; joined in Dec (2026-12-01) -> excluded from Nov
    const uNextLeft = await makeUser(t.db, { username: 'nextleft', groups: ['People Staff'] })
    const eNextLeft = await makeEmployee(t.db, { code: 'MRE020', userId: uNextLeft, status: 'terminated', teamId: teamA, name: 'Nghi thang sau' })
    await t.db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, employee_id, from_status, to_status, note, effective_at, actor_id)
       VALUES (gen_random_uuid(), $1, 'official', 'terminated', 'Nghi T12', '2026-12-05T10:00:00+07:00', $2)`,
      [eNextLeft, uHr],
    )
    const uFutureJoin = await makeUser(t.db, { username: 'futjoin', groups: ['People Staff'] })
    const eFutureJoin = await makeEmployee(t.db, { code: 'MRE021', userId: uFutureJoin, teamId: teamA, name: 'Vao sau thang' })
    await t.db.query("UPDATE people_domain_employee SET joined_on = '2026-12-01' WHERE uuid = $1", [eFutureJoin])

    // 2. Probation employee terminated mid-month (2026-11-15) with holiday on 2026-11-20 -> 85% only, no holiday after 15/11
    const uProbLeft = await makeUser(t.db, { username: 'probleft', groups: ['People Staff'] })
    const eProbLeft = await makeEmployee(t.db, { code: 'MRE022', userId: uProbLeft, status: 'terminated', teamId: teamA, name: 'TV nghi giua thang' })
    await t.db.query("UPDATE people_domain_employee SET joined_on = '2026-10-01' WHERE uuid = $1", [eProbLeft])
    await t.db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, employee_id, from_status, to_status, note, effective_at, actor_id)
       VALUES (gen_random_uuid(), $1, 'probation', 'terminated', 'Nghi TV', '2026-11-15T10:00:00+07:00', $2)`,
      [eProbLeft, uHr],
    )
    await t.db.query(
      `INSERT INTO leave_domain_publicholiday (uuid, date, name, source, is_active, created_at, updated_at)
       VALUES (gen_random_uuid(), '2026-11-20', 'Le gia dinh', 'manual', true, now(), now())`,
    )
    await punch(eProbLeft, '2026-11-10', '08:00:00', '17:30:00')
    await punch(eProbLeft, '2026-11-11', '08:00:00', '17:30:00')

    // 3. Probation in Nov, promoted in Dec (2026-12-05), approved 1-day leave in Nov -> leave NOT paid in Nov
    const uPromotedDec = await makeUser(t.db, { username: 'promdec', groups: ['People Staff'] })
    const ePromotedDec = await makeEmployee(t.db, { code: 'MRE023', userId: uPromotedDec, status: 'official', teamId: teamA, name: 'Len CT T12' })
    await t.db.query("UPDATE people_domain_employee SET joined_on = '2026-10-01' WHERE uuid = $1", [ePromotedDec])
    await t.db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, employee_id, from_status, to_status, note, effective_at, actor_id)
       VALUES (gen_random_uuid(), $1, 'probation', 'official', 'Len CT', '2026-12-05T10:00:00+07:00', $2)`,
      [ePromotedDec, uHr],
    )
    await t.db.query(
      `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
         reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id)
       VALUES (now(), now(), gen_random_uuid(), '2026-11-12', '2026-11-12', 'Nghi', 'approved', '', now(), 1, $1, NULL, NULL, 'am', 'pm', NULL)`,
      [ePromotedDec],
    )
    await punch(ePromotedDec, '2026-11-10', '08:00:00', '17:30:00')

    // 4. Probation with 3 late punches + 1 late punch on company day 'L' (2026-11-21) -> late_count = 3 (company day NOT counted), late_fine = 80_000
    await t.db.query(
      `INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, created_by_id)
       VALUES (gen_random_uuid(), 'Ngay cong ty', '2026-11-21', '2026-11-21', true, true, '1', $1)`,
      [eHr2],
    )
    const uProbLate = await makeUser(t.db, { username: 'problate', groups: ['People Staff'] })
    const eProbLate = await makeEmployee(t.db, { code: 'MRE024', userId: uProbLate, status: 'probation', teamId: teamA, name: 'TV di muon' })
    await t.db.query("UPDATE people_domain_employee SET joined_on = '2026-10-01' WHERE uuid = $1", [eProbLate])
    await punch(eProbLate, '2026-11-09', '08:45:00', '17:30:00')
    await punch(eProbLate, '2026-11-10', '08:45:00', '17:30:00')
    await punch(eProbLate, '2026-11-11', '08:45:00', '17:30:00')
    await punch(eProbLate, '2026-11-21', '09:00:00', '17:30:00')

    // 5. New joiner (2026-11-02) with 'tv' mark edited in first 3 days -> 50,000/day only, not double paid
    const uT3 = await makeUser(t.db, { username: 't3tv', groups: ['People Staff'] })
    const eT3 = await makeEmployee(t.db, { code: 'MRE025', userId: uT3, status: 'probation', teamId: teamA, name: 'Hoc viec tv' })
    await t.db.query("UPDATE people_domain_employee SET joined_on = '2026-11-02' WHERE uuid = $1", [eT3])
    for (const d of ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']) {
      await punch(eT3, d, '08:00:00', '17:30:00')
    }
    await t.db.query(
      `INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, source, by_id, updated_at)
       VALUES ($1, '2026-11-02', 'tv', 'test', 'hr', $2, now())`,
      [eT3, eT3],
    )

    await t.client.login(uHr)
    await t.client.patch(`${B}/profile/${eProbLeft}/`, { base_salary: 10_000_000 })
    await t.client.patch(`${B}/profile/${eT3}/`, { base_salary: 10_000_000 })

    const res = await t.client.get(`${B}/month/?month=2026-11`)
    expect(res.status).toBe(200)
    const byId = Object.fromEntries(res.json.rows.map((r: any) => [r.employee_uuid, r]))

    expect(byId[eNextLeft]).toBeDefined()
    expect(byId[eFutureJoin]).toBeUndefined()

    expect(byId[eProbLeft].days_probation).toBe(2)
    expect(byId[eProbLeft].days_official).toBe(0)

    // 1 punch (10/11) + 2 holidays (20/11, 21/11) = 3; approved leave (12/11) is NOT paid during probation
    expect(byId[ePromotedDec].days_probation).toBe(3)
    expect(byId[ePromotedDec].days_official).toBe(0)

    expect(byId[eProbLate].late_count).toBe(3)
    expect(byId[eProbLate].late_fine).toBe(80_000)

    expect(byId[eT3].days_t3).toBe(3)
    expect(byId[eT3].first3).toBe(150_000)
    // 1 punch after t3 (05/11) + 2 holidays (20/11, 21/11) = 3; 3 t3 days (02..04/11, incl. 'tv' edit) excluded from days_probation
    expect(byId[eT3].days_probation).toBe(3)
    expect(byId[eT3].days_official).toBe(0)
  })
})
