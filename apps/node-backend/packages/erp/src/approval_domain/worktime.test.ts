// Port of approval_domain/tests.py ReminderTests.test_working_minutes_skip_lunch_sunday_and_holidays (worktime.py).
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { add_working_minutes, iso_local, iso_utc, to_micros, working_minutes } from './worktime.js'

/** timezone.make_aware(datetime(y, m, d, h, mi), Asia/Bangkok) */
const local = (y: number, m: number, d: number, h = 0, mi = 0) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+07:00`

describe('ReminderTests', () => {
  let t: TestApp
  beforeAll(async () => { t = await erpTestApp([]) })

  it('test_working_minutes_skip_lunch_sunday_and_holidays', async () => {
    await t.run(async () => {
      expect(await working_minutes(local(2026, 11, 19, 11, 0), local(2026, 11, 19, 14, 0))).toBe(60 + 30)
      expect(await working_minutes(local(2026, 11, 21, 17, 0), local(2026, 11, 23, 8, 30))).toBe(30 + 30) // Sat → Mon
      expect(await working_minutes(local(2026, 11, 21, 17, 0), local(2026, 11, 24, 8, 30), new Set(['2026-11-23']))).toBe(30 + 30)
      // A holiday stored in ERP removes a whole working day (480 minutes).
      const start = local(2031, 3, 3, 8, 0), end = local(2031, 3, 5, 8, 0)
      const before = await working_minutes(start, end)
      await t.db.query(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active)
        VALUES (now(), now(), $1, '2031-03-04', 'Nghỉ bù', '', true)`, [randomUUID()])
      expect(before - await working_minutes(start, end)).toBe(480)
      expect(await add_working_minutes(local(2026, 11, 19, 11, 0), 120)).toBe(local(2026, 11, 19, 14, 30))
    })
  })

  it('end before start, missing ends and inactive holidays', async () => {
    await t.run(async () => {
      expect(await working_minutes(local(2026, 11, 19, 14, 0), local(2026, 11, 19, 11, 0))).toBe(0)
      expect(await working_minutes(null, local(2026, 11, 19, 11, 0))).toBe(0)
      await t.db.query(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active)
        VALUES (now(), now(), $1, '2031-04-08', 'Tắt', '', false)`, [randomUUID()])
      expect(await working_minutes(local(2031, 4, 8, 8, 0), local(2031, 4, 8, 17, 30))).toBe(480)
      // Sunday is not a working day.
      expect(await working_minutes(local(2026, 11, 22, 8, 0), local(2026, 11, 22, 17, 30))).toBe(0)
    })
  })

  it('add_working_minutes keeps microseconds and crosses lunch, nights and Sundays', async () => {
    await t.run(async () => {
      // Postgres text (UTC) in: 2026-11-19 11:00:00.123456 +07:00.
      // The morning span is floored to 59 whole minutes, so one minute is left for the afternoon (as in Python).
      expect(await add_working_minutes('2026-11-19 04:00:00.123456+00', 60)).toBe('2026-11-19T13:31:00+07:00')
      expect(await add_working_minutes('2026-11-19 04:00:00.123456+00', 30)).toBe('2026-11-19T11:30:00.123456+07:00')
      // Saturday 17:00 + 60 → Monday 08:30.
      expect(await add_working_minutes(local(2026, 11, 21, 17, 0), 60, new Set())).toBe(local(2026, 11, 23, 8, 30))
      // Before opening: counted from 08:00.
      expect(await add_working_minutes(local(2026, 11, 19, 6, 0), 0, new Set())).toBe(local(2026, 11, 19, 8, 0))
    })
  })

  it('formats datetimes like DRF JSONEncoder and isoformat()', () => {
    expect(iso_utc('2026-11-19 04:00:00.1234+00')).toBe('2026-11-19T04:00:00.123400Z')
    expect(iso_utc('2026-11-19 04:00:00+00')).toBe('2026-11-19T04:00:00Z')
    expect(iso_local('2026-11-19 20:00:00+00')).toBe('2026-11-20T03:00:00+07:00')
    expect(to_micros(new Date('2026-11-19T04:00:00.500Z'))).toBe(to_micros('2026-11-19T11:00:00.5+07:00'))
  })
})
