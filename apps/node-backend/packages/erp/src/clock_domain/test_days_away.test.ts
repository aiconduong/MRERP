// Số ngày nghỉ = the days a person was away, never "working days minus days worked" (user, 25/12/2026).
import { expect, it } from 'vitest'
import { autoTotals } from '../payroll_domain/calc.js'
import { erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

it('a day without any data is not a day off; leave and what HR left blank are', async () => {
  const t = await erpTestApp([register])
  const hr = await makeUser(t.db, { username: 'hr', groups: ['People HR'] })
  await makeEmployee(t.db, { code: 'MRE054', userId: hr, name: 'hr' })
  const emp: Record<string, string> = {}
  for (const [key, code] of [['anna', 'MRE020'], ['binh', 'MRE030'], ['new', 'MRE040']]) emp[key] = await makeEmployee(t.db, { code, name: key })
  const mark = (who: string, day: string, m: string, source = 'sheet') => t.db.query(
    `INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, by_id, source) VALUES ($1, $2, $3, '', $1, $4)`, [emp[who], `2026-11-${day}`, m, source])
  // HR kept marks from 02 to 06/11. Anna has none on the 4th; nobody has anything from the 7th on; "new" is not on HR's list
  for (const d of ['02', '03', '05']) await mark('anna', d, 'x')
  await mark('anna', '06', 'x/2')
  for (const d of ['02', '03', '04', '05', '06']) await mark('binh', d, 'x')
  await mark('binh', '17', '0', 'hr') // HR says so on the web, outside the Sheet
  await t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at, version, requester_id, requester_team_id,
    reviewer_id, start_period, end_period, assigned_approver_id) VALUES (now(), now(), gen_random_uuid(), '2026-11-11', '2026-11-12', 'x', 'approved', '', NULL, 1, $1, NULL, NULL, 'am', 'pm', NULL)`, [emp.anna])

  await t.client.login(hr)
  const r = (await t.client.get('/api/v1/attendance-clock/sheet/?month=2026-11')).json
  const row = (code: string) => r.rows.find((x: any) => x.code === code)
  const off = (code: string) => autoTotals(row(code), r.days, r.cutoff).off
  expect(row('MRE020').cells['2026-11-04']).toMatchObject({ mark: '', away: true })
  expect(row('MRE020').cells['2026-11-09']).toBeUndefined()
  expect(off('MRE020')).toBe(3.5) // the 4th, half of the 6th, two days of leave (one P, one beyond the allowance)
  expect(off('MRE030')).toBe(1)
  expect(off('MRE040')).toBe(0)
})
