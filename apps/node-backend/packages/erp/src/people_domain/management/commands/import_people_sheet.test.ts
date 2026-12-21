// import_people_sheet: HR staff Sheet CSV → date of birth, join date and Chính thức (user 16/12/2026). Fixture data only.
import { describe, expect, it } from 'vitest'
import { erpTestApp, makeEmployee, makeTeam, makeUser } from '../../../platform/testing.js'
import { CommandError, handle as import_people_sheet, parse_day, read_sheet } from './import_people_sheet.js'

const HEAD = 'DANH SÁCH NHÂN SỰ CÔNG TY,MSNV,SL,Họ và tên,BỘ PHẬN Vị trí,Phòng ban,Thị trường,Ngày sinh,Giới tính,NHẬN VIỆC Ngày nhận việc,Thử việc 60 ngày,Ngày chính thức'
const row = (code: string, dob: string, joined: string, official: string, dept = 'Team A') => `1,${code},1,"Tên, mẫu",Ads,${dept},PHILIPPINES,${dob},Nam,${joined},,${official}`
const capture = () => { let text = ''; return { stdout: { write: (s: string) => { text += s; return true } }, text: () => text } }

describe('import_people_sheet', () => {
  it('parses days and finds columns by header name', () => {
    expect(parse_day('07/03/1992')).toBe('1992-03-07')
    expect(parse_day('7/3/1992')).toBe('1992-03-07')
    expect(parse_day('31/02/1992')).toBe(null)
    expect(parse_day('không rõ')).toBe(null)
    const people = read_sheet([HEAD, row('mre101', '01/12/1995', '02/01/2026', ''), ',,,,,,,,,,,'].join('\n'))
    expect(people).toEqual([expect.objectContaining({ code: 'MRE101', date_of_birth: '1995-12-01', joined_on: '2026-01-02', official_on: null, department: 'Team A' })])
    expect(() => read_sheet('a,b\n1,2')).toThrow(CommandError)
  })

  it('dry run writes nothing; apply fills empty dates, promotes, never demotes and prints no personal data', async () => {
    const t = await erpTestApp([])
    const team = await makeTeam(t.db, { code: 'TA', name: 'Team A' })
    const hr = await makeUser(t.db, { username: 'hr.fixture', password: 'Test-Only-1234!' })
    await makeEmployee(t.db, { code: 'MRE101', name: 'Người Một', teamId: team, status: 'probation' })
    await makeEmployee(t.db, { code: 'MRE102', name: 'Người Hai', teamId: team, status: 'official' })
    await makeEmployee(t.db, { code: 'MRE103', name: 'Người Ba', teamId: team, status: 'terminated' })
    await makeEmployee(t.db, { code: 'MRE104', name: 'Người Bốn', teamId: team, status: 'probation' })
    await makeEmployee(t.db, { code: 'MRE105', name: 'Người Năm', teamId: team, status: 'official' })
    await t.db.query("UPDATE people_domain_employee SET date_of_birth = '1990-01-01' WHERE employee_code = 'MRE102'")
    const csv = [HEAD,
      row('MRE101', '01/12/1995', '02/10/2026', '01/12/2026'),
      row('MRE102', '05/05/1991', '01/01/2025', '01/03/2025', 'Phòng khác'),
      row('MRE103', '01/01/1990', '01/01/2024', '01/03/2024'),
      row('MRE104', '15/06/1998', '01/12/2026', '30/01/2027'),
      row('MRE104', '15/06/1998', '01/12/2026', ''),
      row('MRE199', '01/01/2000', '01/01/2026', ''),
      row('MRE105', '99/99/1999', '', ''),
    ].join('\n')
    const dry = capture()
    const r1 = await t.run(() => import_people_sheet({ csv, actor_user_id: hr, today: '2026-12-16', ...dry }))
    expect(r1.date_of_birth).toEqual({ filled: 2, replaced: 0, differ: ['MRE102'] })
    expect(r1.official.promoted).toEqual(['MRE101'])
    expect(r1.official.sheet_probation_erp_official).toEqual(['MRE105'])
    expect(r1).toMatchObject({ not_in_erp: ['MRE199'], not_working: ['MRE103'], duplicate_codes: ['MRE104'], bad_dates: ['MRE105 (ngày sinh)'] })
    expect(r1.team_review).toEqual([{ code: 'MRE102', erp_team: 'Team A', sheet_department: 'Phòng khác', sheet_market: 'PHILIPPINES' }])
    expect((await t.db.query("SELECT count(*)::int AS n FROM people_domain_employee WHERE date_of_birth IS NOT NULL")).rows[0].n).toBe(1)
    expect(dry.text()).not.toContain('Người')
    expect(dry.text()).not.toContain('1995')

    const run = capture()
    await t.run(() => import_people_sheet({ csv, apply: true, actor_user_id: hr, today: '2026-12-16', ...run }))
    const get = async (code: string) => (await t.db.query('SELECT date_of_birth, joined_on, employment_status, version FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    expect(await get('MRE101')).toMatchObject({ employment_status: 'official', version: 2 })
    expect(String((await get('MRE101')).date_of_birth).slice(0, 10)).toBe('1995-12-01')
    expect(await get('MRE104')).toMatchObject({ employment_status: 'probation' })
    expect(await get('MRE105')).toMatchObject({ employment_status: 'official' })
    expect((await get('MRE103')).date_of_birth).toBe(null)
    expect(String((await get('MRE102')).date_of_birth).slice(0, 10)).toBe('1990-01-01')
    const transition = (await t.db.query("SELECT t.to_status FROM people_domain_employmenttransition t JOIN people_domain_employee e ON e.uuid = t.employee_id WHERE e.employee_code = 'MRE101'")).rows
    expect(transition).toEqual([{ to_status: 'official' }])
    const audits = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'people.employee.sheet_import'")).rows
    expect(audits.length).toBe(3)
    expect(JSON.stringify(audits)).not.toContain('1995')

    // A second run changes nothing.
    const again = await t.run(() => import_people_sheet({ csv, apply: true, actor_user_id: hr, today: '2026-12-16', ...capture() }))
    expect(again.date_of_birth.filled + again.joined_on.filled + again.official.promoted.length).toBe(0)

    // --overwrite replaces a different date of birth.
    const over = await t.run(() => import_people_sheet({ csv, apply: true, overwrite: true, actor_user_id: hr, today: '2026-12-16', ...capture() }))
    expect(over.date_of_birth.replaced).toBe(1)
    expect(String((await get('MRE102')).date_of_birth).slice(0, 10)).toBe('1991-05-05')
  })
})
